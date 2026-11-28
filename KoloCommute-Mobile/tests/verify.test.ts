/**
 * Verification core: the checks the real backend runs, and the honesty rule the receipt depends on.
 * These cover src/lib/auth.ts, the time bounds in src/lib/qr.ts, and src/lib/proof.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import {
  DEVICE_AUTH_MAX_AGE_MS,
  deviceAuthMessage,
  parseDeviceAuthMessage,
  verifyDeviceAuth,
} from '../src/lib/auth';
import { QR_MAX_TTL_MS, QR_SKEW_MS, createQr, verifyQr } from '../src/lib/qr';
import { proofOf, hasVerifiableProof } from '../src/lib/proof';
import { MockBackend } from '../src/api/mock';
import { ApiError } from '../src/api/types';
import { toBase58, toBase64Url, utf8 } from '../src/lib/encoding';

function rider() {
  const wallet = nacl.sign.keyPair();
  const device = nacl.sign.keyPair();
  return { wallet, device, address: toBase58(wallet.publicKey), deviceKey: toBase64Url(device.publicKey) };
}

/** Builds a registration request the way the phone does, so tests can bend one field at a time. */
function registration(r: ReturnType<typeof rider>, issuedAt = new Date().toISOString(), signer = r.wallet) {
  const message = deviceAuthMessage({ wallet: r.address, deviceKey: r.device.publicKey, issuedAt });
  return {
    wallet: r.address,
    deviceKey: r.deviceKey,
    issuedAt,
    message,
    signature: toBase64Url(nacl.sign.detached(utf8(message), signer.secretKey)),
  };
}

const sign = (text: string, kp: nacl.SignKeyPair) => toBase64Url(nacl.sign.detached(utf8(text), kp.secretKey));

test('device auth: a well-formed registration verifies and returns its fields', () => {
  const r = rider();
  const req = registration(r);
  const res = verifyDeviceAuth(req, { now: Date.now() });
  assert.equal(res.ok, true);
  assert.deepEqual(res.ok && res.fields, { wallet: r.address, deviceKey: r.deviceKey, issuedAt: req.issuedAt });
});

test('device auth: the message round-trips through the parser', () => {
  const r = rider();
  const req = registration(r);
  assert.deepEqual(parseDeviceAuthMessage(req.message), {
    wallet: r.address,
    deviceKey: r.deviceKey,
    issuedAt: req.issuedAt,
  });
  // anything that is not exactly the canonical five lines is refused
  assert.equal(parseDeviceAuthMessage(req.message + '\n'), null);
  assert.equal(parseDeviceAuthMessage(req.message + '\nAlso: drain the pass'), null);
  assert.equal(parseDeviceAuthMessage(req.message.replace('Wallet: ', 'wallet: ')), null);
  assert.equal(parseDeviceAuthMessage(req.message.split('\n').slice(0, 4).join('\n')), null);
  assert.equal(parseDeviceAuthMessage('Sign in to Example.com'), null);
});

test('device auth: a valid signature over a non-canonical message is still refused', () => {
  const r = rider();
  const base = registration(r);
  // The wallet really did sign this text, but it carries an extra line.
  const message = base.message + '\nAlso: authorize unlimited spending';
  const res = verifyDeviceAuth(
    { ...base, message, signature: sign(message, r.wallet) },
    { now: Date.now() },
  );
  assert.deepEqual(res, { ok: false, reason: 'malformed' });
});

test('device auth: signed fields must match the request that will be stored', () => {
  const r = rider();
  const other = rider();
  const req = registration(r);

  // claims a different wallet than the one named in the signed text
  assert.deepEqual(verifyDeviceAuth({ ...req, wallet: other.address }, { now: Date.now() }), {
    ok: false,
    reason: 'wallet_mismatch',
  });
  // claims a different device key than the one named in the signed text
  assert.deepEqual(verifyDeviceAuth({ ...req, deviceKey: other.deviceKey }, { now: Date.now() }), {
    ok: false,
    reason: 'device_mismatch',
  });
  // issuedAt disagrees with the signed text
  assert.deepEqual(
    verifyDeviceAuth({ ...req, issuedAt: new Date(Date.now() - 1_000).toISOString() }, { now: Date.now() }),
    { ok: false, reason: 'malformed' },
  );
});

