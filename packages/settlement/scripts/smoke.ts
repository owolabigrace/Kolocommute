/**
 * Settles one real fare on devnet and prints the explorer link.
 *
 *   npm run smoke                 -- pays a freshly generated driver wallet (proves ATA creation works)
 *   npm run smoke -- <address>    -- pays a specific driver wallet
 *
 * This is the step that typecheck cannot do for us. It exercises, against a live cluster: custody ATA
 * derivation, idempotent ATA creation for a driver who has never held the token, TransferChecked with the
 * configured decimals, confirmation inside the blockhash window, and getSignatureStatuses afterwards.
 *
 * It also asserts the honesty chain end to end: a real settlement must NOT be flagged simulated, and
 * proof.ts must therefore be willing to offer an explorer link for it. The fake path is tested the other
 * way round in tests/settlement.test.ts.
 */
import { address, createSolanaRpc, generateKeyPairSigner } from '@solana/kit';
import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda } from '@solana-program/token';
import { settlementConfigFromEnv } from '../src/config.js';
import { createSolanaSettlement } from '../src/solana.js';
import { hasVerifiableProof } from '../../../KoloCommute-Mobile/src/lib/proof.js';

const FARE = '300000'; // 0.30 at 6 decimals -- the Yaba to Oshodi fare

/** Which chain the configured RPC points at. Guessed from the URL, which is all we have to go on. */
function clusterOf(rpcUrl: string): 'localnet' | 'devnet' | 'testnet' | 'mainnet' {
  if (/127\.0\.0\.1|localhost/.test(rpcUrl)) return 'localnet';
  if (/devnet/.test(rpcUrl)) return 'devnet';
  if (/testnet/.test(rpcUrl)) return 'testnet';
  return 'mainnet';
}

function explorerUrl(rpcUrl: string, signature: string): string {
  const cluster = clusterOf(rpcUrl);
  if (cluster === 'localnet') {
    return `(no public explorer: this settled on a local validator, so only this machine can resolve\n ${signature})`;
  }
  const q = cluster === 'mainnet' ? '' : `?cluster=${cluster}`;
  return `https://explorer.solana.com/tx/${signature}${q}`;
}

async function main() {
  const cfg = settlementConfigFromEnv();
  const settlement = await createSolanaSettlement(cfg);
  const rpc = createSolanaRpc(cfg.rpcUrl);

  const driver = process.argv[2] ?? (await generateKeyPairSigner()).address;
  const reference = `smoke-${Date.now()}`;

  console.log(`custody         ${settlement.custodyAddress}`);
  console.log(`custody balance ${await settlement.custodyBalance()} minor units`);
  console.log(`driver          ${driver}${process.argv[2] ? '' : '  (fresh wallet, no token account yet)'}`);
  console.log(`fare            ${FARE} minor units`);

  // Phase 1: sign locally. The signature is final here, before anything can land on chain -- this is the
  // window in which the backend must persist it. Nothing has been broadcast yet.
  const prepared = await settlement.prepare({ driverWallet: driver, amount: FARE, reference });
  console.log(`\nprepared        ${prepared.signature}`);
  console.log(`                ^ record this BEFORE broadcasting; see README "atomicity"`);

  // Phase 2: broadcast and confirm.
  const result = await settlement.submit(prepared);
  console.log(`submitted       status=${result.status}`);

  const recheck = await settlement.statusOf(result.signature);
  console.log(`statusOf        ${recheck}`);

  const [driverAta] = await findAssociatedTokenPda({
    owner: address(driver),
    mint: address(cfg.usdcMint),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const driverBal = await rpc.getTokenAccountBalance(driverAta).send();
  console.log(`driver balance  ${driverBal.value.amount} minor units`);
  console.log(`custody balance ${await settlement.custodyBalance()} minor units`);

  // The honesty chain: a real settlement carries no `simulated` flag, so the receipt may link out.
  const receipt = { simulated: result.simulated, signature: result.signature };
  const linkable = hasVerifiableProof(receipt);
  console.log(`\nproof           simulated=${result.simulated ?? false} explorerLink=${linkable}`);

  // Be honest about which chain this was. A localnet signature is real, but no public explorer can
  // resolve it, and printing a devnet link for it would be exactly the kind of plausible-looking proof
  // that proof.ts exists to prevent.
  console.log(`\n${explorerUrl(cfg.rpcUrl, result.signature)}\n`);

  if (result.status !== 'confirmed') throw new Error(`expected confirmed, got ${result.status}`);
  if (driverBal.value.amount !== FARE) throw new Error(`driver got ${driverBal.value.amount}, expected ${FARE}`);
  if (!linkable) throw new Error('a real settlement must be linkable on the explorer');
  console.log(`PASS -- one real fare settled on ${clusterOf(cfg.rpcUrl)}.`);
}

main().catch((err) => {
  console.error('\nFAILED:', err instanceof Error ? err.message : err);
  if (err instanceof Error && err.cause) console.error('cause:', err.cause);
  process.exit(1);
});
