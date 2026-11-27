import { useCallback, useEffect, useRef, useState } from 'react';
import { config } from '@/lib/config';
import { getDeviceKeys } from '@/lib/keys';
import { createQr } from '@/lib/qr';

/** Rotating, short-lived rider QR. Re-signs itself shortly before it expires. */
export function useQrTicket(wallet: string | undefined, active: boolean) {
  const [ticket, setTicket] = useState<{ text: string; expiresAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);
  const building = useRef(false);

  const build = useCallback(async () => {
    if (!wallet || building.current) return;
    building.current = true;
    try {
      const keys = await getDeviceKeys();
      const t = Date.now();
      const { text, payload } = createQr({ wallet, keys, now: t, ttlMs: config.qrTtlMs });
      setTicket({ text, expiresAt: payload.expiresAt });
      setError(null);
    } catch {
      setError('Could not create your QR code. Close and reopen the app.');
    } finally {
      building.current = false;
    }
  }, [wallet]);

  // first build + rebuild when the screen becomes active again
  useEffect(() => {
    if (active) void build();
  }, [active, build]);

  // tick, and refresh 15 seconds before expiry (or at once if already expired)
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      setTicket((cur) => {
        if (!cur || cur.expiresAt - t <= 15_000) void build();
        return cur;
      });
    }, 500);
    return () => clearInterval(id);
  }, [active, build]);

  const msLeft = ticket ? Math.max(0, ticket.expiresAt - now) : 0;
  return { text: ticket?.text ?? null, msLeft, ttlMs: config.qrTtlMs, error, refresh: build };
}
