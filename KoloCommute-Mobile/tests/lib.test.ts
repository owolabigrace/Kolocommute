import test from 'node:test';
import assert from 'node:assert/strict';
import nacl from 'tweetnacl';
import { fromBase58, fromBase64Url, toBase58, toBase64Url } from '../src/lib/encoding';
import { formatNgn, formatUsdc, parseUsdc } from '../src/lib/money';
import { createQr, parseQr, serializeQr, verifyQr } from '../src/lib/qr';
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
  assert.equal(formatUsdc('1234567890'), '1,234.5678');
  assert.equal(formatUsdc('-500000'), '-0.50');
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
  return { wallet, device, walletAddress, deviceKey: toBase64Url(device.publicKey) };
}

test('QR: create, serialize, parse, verify', () => {
  const s = setup();
  const now = 1_700_000_000_000;
  const { text } = createQr({ wallet: s.walletAddress, keys: s.device, now, ttlMs: 120_000 });
  assert.ok(text.length < 260, `QR text is ${text.length} chars; keep it scannable`);
  const parsed = parseQr(text);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  assert.equal(serializeQr(parsed.payload), text);
  assert.deepEqual(verifyQr(parsed.payload, { now: now + 1000, registeredDeviceKey: s.deviceKey }), { ok: true });
});

test('QR: rejects expiry, tampering, wrong device, junk', () => {
  const s = setup();
  const now = 1_700_000_000_000;
  const { payload } = createQr({ wallet: s.walletAddress, keys: s.device, now, ttlMs: 120_000 });
  assert.deepEqual(verifyQr(payload, { now: now + 120_000, registeredDeviceKey: s.deviceKey }), { ok: false, reason: 'expired' });
  // tampered expiry (attacker extends validity) must break the signature
  const extended = { ...payload, expiresAt: payload.expiresAt + 3_600_000 };
  assert.deepEqual(verifyQr(extended, { now, registeredDeviceKey: s.deviceKey }), { ok: false, reason: 'bad_signature' });
  // tampered wallet (attacker swaps in a richer wallet)
  const other = setup();
  const swapped = { ...payload, wallet: other.walletAddress };
  assert.deepEqual(verifyQr(swapped, { now, registeredDeviceKey: s.deviceKey }), { ok: false, reason: 'bad_signature' });
  // device key not the one registered for that wallet
  assert.deepEqual(verifyQr(payload, { now, registeredDeviceKey: other.deviceKey }), { ok: false, reason: 'wrong_device' });
  // an attacker signing with their own key but claiming the victim's device key
  const forged = createQr({ wallet: s.walletAddress, keys: { publicKey: s.device.publicKey, secretKey: nacl.sign.keyPair().secretKey }, now, ttlMs: 1000 });
  assert.equal(verifyQr(forged.payload, { now, registeredDeviceKey: s.deviceKey }).ok, false);

  assert.deepEqual(parseQr('https://example.com'), { ok: false, reason: 'not_kolocommute' });
  assert.deepEqual(parseQr('kolo1.only.three.parts'), { ok: false, reason: 'malformed' });
  assert.deepEqual(parseQr('kolo1.!!!.a.b.1.c'), { ok: false, reason: 'malformed' });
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
