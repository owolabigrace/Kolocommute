/**
 * Drives a running API over HTTP exactly as the app would: link a phone, top up, scan a sticker, pay.
 * Nothing is stubbed -- the signatures are real and the server verifies them.
 *
 *   npm start            # in one terminal (KOLO_DEV_ENDPOINTS=1 for the top-up shortcut)
 *   npm run smoke        # in another
 */
import nacl from 'tweetnacl';
import { deviceAuthBytes, deviceAuthMessage } from '../../../KoloCommute-Mobile/src/lib/auth.js';
import { createQr } from '../../../KoloCommute-Mobile/src/lib/qr.js';
import { createSticker, parseSticker } from '../../../KoloCommute-Mobile/src/lib/sticker.js';
import { toBase58, toBase64Url } from '../../../KoloCommute-Mobile/src/lib/encoding.js';

const BASE = process.env.KOLO_API ?? 'http://localhost:8799';
const KEY = process.env.KOLO_API_KEY ?? '';
const TOPUP_KEY = process.env.KOLO_TOPUP_KEY ?? '';

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(KEY ? { authorization: `Bearer ${KEY}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json as Record<string, never>;
}

async function main() {
  const wallet = nacl.sign.keyPair();
  const device = nacl.sign.keyPair();
  const address = toBase58(wallet.publicKey);
  const driver = toBase58(nacl.sign.keyPair().publicKey);

  // 1. Link the phone: the wallet signs once, authorizing the device key to spend.
  const issuedAt = new Date().toISOString();
  const message = deviceAuthMessage({ wallet: address, deviceKey: device.publicKey, issuedAt });
  await call('POST', '/v1/devices', {
    wallet: address,
    deviceKey: toBase64Url(device.publicKey),
    issuedAt,
    message,
    signature: toBase64Url(nacl.sign.detached(deviceAuthBytes(message), wallet.secretKey)),
  });
  console.log(`linked          ${address}`);

  // 2. Money arrives (stands in for a LI.FI top-up).
  // The operator key is separate from the app's bearer key on purpose: it is never built into the APK.
  await call('POST', '/v1/dev/topup', { wallet: address, amount: '5000000' }, TOPUP_KEY ? { 'x-topup-key': TOPUP_KEY } : {});
  console.log(`balance         ${(await call('GET', `/v1/passes/${address}`)).balance}`);

  // 3. The rider scans the driver's door sticker.
  const sticker = parseSticker(createSticker({ driver, routeId: 'yaba-oshodi' }));
  if (!sticker.ok) throw new Error('sticker did not parse');
  console.log(`scanned         ${sticker.sticker.routeId} / driver ${sticker.sticker.driver.slice(0, 8)}…`);

  // 4. The phone signs one authorization naming that driver and route. No fare is sent.
  const { text, payload } = createQr({
    wallet: address,
    driver: sticker.sticker.driver,
    routeId: sticker.sticker.routeId,
    keys: device,
    now: Date.now(),
    ttlMs: 120_000,
  });
  const charge = (await call('POST', '/v1/charges', { authorization: text }, { 'Idempotency-Key': payload.nonce })) as Record<string, string>;
  console.log(`charged         ${charge.amount} minor units, status=${charge.status}`);
  console.log(`signature       ${charge.signature}`);

  // 5. The guarantees worth checking from outside.
  const retry = (await call('POST', '/v1/charges', { authorization: text }, { 'Idempotency-Key': payload.nonce })) as Record<string, string>;
  if (retry.id !== charge.id) throw new Error('a retry created a second charge');
  const after = (await call('GET', `/v1/passes/${address}`)) as Record<string, string>;
  if (after.balance !== '4700000') throw new Error(`expected 4700000 after one fare, got ${after.balance}`);
  console.log(`retry           same charge, balance still ${after.balance}`);

  const replay = await fetch(`${BASE}/v1/charges`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': 'a-different-key', ...(KEY ? { authorization: `Bearer ${KEY}` } : {}) },
    body: JSON.stringify({ authorization: text }),
  });
  const replayBody = (await replay.json()) as { error?: { reason?: string } };
  if (replayBody.error?.reason !== 'qr_replayed') throw new Error(`expected qr_replayed, got ${JSON.stringify(replayBody)}`);
  console.log(`replay          refused (${replayBody.error.reason})`);

  const today = (await call('GET', `/v1/drivers/${driver}/today`)) as Record<string, string>;
  console.log(`driver today    ${today.total} over ${today.count} fare(s)`);

  const receipt = (await call('GET', `/v1/transactions/${charge.id}?viewer=${address}`)) as Record<string, unknown>;
  console.log(`receipt         direction=${receipt.direction} simulated=${receipt.simulated ?? false}`);
  console.log('\nPASS -- full flow over HTTP.');
}

main().catch((err) => {
  console.error('\nFAILED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
