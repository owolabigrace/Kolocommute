/**
 * Wallet access.
 *  - Android: Seeker Connect (built on Mobile Wallet Adapter; works with Seeker's built-in wallet and other MWA wallets).
 *  - Mock mode only: a clearly labelled demo wallet, so the app runs on web and emulators without a wallet app.
 *
 * Seeker Connect is a native module, so it is required lazily and only on Android. It needs a development build,
 * not Expo Go.
 */
import nacl from 'tweetnacl';
import { Platform } from 'react-native';
import type { ComponentType } from 'react';
import type { SeekerConnectButtonProps } from '@solana-mobile/seeker-connect-react-native';
import { extractSignature } from '@/lib/auth';
import { config, isMock } from '@/lib/config';
import { toBase58 } from '@/lib/encoding';
import { getDemoWallet } from '@/lib/keys';

export type WalletKind = 'seeker' | 'demo';
export interface WalletSession {
  address: string;
  kind: WalletKind;
}
export type Availability = 'certified' | 'other' | 'none' | 'unsupported';

export class WalletError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = 'WalletError';
  }
}

type SeekerModule = typeof import('@solana-mobile/seeker-connect-react-native');
let seekerModule: SeekerModule | null | undefined;
let configured = false;

function loadSeeker(): SeekerModule | null {
  if (seekerModule !== undefined) return seekerModule;
  if (Platform.OS !== 'android') return (seekerModule = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    seekerModule = require('@solana-mobile/seeker-connect-react-native') as SeekerModule;
  } catch {
    seekerModule = null;
  }
  return seekerModule;
}

async function seeker(): Promise<SeekerModule['SeekerConnect']> {
  const mod = loadSeeker();
  if (!mod) throw new WalletError('unsupported', 'Wallet connection needs the Android app (a development or release build).');
  if (!configured) {
    await mod.SeekerConnect.configure({
      identity: { name: 'KoloCommute', uri: config.dappUri, icon: 'favicon.ico' },
      chain: config.cluster === 'devnet' ? 'solana:devnet' : 'solana:mainnet',
    });
    configured = true;
  }
  return mod.SeekerConnect;
}

function friendly(e: unknown): WalletError {
  if (e instanceof WalletError) return e;
  const code = (e as { code?: string } | undefined)?.code ?? 'wallet-error';
  switch (code) {
    case 'no-wallet-found':
      return new WalletError(code, 'No Solana wallet found on this phone. Install Phantom or Solflare, then try again.');
    case 'authorization-declined':
    case 'request-declined':
    case 'cancelled':
      return new WalletError(code, 'You cancelled in your wallet. Nothing was changed.');
    case 'association-failed':
    case 'session-closed':
      return new WalletError(code, 'Could not reach your wallet. Open it once, then try again.');
    default:
      return new WalletError(code, (e as Error | undefined)?.message || 'Something went wrong with your wallet.');
  }
}

export async function walletAvailability(): Promise<Availability> {
  if (!loadSeeker()) return 'unsupported';
  try {
    return await (await seeker()).walletAvailability();
  } catch {
    return 'unsupported';
  }
}

export async function connectSeeker(): Promise<WalletSession> {
  try {
    const auth = await (await seeker()).connect();
    const account = auth.accounts[0];
    if (!account) throw new WalletError('no-account', 'Your wallet did not share an account.');
    return { address: account.address, kind: 'seeker' };
  } catch (e) {
    throw friendly(e);
  }
}

export async function connectDemo(): Promise<WalletSession> {
  if (!isMock) throw new WalletError('demo-disabled', 'The demo wallet is only available in demo builds.');
  const keys = await getDemoWallet();
  return { address: toBase58(keys.publicKey), kind: 'demo' };
}

/** Re-validates a saved session at launch without opening the wallet. */
export async function restoreWallet(saved: WalletSession): Promise<WalletSession | null> {
  if (saved.kind === 'demo') return isMock ? saved : null;
  try {
    const auth = await (await seeker()).restore();
    const account = auth?.accounts.find((a) => a.address === saved.address);
    return account ? saved : null;
  } catch {
    return null;
  }
}

/** Returns the 64-byte detached ed25519 signature of `message` by the connected wallet. */
export async function signMessage(session: WalletSession, message: Uint8Array): Promise<Uint8Array> {
  if (session.kind === 'demo') {
    const keys = await getDemoWallet();
    return nacl.sign.detached(message, keys.secretKey);
  }
  try {
    const [signed] = await (await seeker()).signMessages([session.address], [message]);
    if (!signed) throw new WalletError('no-signature', 'Your wallet did not return a signature.');
    return extractSignature(signed, message);
  } catch (e) {
    throw friendly(e);
  }
}

export async function disconnectWallet(session: WalletSession): Promise<void> {
  if (session.kind !== 'seeker') return;
  try {
    await (await seeker()).disconnect();
  } catch {
    /* already disconnected */
  }
}

/** The native "Connect with Seeker" button, or null when unavailable (web, iOS, missing native module). */
export function getSeekerButton(): ComponentType<SeekerConnectButtonProps> | null {
  const mod = loadSeeker();
  return mod ? (mod.SeekerConnectButton as unknown as ComponentType<SeekerConnectButtonProps>) : null;
}
