import { config } from '@/lib/config';
import {
  type Api,
  ApiError,
  type Charge,
  type ChargeRequest,
  type DriverToday,
  type FailureReason,
  type Pass,
  type RegisterDeviceRequest,
  type Route,
  type Tx,
} from './types';

const TIMEOUT_MS = 15_000;

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  if (!config.apiUrl) throw new ApiError('not_configured', 'EXPO_PUBLIC_API_URL is not set.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${config.apiUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      /* non-JSON error bodies are handled below */
    }
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string; reason?: FailureReason } } | undefined)?.error;
      throw new ApiError(err?.code ?? 'http_error', err?.message ?? `Request failed (${res.status}).`, res.status, err?.reason);
    }
    return json as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if ((e as Error).name === 'AbortError') throw new ApiError('timeout', 'The server took too long to respond.');
    throw new ApiError('network', 'No connection. Check your data and try again.');
  } finally {
    clearTimeout(timer);
  }
}

export const liveApi: Api = {
  registerDevice: (req: RegisterDeviceRequest) => request('POST', '/v1/devices', req),
  getPass: (wallet: string) => request<Pass>('GET', `/v1/passes/${encodeURIComponent(wallet)}`),
  listTransactions: async (wallet: string) =>
    (await request<{ items: Tx[] }>('GET', `/v1/passes/${encodeURIComponent(wallet)}/transactions`)).items,
  getTransaction: (id: string, viewer: string) =>
    request<Tx>('GET', `/v1/transactions/${encodeURIComponent(id)}?viewer=${encodeURIComponent(viewer)}`),
  listRoutes: async () => (await request<{ items: Route[] }>('GET', '/v1/routes')).items,
  createCharge: (req: ChargeRequest) =>
    request<Charge>('POST', '/v1/charges', req, { 'Idempotency-Key': req.idempotencyKey }),
  getCharge: (id: string) => request<Charge>('GET', `/v1/charges/${encodeURIComponent(id)}`),
  getDriverToday: (wallet: string) =>
    request<DriverToday>('GET', `/v1/drivers/${encodeURIComponent(wallet)}/today`),
};
