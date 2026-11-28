/** Demo-only helpers: a built-in rider so a single phone can demonstrate the full scan-and-pay loop. */
import nacl from 'tweetnacl';
import { deviceAuthBytes, deviceAuthMessage } from '@/lib/auth';
import { toBase58, toBase64Url } from '@/lib/encoding';
import { createQr } from '@/lib/qr';
import { config } from '@/lib/config';
import { mockBackend } from './mock';

let rider: { wallet: nacl.SignKeyPair; device: nacl.SignKeyPair; address: string } | null = null;

export async function demoRiderAuthorization(driver: string, routeId: string): Promise<string> {
  if (!rider) {
    const wallet = nacl.sign.keyPair();
    const device = nacl.sign.keyPair();
    const address = toBase58(wallet.publicKey);
    const issuedAt = new Date().toISOString();
    const message = deviceAuthMessage({ wallet: address, deviceKey: device.publicKey, issuedAt });
    await mockBackend.registerDevice({
      wallet: address,
      deviceKey: toBase64Url(device.publicKey),
      issuedAt,
      message,
      signature: toBase64Url(nacl.sign.detached(deviceAuthBytes(message), wallet.secretKey)),
    });
    rider = { wallet, device, address };
  }
  const pass = await mockBackend.getPass(rider.address);
  if (BigInt(pass.balance) < 1_000_000n) mockBackend.demoTopUp(rider.address, 5_000_000n, 'Base');
  return createQr({ wallet: rider.address, driver, routeId, keys: rider.device, now: Date.now(), ttlMs: config.qrTtlMs }).text;
}

let demoDriver: string | null = null;
/** Demo-only: a stand-in driver so one phone can show the rider's scan-and-pay without a second device. */
export function demoDriverWallet(): string {
  if (!demoDriver) demoDriver = toBase58(nacl.sign.keyPair().publicKey);
  return demoDriver;
}
