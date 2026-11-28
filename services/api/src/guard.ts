/**
 * Two guards for running on a public URL.
 *
 * What this is honest about: `KOLO_API_KEY` is shipped inside the APK, so anyone who unzips the APK has
 * it. It stops drive-by scraping and bots, not a determined person. The real fix for read privacy is to
 * make the rider's phone sign read requests the way it already signs payments -- the device key is right
 * there -- but that needs a change in the app's api client, so it is a deliberate next step rather than
 * something smuggled in here. Charges were never exposed: they need the rider's device signature.
 *
 * Without KOLO_API_KEY set, the gate is off entirely, so local development and the tests are unaffected.
 */
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { HttpError } from './service.js';

export function makeAuthGate(key: string | undefined) {
  if (!key) return () => {};
  const expected = Buffer.from(key, 'utf8');
  return (req: IncomingMessage) => {
    const header = req.headers.authorization ?? '';
    const given = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '', 'utf8');
    // Equal lengths first: timingSafeEqual throws on a mismatch, and the length is not a secret.
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new HttpError(401, 'unauthorized', 'Missing or invalid API key.');
    }
  };
}

/**
 * Per-IP token bucket. Cheap insurance against someone walking the pass endpoints: wallet addresses are
 * public on chain, so without this, knowing an address is enough to pull a rider's whole history quickly.
 */
export function makeRateLimiter(opts: { perMinute?: number; burst?: number } = {}) {
  const perMinute = opts.perMinute ?? 120;
  const burst = opts.burst ?? 40;
  const refillPerMs = perMinute / 60_000;
  const buckets = new Map<string, { tokens: number; at: number }>();

  // Unbounded growth would be its own denial of service, so idle buckets are dropped.
  setInterval(() => {
    const cutoff = Date.now() - 10 * 60_000;
    for (const [ip, b] of buckets) if (b.at < cutoff) buckets.delete(ip);
  }, 60_000).unref();

  return (req: IncomingMessage) => {
    // Fly and most proxies set x-forwarded-for; the left-most entry is the client.
    const fwd = req.headers['x-forwarded-for'];
    const ip = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
    const nowMs = Date.now();
    const b = buckets.get(ip) ?? { tokens: burst, at: nowMs };
    b.tokens = Math.min(burst, b.tokens + (nowMs - b.at) * refillPerMs);
    b.at = nowMs;
    if (b.tokens < 1) {
      buckets.set(ip, b);
      throw new HttpError(429, 'rate_limited', 'Too many requests. Slow down and try again.');
    }
    b.tokens -= 1;
    buckets.set(ip, b);
  };
}
