/**
 * Device authorization: the rider's wallet signs a human-readable message binding this phone's device key
 * to their pass. The backend verifies the ed25519 signature with the wallet's public key (base58 address).
 */
import { toBase64Url, utf8 } from './encoding';

export function deviceAuthMessage(args: { wallet: string; deviceKey: Uint8Array; issuedAt: string }): string {
  return [
    'KoloCommute: link this phone to your transit pass',
    `Wallet: ${args.wallet}`,
    `Device key: ${toBase64Url(args.deviceKey)}`,
    `Issued at: ${args.issuedAt}`,
    'Signing does not move any funds.',
  ].join('\n');
}

export function deviceAuthBytes(message: string): Uint8Array {
  return utf8(message);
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
