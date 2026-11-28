/**
 * The driver's door sticker. Static, printable, and safe to photograph: it names who gets paid and for which
 * route, and nothing else. It carries no money, no secret, and no fare (the backend derives the fare).
 *
 *   kolodrv1.<driverWallet>.<routeId>
 *
 * Pasting someone else's sticker over a driver's is the attack to design for: the rider's confirm screen shows
 * the route, fare and the driver's wallet tail, and the driver's own phone shows each payment as it lands.
 */
import { ROUTE_ID_RE, WALLET_RE } from './qr';

export const STICKER_PREFIX = 'kolodrv1';

export type Sticker = { driver: string; routeId: string };

export function createSticker(s: Sticker): string {
  return `${STICKER_PREFIX}.${s.driver}.${s.routeId}`;
}

export type StickerParse = { ok: true; sticker: Sticker } | { ok: false; reason: 'not_kolocommute' | 'malformed' };

export function parseSticker(text: string): StickerParse {
  const parts = text.trim().split('.');
  if (parts[0] !== STICKER_PREFIX) return { ok: false, reason: 'not_kolocommute' };
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };
  const [, driver, routeId] = parts as [string, string, string];
  if (!WALLET_RE.test(driver) || !ROUTE_ID_RE.test(routeId)) return { ok: false, reason: 'malformed' };
  return { ok: true, sticker: { driver, routeId } };
}
