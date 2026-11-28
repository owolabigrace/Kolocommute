import { SettlementError } from './types.js';

export interface SettlementConfig {
  /** HTTP RPC endpoint, e.g. https://api.devnet.solana.com */
  rpcUrl: string;
  /** WebSocket RPC endpoint, used to await confirmation, e.g. wss://api.devnet.solana.com */
  /**
   * Unused since settlement moved from a WebSocket subscription to polling getSignatureStatuses.
   * Kept because a durable-nonce path would want it back, and because dropping it from the type would
   * break anyone already setting it. Optional on purpose: the service must not refuse to start over a
   * value it never reads.
   */
  rpcSubscriptionsUrl?: string;
  /**
   * The USDC mint. Deliberately has NO default: a wrong mint moves the wrong asset, so it must be stated.
   * Mainnet USDC is widely published as EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v — verify it against a
   * block explorer yourself before putting it in production config.
   */
  usdcMint: string;
  /**
   * Decimals of `usdcMint` (6 for USDC). This is passed to TransferChecked, which fails on-chain if it does
   * not match the mint. That is the point: a misconfiguration aborts instead of moving a wrong amount.
   */
  decimals: number;
  /** The custody wallet's 64-byte ed25519 secret key. */
  custodySecretKey: Uint8Array;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new SettlementError('not_configured', `${name} is not set.`);
  return value;
}

/**
 * Reads config from the environment. The secret key accepts either base64 or a JSON byte array (the format
 * `solana-keygen` writes), so an operator can paste whichever they have.
 */
export function settlementConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SettlementConfig {
  const raw = env.KOLO_CUSTODY_SECRET_KEY;
  if (!raw) throw new SettlementError('not_configured', 'KOLO_CUSTODY_SECRET_KEY is not set.');

  const decimals = Number(env.KOLO_USDC_DECIMALS ?? '6');
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new SettlementError('not_configured', `KOLO_USDC_DECIMALS must be an integer 0-18, got "${env.KOLO_USDC_DECIMALS}".`);
  }

  return {
    rpcUrl: required(env, 'KOLO_RPC_URL'),
    ...(env.KOLO_RPC_WS_URL ? { rpcSubscriptionsUrl: env.KOLO_RPC_WS_URL } : {}),
    usdcMint: required(env, 'KOLO_USDC_MINT'),
    decimals,
    custodySecretKey: parseSecretKey(raw),
  };
}

export function parseSecretKey(raw: string): Uint8Array {
  const text = raw.trim();
  let bytes: Uint8Array;
  if (text.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new SettlementError('not_configured', 'Custody secret key looked like JSON but could not be parsed.');
    }
    if (!Array.isArray(parsed) || parsed.some((n) => typeof n !== 'number')) {
      throw new SettlementError('not_configured', 'Custody secret key JSON must be an array of numbers.');
    }
    bytes = Uint8Array.from(parsed as number[]);
  } else {
    try {
      bytes = new Uint8Array(Buffer.from(text, 'base64'));
    } catch {
      throw new SettlementError('not_configured', 'Custody secret key is not valid base64.');
    }
  }
  if (bytes.length !== 64) {
    throw new SettlementError('not_configured', `Custody secret key must be 64 bytes, got ${bytes.length}.`);
  }
  return bytes;
}
