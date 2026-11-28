/**
 * Payment authorizations.
 *
 * The driver prints a static sticker (lib/sticker.ts). The rider scans it, confirms, and the rider's phone
 * signs ONE payment authorization. The rider's phone holds a device key (ed25519); at onboarding the rider's
 * *wallet* signs a message that authorizes that device key to spend from the pass (lib/auth.ts). After that,
 * each payment is signed by the device key: no wallet round-trip at the door.
 *
 *   kolo2.<wallet>.<deviceKey>.<driver>.<routeId>.<nonce>.<expiresAtMs>.<signature>
 *   signature = ed25519(deviceSecret, utf8("kolo2|<wallet>|<deviceKey>|<driver>|<routeId>|<nonce>|<expiresAtMs>"))
 *
 * wallet / driver = base58, deviceKey / nonce / signature = base64url, routeId = [a-z0-9-]+, expiresAtMs = unix ms.
 * Binding driver and route into the signature means an authorization can only pay that driver for that route.
 * The backend MUST: verify the signature against the device key registered for that wallet, reject expired
 * payloads, reject a nonce it has already seen (replay), and derive the fare from the route itself.
 * This module is also used by the mock backend.
 */
import nacl from 'tweetnacl';
import { fromBase64Url, toBase64Url, utf8 } from './encoding';

export const WALLET_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const ROUTE_ID_RE = /^[a-z0-9-]{1,40}$/;
export const QR_PREFIX = 'kolo2';

export type QrPayload = {
  wallet: string;
  deviceKey: string;
  driver: string;
  routeId: string;
  nonce: string;
  expiresAt: number;
  signature: string;
};

export type DeviceKeys = { publicKey: Uint8Array; secretKey: Uint8Array };

export function signingString(p: Pick<QrPayload, 'wallet' | 'deviceKey' | 'driver' | 'routeId' | 'nonce' | 'expiresAt'>): string {
  return `${QR_PREFIX}|${p.wallet}|${p.deviceKey}|${p.driver}|${p.routeId}|${p.nonce}|${p.expiresAt}`;
}

export function createQr(args: {
  wallet: string;
  driver: string;
  routeId: string;
  keys: DeviceKeys;
  now: number;
  ttlMs: number;
  nonce?: Uint8Array;
}): { text: string; payload: QrPayload } {
  const nonceBytes = args.nonce ?? nacl.randomBytes(12);
  const base = {
    wallet: args.wallet,
    deviceKey: toBase64Url(args.keys.publicKey),
    driver: args.driver,
    routeId: args.routeId,
    nonce: toBase64Url(nonceBytes),
    expiresAt: args.now + args.ttlMs,
  };
  const signature = toBase64Url(nacl.sign.detached(utf8(signingString(base)), args.keys.secretKey));
  const payload: QrPayload = { ...base, signature };
  return { text: serializeQr(payload), payload };
}

export function serializeQr(p: QrPayload): string {
  return [QR_PREFIX, p.wallet, p.deviceKey, p.driver, p.routeId, p.nonce, String(p.expiresAt), p.signature].join('.');
}

export type ParseResult = { ok: true; payload: QrPayload } | { ok: false; reason: 'not_kolocommute' | 'malformed' };

export function parseQr(text: string): ParseResult {
  const parts = text.trim().split('.');
  if (parts[0] !== QR_PREFIX) return { ok: false, reason: 'not_kolocommute' };
  if (parts.length !== 8) return { ok: false, reason: 'malformed' };
  const [, wallet, deviceKey, driver, routeId, nonce, exp, signature] = parts as [string, string, string, string, string, string, string, string];
  const expiresAt = Number(exp);
  if (!WALLET_RE.test(wallet) || !WALLET_RE.test(driver)) return { ok: false, reason: 'malformed' };
  if (!ROUTE_ID_RE.test(routeId)) return { ok: false, reason: 'malformed' };
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) return { ok: false, reason: 'malformed' };
  for (const part of [deviceKey, nonce, signature]) if (!/^[A-Za-z0-9_-]+$/.test(part)) return { ok: false, reason: 'malformed' };
  return { ok: true, payload: { wallet, deviceKey, driver, routeId, nonce, expiresAt, signature } };
}

export type VerifyResult = { ok: true } | { ok: false; reason: 'expired' | 'bad_signature' | 'wrong_device' };

/** `registeredDeviceKey` is what the backend has on file for `payload.wallet`. */
export function verifyQr(payload: QrPayload, opts: { now: number; registeredDeviceKey: string }): VerifyResult {
  if (payload.deviceKey !== opts.registeredDeviceKey) return { ok: false, reason: 'wrong_device' };
  if (opts.now >= payload.expiresAt) return { ok: false, reason: 'expired' };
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
