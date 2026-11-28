/**
 * Rider QR payloads.
 *
 * The rider's phone holds a device key (ed25519). At onboarding the rider's *wallet* signs a message that
 * authorizes that device key to spend from the pass (see lib/auth.ts). After that, every QR is signed by the
 * device key: no wallet round-trip while boarding, and a screenshot of an old QR is useless once it expires.
 *
 *   kolo1.<wallet>.<deviceKey>.<nonce>.<expiresAtMs>.<signature>
 *   signature = ed25519(deviceSecret, utf8("kolo1|<wallet>|<deviceKey>|<nonce>|<expiresAtMs>"))
 *
 * wallet = base58, deviceKey / nonce / signature = base64url, expiresAtMs = unix ms.
 * The backend MUST: verify the signature against the device key registered for that wallet, reject expired
 * payloads, and reject a nonce it has already seen (replay). This module is also used by the mock backend.
 *
 * On clocks. `expiresAt` is minted by the rider's phone and checked against the server's clock, so the two
 * disagree in the field. `verifyQr` therefore takes two bounds instead of one:
 *   - `skewMs` forgives a phone running slightly slow, whose tickets would otherwise be born expired.
 *   - `maxTtlMs` caps how far ahead `expiresAt` may sit, so a phone running fast (or a tampered client)
 *     cannot mint a ticket that stays valid for hours. The short window is the security property, and it
 *     has to be enforced by the verifier, not trusted to an honest client.
 * A phone whose clock is wrong by more than `skewMs` still fails, which is correct: it cannot prove
 * freshness. Surface that to the rider as "check your phone's date and time" rather than a generic error.
 */
import nacl from 'tweetnacl';
import { fromBase64Url, toBase64Url, utf8 } from './encoding';

export const QR_PREFIX = 'kolo1';

/** Tolerance on the expiry edge, for a rider's phone running behind the server. */
export const QR_SKEW_MS = 30_000;

/**
 * Hard ceiling on `expiresAt - now`. The honest client mints `config.qrTtlMs` (120 s); this ceiling exists
 * only to bound a client whose clock runs fast or which was tampered with.
 */
export const QR_MAX_TTL_MS = 300_000;

export type QrPayload = {
  wallet: string;
  deviceKey: string;
  nonce: string;
  expiresAt: number;
  signature: string;
};

export type DeviceKeys = { publicKey: Uint8Array; secretKey: Uint8Array };

export function signingString(p: Pick<QrPayload, 'wallet' | 'deviceKey' | 'nonce' | 'expiresAt'>): string {
  return `${QR_PREFIX}|${p.wallet}|${p.deviceKey}|${p.nonce}|${p.expiresAt}`;
}

export function createQr(args: {
  wallet: string;
  keys: DeviceKeys;
  now: number;
  ttlMs: number;
  nonce?: Uint8Array;
}): { text: string; payload: QrPayload } {
  const nonceBytes = args.nonce ?? nacl.randomBytes(12);
  const base = {
    wallet: args.wallet,
    deviceKey: toBase64Url(args.keys.publicKey),
    nonce: toBase64Url(nonceBytes),
    expiresAt: args.now + args.ttlMs,
  };
  const signature = toBase64Url(nacl.sign.detached(utf8(signingString(base)), args.keys.secretKey));
  const payload: QrPayload = { ...base, signature };
  return { text: serializeQr(payload), payload };
}

export function serializeQr(p: QrPayload): string {
  return [QR_PREFIX, p.wallet, p.deviceKey, p.nonce, String(p.expiresAt), p.signature].join('.');
}

export type ParseResult = { ok: true; payload: QrPayload } | { ok: false; reason: 'not_kolocommute' | 'malformed' };

export function parseQr(text: string): ParseResult {
  const parts = text.trim().split('.');
  if (parts[0] !== QR_PREFIX) return { ok: false, reason: 'not_kolocommute' };
  if (parts.length !== 6) return { ok: false, reason: 'malformed' };
  const [, wallet, deviceKey, nonce, exp, signature] = parts as [string, string, string, string, string, string];
  const expiresAt = Number(exp);
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) return { ok: false, reason: 'malformed' };
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) return { ok: false, reason: 'malformed' };
  for (const part of [deviceKey, nonce, signature]) if (!/^[A-Za-z0-9_-]+$/.test(part)) return { ok: false, reason: 'malformed' };
  return { ok: true, payload: { wallet, deviceKey, nonce, expiresAt, signature } };
}

export type VerifyReason = 'expired' | 'bad_signature' | 'wrong_device' | 'ttl_too_long';
export type VerifyResult = { ok: true } | { ok: false; reason: VerifyReason };

/**
 * `registeredDeviceKey` is what the backend has on file for `payload.wallet`.
 * `now` is the server's clock; `skewMs` and `maxTtlMs` default to QR_SKEW_MS / QR_MAX_TTL_MS (see above).
 */
export function verifyQr(
  payload: QrPayload,
  opts: { now: number; registeredDeviceKey: string; skewMs?: number; maxTtlMs?: number },
): VerifyResult {
  const skewMs = opts.skewMs ?? QR_SKEW_MS;
  const maxTtlMs = opts.maxTtlMs ?? QR_MAX_TTL_MS;
  if (payload.deviceKey !== opts.registeredDeviceKey) return { ok: false, reason: 'wrong_device' };
  // Checked before expiry: an over-long window is a tampered or badly-skewed client, not a stale ticket.
  if (payload.expiresAt - opts.now > maxTtlMs + skewMs) return { ok: false, reason: 'ttl_too_long' };
  if (opts.now >= payload.expiresAt + skewMs) return { ok: false, reason: 'expired' };
  try {
    const valid = nacl.sign.detached.verify(
      utf8(signingString(payload)),
      fromBase64Url(payload.signature),
      fromBase64Url(payload.deviceKey),
    );
    return valid ? { ok: true } : { ok: false, reason: 'bad_signature' };
  } catch {
    return { ok: false, reason: 'bad_signature' };
  }
}
