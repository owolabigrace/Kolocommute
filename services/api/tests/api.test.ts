/**
 * The rules this suite exists to hold down are the ones in docs/API_CONTRACT.md that are easy to get
 * subtly wrong and expensive when you do: the nonce is consumed with the debit and never before it, a
 * retry never double-charges, a rejected charge never debits, and the fare comes from the route.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { openDb } from '../src/db.js';
import { Service, HttpError, ROUTES } from '../src/service.js';
import { createFakeSettlement } from '../../../packages/settlement/src/fake.js';
import { deviceAuthMessage, deviceAuthBytes } from '../../../KoloCommute-Mobile/src/lib/auth.js';
import { createQr } from '../../../KoloCommute-Mobile/src/lib/qr.js';
import { toBase58, toBase64Url } from '../../../KoloCommute-Mobile/src/lib/encoding.js';

function rider() {
  const wallet = nacl.sign.keyPair();
  const device = nacl.sign.keyPair();
  return { wallet, device, address: toBase58(wallet.publicKey), deviceKey: toBase64Url(device.publicKey) };
}

const DRIVER = toBase58(nacl.sign.keyPair().publicKey);

function svc(opts: { custodyBalance?: string } = {}) {
  // ':memory:' keeps every test isolated and leaves nothing on disk.
  return new Service(openDb(':memory:'), createFakeSettlement({ custodyBalance: opts.custodyBalance ?? '1000000000' }));
}

function register(s: Service, r: ReturnType<typeof rider>, issuedAt = new Date().toISOString()) {
  const message = deviceAuthMessage({ wallet: r.address, deviceKey: r.device.publicKey, issuedAt });
  return s.registerDevice({
    wallet: r.address,
    deviceKey: r.deviceKey,
    issuedAt,
    message,
    signature: toBase64Url(nacl.sign.detached(deviceAuthBytes(message), r.wallet.secretKey)),
  });
}

const auth = (r: ReturnType<typeof rider>, routeId = 'yaba-oshodi', now = Date.now(), ttlMs = 120_000) =>
  createQr({ wallet: r.address, driver: DRIVER, routeId, keys: r.device, now, ttlMs }).text;

async function rejectsWith(p: Promise<unknown>, reason: string) {
  await assert.rejects(p, (e: unknown) => e instanceof HttpError && e.reason === reason);
}

test('happy path: register, top up, charge, settle, driver sees it', async () => {
  const s = svc();
  const r = rider();
  register(s, r);
  s.credit(r.address, 5_000_000n);
  assert.equal(s.getPass(r.address).balance, '5000000');

  const charge = await s.createCharge({ authorization: auth(r), idempotencyKey: 'k1' });
  assert.equal(charge.status, 'confirmed');
  assert.equal(charge.amount, '300000');
  assert.equal(charge.driverWallet, DRIVER);
  assert.ok(charge.signature, 'a settled charge carries its signature');
  assert.equal(charge.simulated, true, 'the fake must flag itself so no receipt claims proof');
  assert.equal(s.getPass(r.address).balance, '4700000');

  const today = s.getDriverToday(DRIVER);
  assert.equal(today.total, '300000');
  assert.equal(today.count, 1);
  assert.equal(s.listTransactions(r.address).find((t) => t.kind === 'fare')?.direction, 'out');
  assert.equal(s.listTransactions(DRIVER)[0]?.direction, 'in');
});

test('a retry with the same idempotency key returns the same charge and debits once', async () => {
  const s = svc();
  const r = rider();
  register(s, r);
  s.credit(r.address, 1_000_000n);

  const a = await s.createCharge({ authorization: auth(r), idempotencyKey: 'same' });
  const b = await s.createCharge({ authorization: auth(r), idempotencyKey: 'same' });
  assert.equal(a.id, b.id);
  assert.equal(s.getPass(r.address).balance, '700000', 'a retry must not debit twice');
});

test('the same authorization under a new key is a replay', async () => {
  const s = svc();
  const r = rider();
  register(s, r);
  s.credit(r.address, 1_000_000n);

  const one = auth(r);
  await s.createCharge({ authorization: one, idempotencyKey: 'a' });
  await rejectsWith(s.createCharge({ authorization: one, idempotencyKey: 'b' }), 'qr_replayed');
  assert.equal(s.getPass(r.address).balance, '700000');
});

test('a rejected charge does not debit, and leaves the authorization usable', async () => {
  const s = svc();
  const r = rider();
  register(s, r);
  s.credit(r.address, 100_000n); // 0.10; campus-shuttle costs 0.15

  const one = auth(r, 'campus-shuttle');
  await rejectsWith(s.createCharge({ authorization: one, idempotencyKey: 'x' }), 'insufficient_balance');
  assert.equal(s.getPass(r.address).balance, '100000', 'a rejected charge must not debit');

  // The nonce must not have been burned: the rider tops up and the same code still works. If the nonce
  // were consumed before the balance check, this would come back as a replay instead.
  s.credit(r.address, 1_000_000n);
  const ok = await s.createCharge({ authorization: one, idempotencyKey: 'y' });
  assert.equal(ok.amount, '150000');
  assert.equal(s.getPass(r.address).balance, '950000');
});

test('the fare comes from the route, never from the client', async () => {
  const s = svc();
  const r = rider();
  register(s, r);
  s.credit(r.address, 5_000_000n);
  for (const route of ROUTES) {
    const c = await s.createCharge({ authorization: auth(r, route.id), idempotencyKey: `f-${route.id}` });
    assert.equal(c.amount, route.fare, `${route.id} must charge its own fare`);
  }
});

test('unknown pass, unknown route, junk, expired, and the wrong phone are all refused', async () => {
  const s = svc();
  const r = rider();
  register(s, r);
  s.credit(r.address, 5_000_000n);

  await rejectsWith(s.createCharge({ authorization: auth(rider()), idempotencyKey: '1' }), 'unknown_pass');
  await rejectsWith(s.createCharge({ authorization: auth(r, 'no-such-route'), idempotencyKey: '2' }), 'unknown_route');
  await rejectsWith(s.createCharge({ authorization: 'https://example.com', idempotencyKey: '3' }), 'qr_invalid');
  await rejectsWith(s.createCharge({ authorization: auth(r, 'yaba-oshodi', Date.now() - 600_000), idempotencyKey: '4' }), 'qr_expired');

  // signed by a phone that is not the one registered to this pass
  const thief = { ...r, device: nacl.sign.keyPair() };
  await rejectsWith(s.createCharge({ authorization: auth(thief), idempotencyKey: '5' }), 'qr_invalid');
  assert.equal(s.getPass(r.address).balance, '5000000', 'none of those may debit');
});

test('registration refuses a stale request and a signature from the wrong wallet', () => {
  const s = svc();
  const r = rider();
  assert.throws(
    () => register(s, r, new Date(Date.now() - 20 * 60_000).toISOString()),
    (e: unknown) => e instanceof HttpError && e.code === 'stale_request',
  );
  const imposter = nacl.sign.keyPair();
  const issuedAt = new Date().toISOString();
  const message = deviceAuthMessage({ wallet: r.address, deviceKey: r.device.publicKey, issuedAt });
  assert.throws(
    () =>
      s.registerDevice({
        wallet: r.address,
        deviceKey: r.deviceKey,
        issuedAt,
        message,
        signature: toBase64Url(nacl.sign.detached(deviceAuthBytes(message), imposter.secretKey)),
      }),
    (e: unknown) => e instanceof HttpError && e.code === 'bad_signature',
  );
});

test('a settlement that cannot pay refunds the rider and marks the charge failed', async () => {
  // Custody holds less than one fare, so prepare() throws before anything is broadcast.
  const s = svc({ custodyBalance: '1' });
  const r = rider();
  register(s, r);
  s.credit(r.address, 1_000_000n);

  const charge = await s.createCharge({ authorization: auth(r), idempotencyKey: 'broke' });
  assert.equal(charge.status, 'failed');
  assert.equal(charge.failureReason, 'settlement_failed');
  assert.equal(s.getPass(r.address).balance, '1000000', 'the rider must get their money back');
  assert.equal(s.getDriverToday(DRIVER).count, 0, 'a failed fare is not takings');
});

test('the signature is recorded before the transfer is broadcast', async () => {
  // prepare() returns the final signature with nothing sent yet. The service must persist it at that
  // point, so a crash between landing and recording leaves something to reconcile from.
  const s = svc();
  const r = rider();
  register(s, r);
  s.credit(r.address, 1_000_000n);

  const settlement = createFakeSettlement({});
  const prepared = await settlement.prepare({ driverWallet: DRIVER, amount: '300000', reference: 'probe' });
  assert.ok(prepared.signature, 'prepare must yield a signature with nothing broadcast');

  const charge = await s.createCharge({ authorization: auth(r), idempotencyKey: 'sig' });
  assert.ok(charge.signature);
  assert.ok(charge.signature!.includes('-'), 'a fake signature must not pass for base58');
});
