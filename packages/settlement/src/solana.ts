/**
 * The real settlement path: USDC moves out of the custody token account into the driver's associated token
 * account, on Solana, and the transaction signature is what the receipt shows.
 *
 * Built against @solana/kit 8.x and @solana-program/token 0.18.x (the current recommended pairing; web3.js
 * v3 is a migration bridge for legacy v1 codebases, not the default for new work).
 */
import {
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  getSignatureFromTransaction,
  pipe,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Signature,
} from '@solana/kit';
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferCheckedInstruction,
} from '@solana-program/token';
import type { SettlementConfig } from './config.js';
import {
  type Minor,
  type PayDriverRequest,
  type PayDriverResult,
  type PreparedTransfer,
  type Settlement,
  SettlementError,
  type SettlementStatus,
  assertBase58Address,
  parseAmount,
} from './types.js';

export async function createSolanaSettlement(cfg: SettlementConfig): Promise<Settlement> {
  const rpc = createSolanaRpc(cfg.rpcUrl);
  const rpcSubscriptions = createSolanaRpcSubscriptions(cfg.rpcSubscriptionsUrl);
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });

  const custody = await createKeyPairSignerFromBytes(cfg.custodySecretKey);
  const mint = address(assertBase58Address(cfg.usdcMint, 'usdcMint'));
  const [custodyAta] = await findAssociatedTokenPda({
    owner: custody.address,
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });

  async function statusOf(signature: string): Promise<SettlementStatus> {
    const { value } = await rpc.getSignatureStatuses([signature as Signature]).send();
    const status = value[0];
    // Not in the status cache: either still propagating, or too old to report. Treat as pending and let the
    // caller decide when to give up — never report "failed" for something that may yet land.
    if (!status) return 'pending';
    if (status.err) return 'failed';
    return status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized'
      ? 'confirmed'
      : 'pending';
  }

  async function prepare(req: PayDriverRequest): Promise<PreparedTransfer> {
    const amount = parseAmount(req.amount);
    const driver = address(assertBase58Address(req.driverWallet, 'driverWallet'));
    const [driverAta] = await findAssociatedTokenPda({ owner: driver, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });

    const { value: blockhash } = await rpc.getLatestBlockhash().send();

    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(custody, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) =>
        appendTransactionMessageInstructions(
          [
            // A driver who has never held USDC has no token account, and the transfer would fail. The
            // idempotent variant is a no-op when the account already exists; custody pays the rent once.
            getCreateAssociatedTokenIdempotentInstruction({
              payer: custody,
              ata: driverAta,
              owner: driver,
              mint,
            }),
            // TransferChecked, not Transfer: it verifies mint and decimals on-chain, so a misconfigured
            // `decimals` aborts the transaction instead of silently moving the wrong amount.
            getTransferCheckedInstruction({
              source: custodyAta,
              mint,
              destination: driverAta,
              authority: custody,
              amount,
              decimals: cfg.decimals,
            }),
          ],
          m,
        ),
    );

    const signed = await signTransactionMessageWithSigners(message);
    return {
      signature: getSignatureFromTransaction(signed),
      reference: req.reference,
      driverWallet: req.driverWallet,
      amount: req.amount,
      wire: signed,
    };
  }

  async function submit(prepared: PreparedTransfer): Promise<PayDriverResult> {
    try {
      await sendAndConfirm(prepared.wire as Parameters<typeof sendAndConfirm>[0], { commitment: 'confirmed' });
      return { signature: prepared.signature, status: 'confirmed' };
    } catch (cause) {
      // A send that throws has NOT necessarily failed: it may have landed and the confirmation subscription
      // dropped. Ask the chain before telling the caller anything.
      const settled = await statusOf(prepared.signature).catch(() => 'pending' as SettlementStatus);
      if (settled === 'confirmed') return { signature: prepared.signature, status: 'confirmed' };
      if (settled === 'pending') return { signature: prepared.signature, status: 'pending' };
      throw new SettlementError(
        'send_failed',
        `Settlement for ${prepared.reference} failed on chain (signature ${prepared.signature}).`,
        cause,
      );
    }
  }

  async function payDriver(req: PayDriverRequest): Promise<PayDriverResult> {
    return submit(await prepare(req));
  }

  async function custodyBalance(): Promise<Minor> {
    try {
      const { value } = await rpc.getTokenAccountBalance(custodyAta).send();
      return value.amount;
    } catch (cause) {
      throw new SettlementError(
        'no_custody_account',
        `Custody token account ${custodyAta} could not be read. Does it hold the configured mint?`,
        cause,
      );
    }
  }

  return { custodyAddress: custody.address, prepare, submit, payDriver, statusOf, custodyBalance };
}
