/**
 * One-time devnet setup. Creates everything the real settlement path needs and prints the env block to
 * paste. No Solana CLI, no browser faucet, no manual steps.
 *
 *   npm run setup:devnet
 *
 * It creates its own 6-decimal SPL mint rather than using Circle's devnet USDC, on purpose: the token
 * program, the ATA derivation and TransferChecked behave identically, so this proves exactly what we need
 * to prove, while nothing depends on a faucet that may be empty or rate-limited today. Swap
 * KOLO_USDC_MINT for the real devnet USDC mint once the path is known to work.
 *
 * The custody keypair is written to .devnet/custody.json (gitignored). It is a hot key holding play money
 * on a test cluster; that file must never be reused for anything real.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  airdropFactory,
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  createTransactionMessage,
  createKeyPairSignerFromPrivateKeyBytes,
  devnet,
  generateKeyPairSigner,
  getAddressEncoder,
  getSignatureFromTransaction,
  lamports,
  sendAndConfirmTransactionFactory,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from '@solana/kit';
import { getCreateAccountInstruction } from '@solana-program/system';
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMintInstruction,
  getMintSize,
  getMintToInstruction,
} from '@solana-program/token';

// KOLO_HELIUS_KEY is a convenience: it expands to the pair of devnet URLs so only one value has to be
// pasted. An explicit KOLO_RPC_URL always wins, for any other provider or a local validator. The key ends
// up in .env, which is gitignored -- it is never logged and never written anywhere else.
const HELIUS = process.env.KOLO_HELIUS_KEY;
const RPC_URL =
  process.env.KOLO_RPC_URL ?? (HELIUS ? `https://devnet.helius-rpc.com/?api-key=${HELIUS}` : 'https://api.devnet.solana.com');
const WS_URL =
  process.env.KOLO_RPC_WS_URL ?? (HELIUS ? `wss://devnet.helius-rpc.com/?api-key=${HELIUS}` : 'wss://api.devnet.solana.com');
const redact = (u: string) => u.replace(/api-key=[^&]+/, 'api-key=***');
const DECIMALS = 6;
const SUPPLY = 1_000_000_000n; // 1,000 units at 6 decimals -- plenty of fares

async function main() {
  console.log(`rpc             ${redact(RPC_URL)}`);
  const rpc = createSolanaRpc(devnet(RPC_URL));
  const rpcSubscriptions = createSolanaRpcSubscriptions(devnet(WS_URL));
  const sendAndConfirm = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });
  const airdrop = airdropFactory({ rpc, rpcSubscriptions });

  // 1. Custody keypair. A 32-byte seed is the private key; the 64-byte file format is seed ++ pubkey,
  //    which is what solana-keygen writes and what parseSecretKey() in config.ts expects.
  //    KOLO_CUSTODY_SEED reuses a seed from an earlier run, so funding the address survives a re-run.
  const reused = process.env.KOLO_CUSTODY_SEED;
  const seed = reused ? new Uint8Array(Buffer.from(reused, 'base64')) : new Uint8Array(32);
  if (reused) {
    if (seed.length !== 32) throw new Error(`KOLO_CUSTODY_SEED must be 32 bytes base64, got ${seed.length}`);
  } else {
    crypto.getRandomValues(seed);
  }
  const custody = await createKeyPairSignerFromPrivateKeyBytes(seed);
  const secretKey = new Uint8Array(64);
  secretKey.set(seed, 0);
  secretKey.set(getAddressEncoder().encode(custody.address), 32);
  const seedB64 = Buffer.from(seed).toString('base64');
  console.log(`custody         ${custody.address}${reused ? '  (reused seed)' : ''}`);

  // 2. SOL for rent and fees. Enough already there wins; otherwise try the RPC airdrop, which the public
  //    devnet endpoint now answers with 410 Gone -- it has been retired in favour of the web faucet. A
  //    private RPC (Helius, QuickNode) usually still serves it.
  // Measured against devnet, not guessed: mint rent (82 bytes) 1_066_800, each ATA (165 bytes) 1_488_440
  // -- one for custody here, one for the driver at smoke time -- plus a few thousand lamports of fees.
  // That is ~0.0041 SOL. 0.01 gives headroom without asking a rate-limited faucet for more than needed.
  const MIN_LAMPORTS = 10_000_000n; // 0.01 SOL
  const { value: have } = await rpc.getBalance(custody.address).send();
  process.stdout.write('sol             ');
  const needed = `${Number(MIN_LAMPORTS) / 1e9} SOL`;
  if (BigInt(have) >= MIN_LAMPORTS) {
    console.log(`${Number(have) / 1e9} SOL already funded`);
  } else if (process.env.KOLO_SKIP_AIRDROP) {
    console.log('NOT FUNDED');
    console.error(
      `\n${custody.address} holds ${Number(have) / 1e9} SOL; this needs ${needed}.\n` +
        `Any devnet wallet can cover it -- it is roughly a quarter of a cent's worth of rent.\n`,
    );
    process.exit(1);
  } else {
    try {
      await airdrop({ commitment: 'confirmed', recipientAddress: custody.address, lamports: lamports(1_000_000_000n) });
      console.log('1 SOL (airdrop)');
    } catch (err) {
      console.log('AIRDROP UNAVAILABLE');
      console.error(
        `\nThe RPC refused the airdrop: ${err instanceof Error ? err.message : String(err)}\n\n` +
          `Expect this. RPC airdrops are retired on the public devnet and testnet endpoints (410, "the\n` +
          `RPC faucet is closed on this cluster"), and Helius answers requestAirdrop with a 500 on the\n` +
          `free tier. Everything now funnels through the web faucet. This is not a bug in this script.\n\n` +
          `It only needs ${needed}, so either:\n` +
          `  a. Send ${needed} to ${custody.address}\n` +
          `     from any devnet wallet you already have -- instant, and the usual way out of this.\n` +
          `  b. https://faucet.solana.com -- 2 drops per 8h per account, so it may be locked out.\n\n` +
          `Then re-run, reusing the same keypair so the funding still applies:\n` +
          `  KOLO_CUSTODY_SEED=${seedB64} KOLO_SKIP_AIRDROP=1 npm run setup:devnet\n`,
      );
      process.exit(1);
    }
  }

  // 3. Create and initialize the mint, with custody as the mint authority.
  const mint = await generateKeyPairSigner();
  const space = BigInt(getMintSize());
  const rent = await rpc.getMinimumBalanceForRentExemption(space).send();
  const { value: blockhash1 } = await rpc.getLatestBlockhash().send();
  // Built in named steps rather than pipe(): pipe() widens the lifetime to the blockhash/durable-nonce
  // union, and sendAndConfirm wants the blockhash one specifically. Keeping each step's type is better
  // than casting it back.
  const mintMsg = appendTransactionMessageInstructions(
    [
      getCreateAccountInstruction({
        payer: custody,
        newAccount: mint,
        lamports: rent,
        space,
        programAddress: TOKEN_PROGRAM_ADDRESS,
      }),
      getInitializeMintInstruction({ mint: mint.address, decimals: DECIMALS, mintAuthority: custody.address }),
    ],
    setTransactionMessageLifetimeUsingBlockhash(
      blockhash1,
      setTransactionMessageFeePayerSigner(custody, createTransactionMessage({ version: 0 })),
    ),
  );
  const mintTx = await signTransactionMessageWithSigners(mintMsg);
  // signTransactionMessageWithSigners widens the lifetime to the blockhash|durable-nonce union, which
  // sendAndConfirm's parameter does not accept. src/solana.ts casts at the same spot for the same reason.
  type Sendable = Parameters<typeof sendAndConfirm>[0];
  await sendAndConfirm(mintTx as Sendable, { commitment: 'confirmed' });
  console.log(`mint            ${mint.address}  (${DECIMALS} decimals)`);

  // 4. Custody's own token account, and the starting supply.
  const [custodyAta] = await findAssociatedTokenPda({
    owner: custody.address,
    mint: mint.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const { value: blockhash2 } = await rpc.getLatestBlockhash().send();
  const fundMsg = appendTransactionMessageInstructions(
    [
      getCreateAssociatedTokenIdempotentInstruction({
        payer: custody,
        ata: custodyAta,
        owner: custody.address,
        mint: mint.address,
      }),
      getMintToInstruction({ mint: mint.address, token: custodyAta, mintAuthority: custody, amount: SUPPLY }),
    ],
    setTransactionMessageLifetimeUsingBlockhash(
      blockhash2,
      setTransactionMessageFeePayerSigner(custody, createTransactionMessage({ version: 0 })),
    ),
  );
  const fundTx = await signTransactionMessageWithSigners(fundMsg);
  await sendAndConfirm(fundTx as Sendable, { commitment: 'confirmed' });
  const bal = await rpc.getTokenAccountBalance(custodyAta).send();
  console.log(`custody ATA     ${custodyAta}`);
  console.log(`funded          ${bal.value.uiAmountString} (${bal.value.amount} minor units)`);
  console.log(`setup tx        https://explorer.solana.com/tx/${getSignatureFromTransaction(fundTx)}?cluster=devnet`);

  // 5. Persist and print.
  mkdirSync('.devnet', { recursive: true });
  writeFileSync('.devnet/custody.json', JSON.stringify(Array.from(secretKey)));
  const env = [
    `KOLO_RPC_URL=${RPC_URL}`,
    `KOLO_RPC_WS_URL=${WS_URL}`,
    `KOLO_USDC_MINT=${mint.address}`,
    `KOLO_USDC_DECIMALS=${DECIMALS}`,
    `KOLO_CUSTODY_SECRET_KEY=${Buffer.from(secretKey).toString('base64')}`,
    '',
  ].join('\n');
  writeFileSync('.env', env);
  console.log(`\nWrote .env and .devnet/custody.json (both gitignored). Next:\n  npm run smoke\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