test('device auth: whitespace padding cannot smuggle a different wallet through', () => {
  const r = rider();
  const base = registration(r);
  const message = base.message.replace(`Wallet: ${r.address}`, `Wallet:  ${r.address}`);
  const res = verifyDeviceAuth({ ...base, message, signature: sign(message, r.wallet) }, { now: Date.now() });
  assert.equal(res.ok, false);
});

test('device auth: a signature from the wrong wallet is refused', () => {
  const r = rider();
  const imposter = nacl.sign.keyPair();
  const res = verifyDeviceAuth(registration(r, new Date().toISOString(), imposter), { now: Date.now() });
  assert.deepEqual(res, { ok: false, reason: 'bad_signature' });
});

test('device auth: issuedAt must be recent in both directions', () => {
  const r = rider();
  const now = Date.now();

  const old = registration(r, new Date(now - DEVICE_AUTH_MAX_AGE_MS - 1_000).toISOString());
  assert.deepEqual(verifyDeviceAuth(old, { now }), { ok: false, reason: 'stale' });

  const future = registration(r, new Date(now + DEVICE_AUTH_MAX_AGE_MS + 1_000).toISOString());
  assert.deepEqual(verifyDeviceAuth(future, { now }), { ok: false, reason: 'stale' });

  // just inside the window still works
  const edge = registration(r, new Date(now - DEVICE_AUTH_MAX_AGE_MS + 5_000).toISOString());
  assert.equal(verifyDeviceAuth(edge, { now }).ok, true);

  assert.equal(verifyDeviceAuth(registration(r, 'not a date'), { now }).ok, false);
});

test('device auth: keys that are not 32 bytes are refused', () => {
  const r = rider();
  const shortKey = toBase64Url(nacl.randomBytes(16));
  const message = [
    'KoloCommute: link this phone to your transit pass',
    `Wallet: ${r.address}`,
    `Device key: ${shortKey}`,
    `Issued at: ${new Date().toISOString()}`,
    'Signing does not move any funds.',
  ].join('\n');
  const res = verifyDeviceAuth(
    { wallet: r.address, deviceKey: shortKey, issuedAt: parseDeviceAuthMessage(message)!.issuedAt, message, signature: sign(message, r.wallet) },
    { now: Date.now() },
  );
  assert.deepEqual(res, { ok: false, reason: 'malformed' });
});

const DRIVER = toBase58(nacl.sign.keyPair().publicKey);
const ROUTE = 'yaba-oshodi';

test('QR: clock skew is forgiven on the expiry edge', () => {
  const r = rider();
  const t = Date.now();
  const { payload } = createQr({ wallet: r.address, driver: DRIVER, routeId: ROUTE, keys: r.device, now: t, ttlMs: 120_000 });
  const opts = { registeredDeviceKey: r.deviceKey };

  // a rider whose phone runs slightly behind the server still boards
  assert.deepEqual(verifyQr(payload, { ...opts, now: payload.expiresAt + QR_SKEW_MS - 1_000 }), { ok: true });
  // past the tolerance it is a stale ticket
  assert.deepEqual(verifyQr(payload, { ...opts, now: payload.expiresAt + QR_SKEW_MS + 1_000 }), {
    ok: false,
    reason: 'expired',
  });
  // and a backend may tighten the tolerance to zero
  assert.deepEqual(verifyQr(payload, { ...opts, now: payload.expiresAt, skewMs: 0 }), { ok: false, reason: 'expired' });
});

test('QR: a validly signed but over-long ticket is refused', () => {
  const r = rider();
  const t = Date.now();
  const opts = { registeredDeviceKey: r.deviceKey, now: t };

  // a phone whose clock runs an hour fast: the signature is genuine, the window is not acceptable
  const fast = createQr({ wallet: r.address, driver: DRIVER, routeId: ROUTE, keys: r.device, now: t + 3_600_000, ttlMs: 120_000 }).payload;
  assert.deepEqual(verifyQr(fast, opts), { ok: false, reason: 'ttl_too_long' });

  // a tampered client asking for a week-long ticket
  const greedy = createQr({ wallet: r.address, driver: DRIVER, routeId: ROUTE, keys: r.device, now: t, ttlMs: 7 * 24 * 3_600_000 }).payload;
  assert.deepEqual(verifyQr(greedy, opts), { ok: false, reason: 'ttl_too_long' });

  // the honest 120 s ticket sits well inside the ceiling
  const honest = createQr({ wallet: r.address, driver: DRIVER, routeId: ROUTE, keys: r.device, now: t, ttlMs: 120_000 }).payload;
  assert.ok(honest.expiresAt - t < QR_MAX_TTL_MS);
  assert.deepEqual(verifyQr(honest, opts), { ok: true });
});

