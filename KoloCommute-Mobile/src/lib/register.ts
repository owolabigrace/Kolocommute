import { api } from '@/api';
import { deviceAuthBytes, deviceAuthMessage } from './auth';
import { toBase64Url } from './encoding';
import { getDeviceKeys } from './keys';
import { signMessage, type WalletSession } from '@/wallet';
import { useSession } from '@/state/session';

/**
 * Links this phone's device key to the rider's wallet (one wallet signature, no funds move).
 * Safe to call repeatedly: it returns immediately if this wallet + device pair is already registered.
 */
export async function ensureDeviceRegistered(wallet: WalletSession): Promise<void> {
  const keys = await getDeviceKeys();
  const deviceKey = toBase64Url(keys.publicKey);
  const marker = `${wallet.address}:${deviceKey}`;
  if (useSession.getState().registeredFor === marker) return;

  const issuedAt = new Date().toISOString();
  const message = deviceAuthMessage({ wallet: wallet.address, deviceKey: keys.publicKey, issuedAt });
  const signature = await signMessage(wallet, deviceAuthBytes(message));
  await api.registerDevice({
    wallet: wallet.address,
    deviceKey,
    issuedAt,
    message,
    signature: toBase64Url(signature),
  });
  useSession.getState().markRegistered(marker);
}
