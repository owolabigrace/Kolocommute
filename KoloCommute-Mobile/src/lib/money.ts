/**
 * Money is carried as USDC "minor units" (6 decimals) in a decimal string, exactly as the backend sends it.
 * 1 USDC = "1000000". Strings avoid float drift and fit JSON; we use BigInt for arithmetic.
 */
export const USDC_DECIMALS = 6;
const SCALE = 10n ** BigInt(USDC_DECIMALS);

export function toMinor(value: string | number | bigint): bigint {
  if (typeof value === 'bigint') return value;
  const text = String(value).trim();
  if (!/^-?\d+$/.test(text)) throw new Error(`Invalid minor-unit amount: ${text}`);
  return BigInt(text);
}

/**
 * "4.75" style, rounded to at most `maxDp` decimals but never fewer than `minDp`.
 *
 * Rounds (half away from zero) rather than truncating. Truncating understates every amount it touches:
 * 1234.56789 would print as "1,234.5678", which is wrong in the direction that favours us over the rider.
 * Rounding happens before the split so a carry reaches the whole part ("1.99999" -> "2.00"), and this is
 * display only -- `toMinor` / `parseUsdc` keep full precision, and nothing here is ever fed back into a
 * balance or a transfer amount.
 *
 * An amount below half of the last shown place still prints as zero, because that is what rounding means.
 * If dust ever needs to be visible, that is a separate rule ("<0.01"), not a change to this one.
 */
export function formatUsdc(minor: string | bigint, opts: { minDp?: number; maxDp?: number } = {}): string {
  const { minDp = 2, maxDp = 4 } = opts;
  const dp = Math.min(Math.max(maxDp, minDp), USDC_DECIMALS);
  const v = toMinor(minor);
  const negative = v < 0n;
  const abs = negative ? -v : v;
  const step = 10n ** BigInt(USDC_DECIMALS - dp); // minor units per shown place
  const units = (abs + step / 2n) / step; // the value in 10^-dp units, rounded
  const shown = 10n ** BigInt(dp);
  const whole = units / shown;
  let frac = (units % shown).toString().padStart(dp, '0');
  while (frac.length > minDp && frac.endsWith('0')) frac = frac.slice(0, -1);
  while (frac.length < minDp) frac += '0';
  return `${negative ? '-' : ''}${groupThousands(whole.toString())}${frac ? '.' + frac : ''}`;
}

/**
 * Display-only naira estimate, rounded to the nearest naira (half away from zero).
 * Magnitude is rounded before the sign goes back on, so a negative amount rounds the same way a positive
 * one does -- BigInt division truncates toward zero, which would otherwise round -0.5 and +0.5 differently.
 */
export function formatNgn(minor: string | bigint, ngnPerUsdc: number): string {
  const v = toMinor(minor);
  const negative = v < 0n;
  const abs = negative ? -v : v;
  const rateMicro = BigInt(Math.round(ngnPerUsdc * 1_000_000)); // naira per USDC, micro precision
  const divisor = SCALE * 1_000_000n;
  const naira = (abs * rateMicro) / divisor;
  const remainder = (abs * rateMicro) % divisor;
  const rounded = remainder * 2n >= divisor ? naira + 1n : naira;
  return `${negative ? '-' : ''}₦${groupThousands(rounded.toString())}`;
}

export function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Parse a user-typed or config decimal ("0.25") into minor units. */
export function parseUsdc(text: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) throw new Error(`Invalid USDC amount: ${text}`);
  return BigInt(m[1]!) * SCALE + BigInt((m[2] ?? '').padEnd(USDC_DECIMALS, '0'));
}
