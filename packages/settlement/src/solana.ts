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
  createTransactionMessage,
  getSignatureFromTransaction,
  pipe,
  sendTransactionWithoutConfirmingFactory,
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
  // Deliberately no WebSocket. sendAndConfirmTransactionFactory confirms over an RPC subscription, and a
  // long-lived server holding one open grew to ~879MB and was OOM-killed on every charge (Fly, 2026-11-28);
  // the same code in a one-shot script peaked at 45MB, so it is the held-open socket, not the transfer.
  // Polling getSignatureStatuses is what statusOf already does, needs no second endpoint, and removes
  // KOLO_RPC_WS_URL as a failure mode entirely.
  const sendTransaction = sendTransactionWithoutConfirmingFactory({ rpc });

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

  /** Poll until the signature is final, or give up and report pending. Never reports a false failure. */
  async function awaitStatus(signature: string, timeoutMs = 45_000): Promise<SettlementStatus> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const status = await statusOf(signature).catch(() => 'pending' as SettlementStatus);
      if (status !== 'pending') return status;
      // Past the deadline the transaction may still land -- the blockhash outlives this loop -- so the
      // honest answer is 'pending', and the caller must not refund on it.
      if (Date.now() >= deadline) return 'pending';
      await new Promise((r) => setTimeout(r, 1_000));
    }
  }

  async function submit(prepared: PreparedTransfer): Promise<PayDriverResult> {
    try {
      await sendTransaction(prepared.wire as Parameters<typeof sendTransaction>[0], { commitment: 'confirmed' });
    } catch (cause) {
      // A send that throws has NOT necessarily failed: it may have landed and the response been lost.
      // Ask the chain before telling the caller anything.
      const settled = await statusOf(prepared.signature).catch(() => 'pending' as SettlementStatus);
      if (settled === 'confirmed') return { signature: prepared.signature, status: 'confirmed' };
      if (settled === 'pending') return { signature: prepared.signature, status: 'pending' };
      throw new SettlementError(
        'send_failed',
        `Settlement for ${prepared.reference} failed on chain (signature ${prepared.signature}).`,
        cause,
      );
    }
    return { signature: prepared.signature, status: await awaitStatus(prepared.signature) };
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
