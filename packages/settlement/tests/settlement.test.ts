import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSettlement } from '../src/fake.js';
import { SettlementError, parseAmount } from '../src/types.js';
import { parseSecretKey, settlementConfigFromEnv } from '../src/config.js';
// One-directional import across the repo: this package reads the mobile app's honesty rule, never the
// reverse. Proves the seam works without touching the Expo build.
import { proofOf } from '../../../KoloCommute-Mobile/src/lib/proof.js';

const DRIVER = 'FakeDriver1111111111111111111111111111111111';

test('fake settlement pays a driver, debits custody, and flags itself simulated', async () => {
  const s = createFakeSettlement({ custodyBalance: '1000000' });
  const res = await s.payDriver({ driverWallet: DRIVER, amount: '300000', reference: 'chg_1' });

  assert.equal(res.status, 'confirmed');
  assert.equal(res.simulated, true);
  assert.equal(await s.custodyBalance(), '700000');
  assert.equal(await s.statusOf(res.signature), 'confirmed');
});

test('a fake signature can never be mistaken for a real one', async () => {
  const s = createFakeSettlement();
  const res = await s.payDriver({ driverWallet: DRIVER, amount: '1', reference: 'chg_fake' });

  // base58 has no '-', so an explorer link built from this breaks visibly rather than looking plausible
  assert.match(res.signature, /-/);
  assert.doesNotMatch(res.signature, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);

  // and the honesty chain holds end to end: simulated wins over the signature
  assert.deepEqual(proofOf({ simulated: res.simulated, signature: res.signature }), { kind: 'simulated' });
});

test('custody cannot be overdrawn, and a rejection does not debit', async () => {
  const s = createFakeSettlement({ custodyBalance: '100000' });
  await assert.rejects(
    s.payDriver({ driverWallet: DRIVER, amount: '150000', reference: 'chg_2' }),
    (e: unknown) => e instanceof SettlementError && e.code === 'insufficient_custody',
  );
  assert.equal(await s.custodyBalance(), '100000');
});

test('the same reference is never paid twice', async () => {
  const s = createFakeSettlement({ custodyBalance: '1000000' });
  const first = await s.payDriver({ driverWallet: DRIVER, amount: '300000', reference: 'chg_3' });
  const retry = await s.payDriver({ driverWallet: DRIVER, amount: '300000', reference: 'chg_3' });

  assert.equal(retry.signature, first.signature);
  assert.equal(await s.custodyBalance(), '700000', 'a retry must not debit a second time');
});

test('two-phase: the signature is known before anything is submitted', async () => {
  const s = createFakeSettlement({ custodyBalance: '1000000' });
  const prepared = await s.prepare({ driverWallet: DRIVER, amount: '250000', reference: 'chg_4' });

  // This is what makes crash-safe settlement possible: persist the signature, then submit.
  assert.ok(prepared.signature);
  assert.equal(await s.custodyBalance(), '1000000', 'prepare must not move money');

  const res = await s.submit(prepared);
  assert.equal(res.signature, prepared.signature);
  assert.equal(await s.custodyBalance(), '750000');
});

test('a submitted transfer reports pending until it confirms', async () => {
  const s = createFakeSettlement({ custodyBalance: '1000000', confirmAfterMs: 10_000 });
  const res = await s.payDriver({ driverWallet: DRIVER, amount: '300000', reference: 'chg_5' });

  assert.equal(res.status, 'pending');
  assert.equal(await s.statusOf(res.signature), 'pending');
  // never reports failed for something that may still land
  assert.equal(await s.statusOf('sim-never-submitted'), 'pending');
});

test('amounts must be positive whole minor units', () => {
  assert.equal(parseAmount('300000'), 300000n);
  for (const bad of ['0', '-1', '1.5', '', ' ', 'abc', '1e6', '0x10']) {
    assert.throws(
      () => parseAmount(bad),
      (e: unknown) => e instanceof SettlementError && e.code === 'invalid_amount',
      `"${bad}" should be rejected`,
    );
  }
});

test('a driver wallet must be a base58 address', async () => {
  const s = createFakeSettlement();
  for (const bad of ['', 'not an address', '0xdeadbeef', 'short']) {
    await assert.rejects(
      s.payDriver({ driverWallet: bad, amount: '1000', reference: `r-${bad}` }),
      (e: unknown) => e instanceof SettlementError && e.code === 'invalid_address',
    );
  }
});

test('custody secret keys load from base64 or solana-keygen JSON', () => {
  const bytes = new Uint8Array(64).fill(7);
  assert.deepEqual(parseSecretKey(Buffer.from(bytes).toString('base64')), bytes);
  assert.deepEqual(parseSecretKey(JSON.stringify([...bytes])), bytes);

  for (const bad of ['', 'nope!!', JSON.stringify([1, 2, 3]), Buffer.alloc(32).toString('base64')]) {
    assert.throws(
      () => parseSecretKey(bad),
      (e: unknown) => e instanceof SettlementError && e.code === 'not_configured',
      `"${bad.slice(0, 20)}" should be rejected`,
    );
  }
});

test('config refuses to run half-configured', () => {
  assert.throws(
    () => settlementConfigFromEnv({}),
    (e: unknown) => e instanceof SettlementError && e.code === 'not_configured',
  );

  const full = {
    KOLO_RPC_URL: 'https://api.devnet.solana.com',
    KOLO_RPC_WS_URL: 'wss://api.devnet.solana.com',
    KOLO_USDC_MINT: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    KOLO_CUSTODY_SECRET_KEY: Buffer.from(new Uint8Array(64).fill(3)).toString('base64'),
  };
  const cfg = settlementConfigFromEnv(full);
  assert.equal(cfg.decimals, 6, 'USDC decimals default to 6');
  assert.equal(cfg.custodySecretKey.length, 64);

  // a nonsense decimals value must not silently fall back to 6 and move the wrong amount
  assert.throws(
    () => settlementConfigFromEnv({ ...full, KOLO_USDC_DECIMALS: 'six' }),
    (e: unknown) => e instanceof SettlementError && e.code === 'not_configured',
  );
});
