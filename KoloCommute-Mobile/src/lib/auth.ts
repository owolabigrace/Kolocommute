/**
 * Device authorization: the rider's wallet signs a human-readable message binding this phone's device key
 * to their pass. The backend verifies the ed25519 signature with the wallet's public key (base58 address).
 *
 * This module carries BOTH halves on purpose, the way qr.ts does:
 *   - the phone builds the message (`deviceAuthMessage`) and the wallet signs it,
 *   - the backend checks it (`verifyDeviceAuth`) before storing `wallet -> deviceKey`.
 *
 * The backend MUST use `verifyDeviceAuth`, not a substring test. A signed message is a bearer credential:
 * without the `issuedAt` window a captured registration payload is replayable forever, and without exact
 * canonical-form matching a wallet could be tricked into signing a message carrying extra content.
 */
import nacl from 'tweetnacl';
import { fromBase58, fromBase64Url, toBase64Url, utf8 } from './encoding';

export const DEVICE_AUTH_HEADER = 'KoloCommute: link this phone to your transit pass';
export const DEVICE_AUTH_FOOTER = 'Signing does not move any funds.';

/** How far `issuedAt` may sit from the server's clock, in either direction. See docs/API_CONTRACT.md. */
export const DEVICE_AUTH_MAX_AGE_MS = 10 * 60_000;

/** An ed25519 public key is 32 bytes; both the wallet address and the device key must decode to that. */
const PUBKEY_BYTES = 32;

export interface DeviceAuthFields {
  wallet: string;
  /** base64url ed25519 public key of the phone */
  deviceKey: string;
  issuedAt: string;
}

function buildMessage(f: DeviceAuthFields): string {
  return [
    DEVICE_AUTH_HEADER,
    `Wallet: ${f.wallet}`,
    `Device key: ${f.deviceKey}`,
    `Issued at: ${f.issuedAt}`,
    DEVICE_AUTH_FOOTER,
  ].join('\n');
}

export function deviceAuthMessage(args: { wallet: string; deviceKey: Uint8Array; issuedAt: string }): string {
  return buildMessage({ wallet: args.wallet, deviceKey: toBase64Url(args.deviceKey), issuedAt: args.issuedAt });
}

export function deviceAuthBytes(message: string): Uint8Array {
  return utf8(message);
}

function field(line: string | undefined, label: string): string | null {
  if (line === undefined || !line.startsWith(label)) return null;
  const value = line.slice(label.length);
  return value.length > 0 ? value : null;
}

/**
 * Reads the signed text back into its fields, or null if it is not exactly a device-authorization message.
 * Strict by design: the parsed fields are re-serialized and must reproduce the input byte for byte, so no
 * extra lines, reordering or trailing whitespace can ride along inside something a wallet already signed.
 */
export function parseDeviceAuthMessage(message: string): DeviceAuthFields | null {
  const lines = message.split('\n');
  if (lines.length !== 5) return null;
  if (lines[0] !== DEVICE_AUTH_HEADER || lines[4] !== DEVICE_AUTH_FOOTER) return null;

  const wallet = field(lines[1], 'Wallet: ');
  const deviceKey = field(lines[2], 'Device key: ');
  const issuedAt = field(lines[3], 'Issued at: ');
  if (wallet === null || deviceKey === null || issuedAt === null) return null;

  const fields: DeviceAuthFields = { wallet, deviceKey, issuedAt };
  if (buildMessage(fields) !== message) return null;
  return fields;
}

export type DeviceAuthReason =
  | 'malformed'
  | 'wallet_mismatch'
  | 'device_mismatch'
  | 'stale'
  | 'bad_signature';

export type DeviceAuthResult = { ok: true; fields: DeviceAuthFields } | { ok: false; reason: DeviceAuthReason };

/**
 * The check the backend runs on `POST /v1/devices`, in the order the contract lists:
 * the message is canonical, it names the wallet and device key the request claims, it was issued recently,
 * and the wallet really signed it.
 *
 * `now` is the server's clock. `maxAgeMs` defaults to +/- 10 minutes.
 */
export function verifyDeviceAuth(
  req: { wallet: string; deviceKey: string; issuedAt: string; message: string; signature: string },
  opts: { now: number; maxAgeMs?: number },
): DeviceAuthResult {
  const fields = parseDeviceAuthMessage(req.message);
  if (!fields) return { ok: false, reason: 'malformed' };

  // The request's own fields are what gets stored, so they must match the text that was signed.
  if (fields.wallet !== req.wallet) return { ok: false, reason: 'wallet_mismatch' };
  if (fields.deviceKey !== req.deviceKey) return { ok: false, reason: 'device_mismatch' };
  if (fields.issuedAt !== req.issuedAt) return { ok: false, reason: 'malformed' };

  let walletKey: Uint8Array;
  try {
    walletKey = fromBase58(fields.wallet);
    if (walletKey.length !== PUBKEY_BYTES) return { ok: false, reason: 'malformed' };
    if (fromBase64Url(fields.deviceKey).length !== PUBKEY_BYTES) return { ok: false, reason: 'malformed' };
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  const issued = Date.parse(fields.issuedAt);
  if (Number.isNaN(issued)) return { ok: false, reason: 'malformed' };
  if (Math.abs(opts.now - issued) > (opts.maxAgeMs ?? DEVICE_AUTH_MAX_AGE_MS)) return { ok: false, reason: 'stale' };

  try {
    const valid = nacl.sign.detached.verify(deviceAuthBytes(req.message), fromBase64Url(req.signature), walletKey);
    return valid ? { ok: true, fields } : { ok: false, reason: 'bad_signature' };
  } catch {
    return { ok: false, reason: 'bad_signature' };
  }
}

/**
 * Wallets differ in what "sign message" returns: some give the 64-byte signature, some give
 * message||signature. Normalize to the 64-byte detached signature.
 */
export function extractSignature(result: Uint8Array, message: Uint8Array): Uint8Array {
  if (result.length === 64) return result;
  if (result.length === message.length + 64) return result.slice(message.length);
  throw new Error(`Unexpected signature length ${result.length}`);
}