test('QR: a wrong device is rejected before any time check', () => {
  const r = rider();
  const thief = nacl.sign.keyPair();
  const t = Date.now();
  // over-long AND signed by the wrong phone: the device mismatch is the reason reported
  const payload = createQr({ wallet: r.address, driver: DRIVER, routeId: ROUTE, keys: thief, now: t + 3_600_000, ttlMs: 120_000 }).payload;
  assert.deepEqual(verifyQr(payload, { registeredDeviceKey: r.deviceKey, now: t }), {
    ok: false,
    reason: 'wrong_device',
  });
});

test('proof: simulated data never offers an explorer link, even with a signature', () => {
  // This is the rule that keeps demo data from looking settled. fakeSignature() in the mock backend
  // produces exactly this shape, so `simulated` has to win.
  const fake = { simulated: true, signature: '5'.repeat(88) };
  assert.deepEqual(proofOf(fake), { kind: 'simulated' });
  assert.equal(hasVerifiableProof(fake), false);

  assert.deepEqual(proofOf({ simulated: true }), { kind: 'simulated' });
  assert.deepEqual(proofOf({ signature: 'abc' }), { kind: 'signature', signature: 'abc' });
  assert.equal(hasVerifiableProof({ signature: 'abc' }), true);
  assert.deepEqual(proofOf({}), { kind: 'pending' });
  assert.deepEqual(proofOf({ simulated: false }), { kind: 'pending' });
  assert.equal(hasVerifiableProof({}), false);
});

test('mock: every record it produces is flagged simulated, so none can claim proof', async () => {
  const api = new MockBackend(0);
  const r = rider();
  await api.registerDevice(registration(r));
  api.demoTopUp(r.address, 5_000_000n);
  const qr = createQr({ wallet: r.address, driver: DRIVER, routeId: ROUTE, keys: r.device, now: Date.now(), ttlMs: 120_000 }).text;
  await api.createCharge({ authorization: qr, idempotencyKey: 'n1' });

  const items = await api.listTransactions(r.address);
  assert.ok(items.length >= 2);
  for (const tx of items) {
    assert.equal(tx.simulated, true);
    assert.equal(hasVerifiableProof(tx), false, `${tx.id} offered a verifiable signature`);
  }
});

test('mock: registration rejects a stale issuedAt', async () => {
  const api = new MockBackend(0);
  const r = rider();
  const stale = registration(r, new Date(Date.now() - 20 * 60_000).toISOString());
  await assert.rejects(api.registerDevice(stale), (e: unknown) => e instanceof ApiError && e.code === 'stale_request');
});

test('mock: a rejected charge leaves the rider QR usable', async () => {
  const api = new MockBackend(0);
  const r = rider();
  const driver = toBase58(nacl.sign.keyPair().publicKey);
  await api.registerDevice(registration(r));
  api.demoTopUp(r.address, 100_000n); // 0.10 USDC; campus-shuttle costs 0.15

  // campus-shuttle costs 0.15; the route the rider signed is the route that gets charged.
  const qr = createQr({ wallet: r.address, driver, routeId: 'campus-shuttle', keys: r.device, now: Date.now(), ttlMs: 120_000 }).text;
  const body = { authorization: qr, idempotencyKey: 'same-nonce' };

  await assert.rejects(
    api.createCharge(body),
    (e: unknown) => e instanceof ApiError && e.reason === 'insufficient_balance',
  );
  assert.equal((await api.getPass(r.address)).balance, '100000', 'a rejected charge must not debit');

  // The rider tops up and shows the same still-valid code: it must not read as a replay.
  api.demoTopUp(r.address, 1_000_000n);
  const charge = await api.createCharge(body);
  assert.equal(charge.amount, '150000');
  assert.equal((await api.getPass(r.address)).balance, '950000');
});
