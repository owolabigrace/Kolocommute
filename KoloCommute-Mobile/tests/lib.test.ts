import test from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { fromBase58, fromBase64Url, toBase58, toBase64Url } from '../src/lib/encoding';
import { formatNgn, formatUsdc, parseUsdc } from '../src/lib/money';
import { QR_SKEW_MS, createQr, parseQr, serializeQr, verifyQr } from '../src/lib/qr';
import { createSticker, parseSticker } from '../src/lib/sticker';
import { deviceAuthMessage, extractSignature } from '../src/lib/auth';
import { utf8 } from '../src/lib/encoding';

test('base64url round-trips for every length 0..70', () => {
  for (let n = 0; n <= 70; n++) {
    const b = nacl.randomBytes(n);
    assert.deepEqual(fromBase64Url(toBase64Url(b)), b);
  }
  assert.equal(toBase64Url(utf8('hello?>>')), 'aGVsbG8_Pj4');
});

test('base58 matches known Solana vectors and round-trips', () => {
  // 32 zero bytes is the System Program address
  assert.equal(toBase58(new Uint8Array(32)), '11111111111111111111111111111111');
  assert.deepEqual(fromBase58('11111111111111111111111111111111'), new Uint8Array(32));
  assert.equal(toBase58(utf8('hello world')), 'StV1DL6CwTryKyV');
  for (let n = 1; n <= 40; n++) {
    const b = nacl.randomBytes(n);
    assert.deepEqual(fromBase58(toBase58(b)), b);
  }
  const key = nacl.sign.keyPair().publicKey;
  assert.match(toBase58(key), /^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
});

test('money formatting', () => {
  assert.equal(formatUsdc('4750000'), '4.75');
  assert.equal(formatUsdc('0'), '0.00');
  assert.equal(formatUsdc('250000'), '0.25');
  // 1234.56789 at maxDp=4 rounds up. Truncating gave '1,234.5678', understating the amount.
  assert.equal(formatUsdc('1234567890'), '1,234.5679');
  assert.equal(formatUsdc('-500000'), '-0.50');
  // Rounding carries into the whole part, and past the thousands separator.
  assert.equal(formatUsdc('1999990'), '2.00');
  assert.equal(formatUsdc('999999990'), '1,000.00');
  // Exact halves round away from zero, symmetrically for negatives.
  assert.equal(formatUsdc('50', { minDp: 2, maxDp: 4 }), '0.0001');
  assert.equal(formatUsdc('-50', { minDp: 2, maxDp: 4 }), '-0.0001');
  // maxDp is clamped to the mint's 6 decimals, and below minDp it has no effect.
  assert.equal(formatUsdc('1234567', { maxDp: 9 }), '1.234567');
  assert.equal(formatUsdc('1236000', { minDp: 2, maxDp: 2 }), '1.24');
  assert.equal(formatNgn('-250000', 1500), '-₦375');
  assert.equal(formatNgn('250000', 1500), '₦375');
  assert.equal(formatNgn('4750000', 1500), '₦7,125');
  assert.equal(formatNgn('333333', 1500), '₦500');
  assert.equal(parseUsdc('0.25'), 250000n);
  assert.equal(parseUsdc('5'), 5_000_000n);
  assert.throws(() => parseUsdc('1.1234567'));
});

function setup() {
  const wallet = nacl.sign.keyPair();
  const device = nacl.sign.keyPair();
  const walletAddress = toBase58(wallet.publicKey);
  const driver = toBase58(nacl.sign.keyPair().publicKey);
  return { wallet, device, walletAddress, driver, routeId: 'yaba-oshodi', deviceKey: toBase64Url(device.publicKey) };
}

test('QR: create, serialize, parse, verify', () => {
  const s = setup();
  const now = 1_700_000_000_000;
  const { text } = createQr({ wallet: s.walletAddress, driver: s.driver, routeId: s.routeId, keys: s.device, now, ttlMs: 120_000 });
  // No length budget on the authorization any more: it travels in the charge request body, not through a
  // camera. Adding the driver and route pushed it past the old 260-char scannability limit, and that limit
  // now belongs to the sticker below -- which is the only thing anyone points a lens at.
  assert.ok(text.startsWith('kolo2.'));
  const parsed = parseQr(text);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  assert.equal(serializeQr(parsed.payload), text);
  assert.deepEqual(verifyQr(parsed.payload, { now: now + 1000, registeredDeviceKey: s.deviceKey }), { ok: true });
});

test('QR: rejects expiry, tampering, wrong device, junk', () => {
  const s = setup();
  const now = 1_700_000_000_000;
  const { payload } = createQr({ wallet: s.walletAddress, driver: s.driver, routeId: s.routeId, keys: s.device, now, ttlMs: 120_000 });
  // exactly at expiry, with no skew allowance: rejected
  assert.deepEqual(verifyQr(payload, { now: now + 120_000, registeredDeviceKey: s.deviceKey, skewMs: 0 }), { ok: false, reason: 'expired' });
  // past the default skew tolerance: rejected too (the tolerance itself is covered in verify.test.ts)
  assert.deepEqual(verifyQr(payload, { now: now + 120_000 + QR_SKEW_MS + 1, registeredDeviceKey: s.deviceKey }), { ok: false, reason: 'expired' });
  // tampered expiry (attacker extends validity) must break the signature: expiresAt is signed
  const extended = { ...payload, expiresAt: payload.expiresAt + 60_000 };
  assert.deepEqual(verifyQr(extended, { now, registeredDeviceKey: s.deviceKey }), { ok: false, reason: 'bad_signature' });
  // extending it past the TTL ceiling is caught by the cheaper check first, before any signature work
  const wildlyExtended = { ...payload, expiresAt: payload.expiresAt + 3_600_000 };
  assert.deepEqual(verifyQr(wildlyExtended, { now, registeredDeviceKey: s.deviceKey }), { ok: false, reason: 'ttl_too_long' });
  // tampered wallet (attacker swaps in a richer wallet)
  const other = setup();
  const swapped = { ...payload, wallet: other.walletAddress };
  assert.deepEqual(verifyQr(swapped, { now, registeredDeviceKey: s.deviceKey }), { ok: false, reason: 'bad_signature' });
  // device key not the one registered for that wallet
  assert.deepEqual(verifyQr(payload, { now, registeredDeviceKey: other.deviceKey }), { ok: false, reason: 'wrong_device' });
  // an attacker signing with their own key but claiming the victim's device key
  const forged = createQr({ wallet: s.walletAddress, driver: s.driver, routeId: s.routeId, keys: { publicKey: s.device.publicKey, secretKey: nacl.sign.keyPair().secretKey }, now, ttlMs: 1000 });
  assert.equal(verifyQr(forged.payload, { now, registeredDeviceKey: s.deviceKey }).ok, false);

  assert.deepEqual(parseQr('https://example.com'), { ok: false, reason: 'not_kolocommute' });
  assert.deepEqual(parseQr('kolo2.only.three.parts'), { ok: false, reason: 'malformed' });
  // eight parts, so it reaches the field checks: the wallet is junk
  assert.deepEqual(parseQr('kolo2.!!!.a.b.c.d.1.e'), { ok: false, reason: 'malformed' });
  // a kolo1 payload from the old rider-displayed flow is not a payment authorization at all
  assert.deepEqual(parseQr('kolo1.a.b.c.1.d'), { ok: false, reason: 'not_kolocommute' });
});

test('sticker: the printed code stays small enough to scan across a bus', () => {
  const s = setup();
  const text = createSticker({ driver: s.driver, routeId: s.routeId });
  // This one IS read by a camera, often a cheap one in bad light, from a seat away. Keeping it short keeps
  // the QR's module count low, which is what makes it readable at distance.
  assert.ok(text.length < 120, `sticker is ${text.length} chars; keep it scannable`);
  const parsed = parseSticker(text);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.sticker, { driver: s.driver, routeId: s.routeId });
  // an authorization is not a sticker, and vice versa: the prefixes keep them apart
  assert.equal(parseSticker(createQr({ wallet: s.walletAddress, driver: s.driver, routeId: s.routeId, keys: s.device, now: Date.now(), ttlMs: 1000 }).text).ok, false);
});

test('device authorization: message is bound to wallet + device, signature normalization', () => {
  const s = setup();
  const msg = deviceAuthMessage({ wallet: s.walletAddress, deviceKey: s.device.publicKey, issuedAt: '2026-11-27T06:00:00.000Z' });
  assert.match(msg, new RegExp(s.walletAddress));
  const bytes = utf8(msg);
  const sig = nacl.sign.detached(bytes, s.wallet.secretKey);
  assert.deepEqual(extractSignature(sig, bytes), sig);
  const combined = new Uint8Array([...bytes, ...sig]);
  assert.deepEqual(extractSignature(combined, bytes), sig);
  assert.throws(() => extractSignature(new Uint8Array(10), bytes));
  assert.ok(nacl.sign.detached.verify(bytes, sig, s.wallet.publicKey));
});
