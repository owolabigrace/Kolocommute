/**
 * Runtime configuration. EXPO_PUBLIC_* vars are inlined by Metro at build time.
 * Access them with static `process.env.EXPO_PUBLIC_X` expressions only (dynamic lookups are not inlined).
 */
export type ApiMode = 'mock' | 'live';

const rawMode = process.env.EXPO_PUBLIC_API_MODE;

export const config = {
  apiMode: (rawMode === 'live' ? 'live' : 'mock') as ApiMode,
  apiUrl: (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, ''),
  /**
   * Sent as a bearer token on every live request. Not a secret in any real sense -- it is inlined into
   * the APK and anyone who unzips it has it. It keeps casual scrapers off a public backend; it is not
   * authentication. See services/api/src/guard.ts.
   */
  apiKey: process.env.EXPO_PUBLIC_API_KEY ?? '',
  fundingUrl: process.env.EXPO_PUBLIC_FUNDING_URL ?? '',
  dappUri: process.env.EXPO_PUBLIC_DAPP_URI ?? 'https://kolocommute.app',
  cluster: (process.env.EXPO_PUBLIC_SOLANA_CLUSTER === 'devnet' ? 'devnet' : 'mainnet-beta') as
    | 'mainnet-beta'
    | 'devnet',
  ngnPerUsdc: Number(process.env.EXPO_PUBLIC_NGN_PER_USDC ?? '1500') || 1500,
  /** How long a rider's QR stays valid. Backend must enforce the same window (see docs/API_CONTRACT.md). */
  qrTtlMs: 120_000,
} as const;

export const isMock = config.apiMode === 'mock';

export function explorerTxUrl(signature: string): string {
  const q = config.cluster === 'devnet' ? '?cluster=devnet' : '';
  return `https://explorer.solana.com/tx/${signature}${q}`;
}

export function explorerAddressUrl(address: string): string {
  const q = config.cluster === 'devnet' ? '?cluster=devnet' : '';
  return `https://explorer.solana.com/address/${address}${q}`;
}

export function fundingLink(wallet: string): string {
  const base = config.fundingUrl || 'https://example.com/fund';
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}to=${encodeURIComponent(wallet)}`;
}
