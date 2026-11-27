import nacl from 'tweetnacl';
import { fromBase64Url, toBase64Url } from './encoding';
import { deleteItem, getItem, setItem } from './storage';
import type { DeviceKeys } from './qr';

const DEVICE_KEY = 'kolo.device.secret';
const DEMO_WALLET_KEY = 'kolo.demo.wallet';

let cachedDevice: DeviceKeys | null = null;

/** The phone's ed25519 key. Generated once, stored in the Android Keystore via SecureStore. */
export async function getDeviceKeys(): Promise<DeviceKeys> {
  if (cachedDevice) return cachedDevice;
  const saved = await getItem(DEVICE_KEY);
  if (saved) {
    try {
      const secretKey = fromBase64Url(saved);
      if (secretKey.length === 64) {
        cachedDevice = nacl.sign.keyPair.fromSecretKey(secretKey);
        return cachedDevice;
      }
    } catch {
      /* fall through and regenerate */
    }
  }
  const fresh = nacl.sign.keyPair();
  await setItem(DEVICE_KEY, toBase64Url(fresh.secretKey));
  cachedDevice = fresh;
  return fresh;
}

/** Demo wallet (mock mode only): a real ed25519 keypair so the mock backend can verify real signatures. */
export async function getDemoWallet(): Promise<DeviceKeys> {
  const saved = await getItem(DEMO_WALLET_KEY);
  if (saved) {
    try {
      const secretKey = fromBase64Url(saved);
      if (secretKey.length === 64) return nacl.sign.keyPair.fromSecretKey(secretKey);
    } catch {
      /* regenerate */
    }
  }
  const fresh = nacl.sign.keyPair();
  await setItem(DEMO_WALLET_KEY, toBase64Url(fresh.secretKey));
  return fresh;
}

export async function resetKeys(): Promise<void> {
  cachedDevice = null;
  await deleteItem(DEVICE_KEY);
  await deleteItem(DEMO_WALLET_KEY);
}
