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

/** "4.75" style, trimmed to at most `maxDp` decimals but never fewer than `minDp`. */
export function formatUsdc(minor: string | bigint, opts: { minDp?: number; maxDp?: number } = {}): string {
  const { minDp = 2, maxDp = 4 } = opts;
  const v = toMinor(minor);
  const negative = v < 0n;
  const abs = negative ? -v : v;
  const whole = abs / SCALE;
  let frac = (abs % SCALE).toString().padStart(USDC_DECIMALS, '0').slice(0, maxDp);
  while (frac.length > minDp && frac.endsWith('0')) frac = frac.slice(0, -1);
  while (frac.length < minDp) frac += '0';
  return `${negative ? '-' : ''}${groupThousands(whole.toString())}${frac ? '.' + frac : ''}`;
}

/** Display-only naira estimate. Rounded to the nearest naira. */
export function formatNgn(minor: string | bigint, ngnPerUsdc: number): string {
  const v = toMinor(minor);
  const rateMicro = BigInt(Math.round(ngnPerUsdc * 1_000_000)); // naira per USDC, micro precision
  const naira = (v * rateMicro) / (SCALE * 1_000_000n);
  const remainder = (v * rateMicro) % (SCALE * 1_000_000n);
  const rounded = remainder * 2n >= SCALE * 1_000_000n ? naira + 1n : naira;
  return `₦${groupThousands(rounded.toString())}`;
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
