import test from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { MockBackend } from '../src/api/mock';
import { ApiError } from '../src/api/types';
import { deviceAuthMessage } from '../src/lib/auth';
import { toBase58, toBase64Url, utf8 } from '../src/lib/encoding';
import { createQr } from '../src/lib/qr';

function rider() {
  const wallet = nacl.sign.keyPair();
  const device = nacl.sign.keyPair();
  return { wallet, device, address: toBase58(wallet.publicKey), deviceKey: toBase64Url(device.publicKey) };
}

async function register(api: MockBackend, r: ReturnType<typeof rider>) {
  const issuedAt = new Date().toISOString();
  const message = deviceAuthMessage({ wallet: r.address, deviceKey: r.device.publicKey, issuedAt });
  const signature = toBase64Url(nacl.sign.detached(utf8(message), r.wallet.secretKey));
  return api.registerDevice({ wallet: r.address, deviceKey: r.deviceKey, issuedAt, message, signature });
}

const driver = toBase58(nacl.sign.keyPair().publicKey);
const qrFor = (r: ReturnType<typeof rider>, now = Date.now(), ttl = 120_000) =>
  createQr({ wallet: r.address, keys: r.device, now, ttlMs: ttl }).text;

async function rejects(p: Promise<unknown>, reason: string) {
  await assert.rejects(p, (e: unknown) => e instanceof ApiError && e.reason === reason);
}

test('registration rejects a signature from the wrong wallet', async () => {
  const api = new MockBackend(0);
  const r = rider();
  const imposter = nacl.sign.keyPair();
  const issuedAt = new Date().toISOString();
  const message = deviceAuthMessage({ wallet: r.address, deviceKey: r.device.publicKey, issuedAt });
  const signature = toBase64Url(nacl.sign.detached(utf8(message), imposter.secretKey));
  await assert.rejects(api.registerDevice({ wallet: r.address, deviceKey: r.deviceKey, issuedAt, message, signature }));
});

test('happy path: top up, scan, charge, confirm, driver sees it', async () => {
  const api = new MockBackend(0);
  const r = rider();
  await register(api, r);
  api.demoTopUp(r.address, 5_000_000n);
  assert.equal((await api.getPass(r.address)).balance, '5000000');

  const charge = await api.createCharge({ qr: qrFor(r), routeId: 'yaba-oshodi', driverWallet: driver, idempotencyKey: 'k1' });
  assert.equal(charge.status, 'pending');
  assert.equal(charge.amount, '300000');
  assert.equal((await api.getPass(r.address)).balance, '4700000');

  await new Promise((res) => setTimeout(res, 1700));
  const done = await api.getCharge(charge.id);
  assert.equal(done.status, 'confirmed');
  assert.ok(done.signature && done.simulated === true);

  const today = await api.getDriverToday(driver);
  assert.equal(today.total, '300000');
  assert.equal(today.count, 1);
  const rideTx = (await api.listTransactions(r.address)).find((t) => t.kind === 'fare');
  assert.equal(rideTx?.direction, 'out');
  assert.equal((await api.listTransactions(driver))[0]?.direction, 'in');
});

test('replay, expiry, insufficient balance, unknown pass, idempotency', async () => {
  const api = new MockBackend(0);
  const r = rider();
  await register(api, r);
  api.demoTopUp(r.address, 400_000n);

  const qr = qrFor(r);
  const first = await api.createCharge({ qr, routeId: 'campus-shuttle', driverWallet: driver, idempotencyKey: 'a' });
  // same idempotency key returns the same charge, no double spend
  const again = await api.createCharge({ qr, routeId: 'campus-shuttle', driverWallet: driver, idempotencyKey: 'a' });
  assert.equal(again.id, first.id);
  assert.equal((await api.getPass(r.address)).balance, '250000');
  // same QR, new idempotency key = replay
  await rejects(api.createCharge({ qr, routeId: 'campus-shuttle', driverWallet: driver, idempotencyKey: 'b' }), 'qr_replayed');
  // expired
  await rejects(api.createCharge({ qr: qrFor(r, Date.now() - 200_000), routeId: 'campus-shuttle', driverWallet: driver, idempotencyKey: 'c' }), 'qr_expired');
  // insufficient: 0.25 left, route costs 0.50
  await rejects(api.createCharge({ qr: qrFor(r), routeId: 'ikorodu-ojota', driverWallet: driver, idempotencyKey: 'd' }), 'insufficient_balance');
  assert.equal((await api.getPass(r.address)).balance, '250000'); // a rejected charge never debits
  // pass nobody registered
  await rejects(api.createCharge({ qr: qrFor(rider()), routeId: 'campus-shuttle', driverWallet: driver, idempotencyKey: 'e' }), 'unknown_pass');
  // junk QR, unknown route
  await rejects(api.createCharge({ qr: 'https://example.com', routeId: 'campus-shuttle', driverWallet: driver, idempotencyKey: 'f' }), 'qr_invalid');
  await rejects(api.createCharge({ qr: qrFor(r), routeId: 'nope', driverWallet: driver, idempotencyKey: 'g' }), 'unknown_route');
});

test('a phone that is not the registered device cannot spend', async () => {
  const api = new MockBackend(0);
  const r = rider();
  await register(api, r);
  api.demoTopUp(r.address, 1_000_000n);
  const thief = { ...r, device: nacl.sign.keyPair() };
  await rejects(api.createCharge({ qr: qrFor(thief), routeId: 'campus-shuttle', driverWallet: driver, idempotencyKey: 'x' }), 'qr_invalid');
});
