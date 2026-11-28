/**
 * HTTP surface for docs/API_CONTRACT.md, on node:http so there is no framework to keep current.
 * Every route is explicit; anything unmatched is a 404 rather than a surprise.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { HttpError, type Service } from './service.js';
import { makeAuthGate, makeRateLimiter } from './guard.js';
import { checkOperatorKey, fundPage, landingPage, sendIcon } from './web.js';

const MAX_BODY = 16 * 1024; // an authorization is ~270 bytes; anything near this is abuse

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'too_large', 'Request body is too large.');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'bad_json', 'Request body is not valid JSON.');
  }
}

function html(res: ServerResponse, body: string) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function send(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function createApp(svc: Service, opts: { allowDevEndpoints?: boolean; apiKey?: string; topupKey?: string } = {}) {
  const requireKey = makeAuthGate(opts.apiKey);
  const rateLimit = makeRateLimiter();
  return createServer((req, res) => {
    void handle(req, res).catch((err) => {
      if (err instanceof HttpError) {
        send(res, err.status, { error: { code: err.code, message: err.message, ...(err.reason ? { reason: err.reason } : {}) } });
        return;
      }
      // Never leak an internal message to a client; the log is where the detail belongs.
      console.error('unhandled:', err);
      send(res, 500, { error: { code: 'internal', message: 'Something went wrong.' } });
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const seg = path.split('/').filter(Boolean);
    const m = req.method ?? 'GET';

    // /health stays open and unmetered so the platform's checks never trip the limiter or the key.
    if (m === 'GET' && path === '/health') return send(res, 200, { ok: true });

    rateLimit(req);

    // Public web surface: these answer EXPO_PUBLIC_DAPP_URI and EXPO_PUBLIC_FUNDING_URL, so they are
    // reached by a wallet and a browser, neither of which carries the app's bearer key. Rate limited
    // above, but deliberately outside the key gate.
    if (m === 'GET' && (path === '/' || path === '/index.html')) return html(res, landingPage());
    if (m === 'GET' && (path === '/favicon.ico' || path === '/favicon.png')) return sendIcon(res);
    if (m === 'GET' && path === '/fund') return html(res, fundPage(url.searchParams.get('to') ?? ''));
    if (m === 'POST' && path === '/fund/credit') {
      const b = (await readJson(req)) as Record<string, unknown>;
      // Guarded by the operator key alone. The bearer key is not accepted: it is inside the APK, so it
      // would let anyone who installed the app mint themselves balance from this page.
      if (!checkOperatorKey(str(b.key), opts.topupKey)) {
        throw new HttpError(403, 'forbidden', 'That operator key is not right.');
      }
      const amount = BigInt(str(b.amount) || '0');
      if (amount <= 0n || amount > 1_000_000_000n) throw new HttpError(400, 'bad_amount', 'Amount out of range.');
      const wallet = str(b.wallet);
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) throw new HttpError(400, 'bad_wallet', 'That is not a wallet address.');
      svc.credit(wallet, amount, 'Demo');
      return send(res, 200, svc.getPass(wallet));
    }

    requireKey(req);

    // POST /v1/devices
    if (m === 'POST' && path === '/v1/devices') {
      const b = (await readJson(req)) as Record<string, unknown>;
      return send(res, 200, svc.registerDevice({
        wallet: str(b.wallet),
        deviceKey: str(b.deviceKey),
        issuedAt: str(b.issuedAt),
        message: str(b.message),
        signature: str(b.signature),
      }));
    }

    // GET /v1/routes
    if (m === 'GET' && path === '/v1/routes') return send(res, 200, { items: svc.listRoutes() });

    // GET /v1/passes/:wallet  and  /v1/passes/:wallet/transactions
    if (m === 'GET' && seg[0] === 'v1' && seg[1] === 'passes' && seg[2]) {
      if (seg.length === 3) return send(res, 200, svc.getPass(seg[2]));
      if (seg.length === 4 && seg[3] === 'transactions') return send(res, 200, { items: svc.listTransactions(seg[2]) });
    }

    // GET /v1/transactions/:id?viewer=
    if (m === 'GET' && seg[0] === 'v1' && seg[1] === 'transactions' && seg[2] && seg.length === 3) {
      return send(res, 200, svc.getTransaction(seg[2], url.searchParams.get('viewer') ?? ''));
    }

    // POST /v1/charges
    if (m === 'POST' && path === '/v1/charges') {
      const b = (await readJson(req)) as Record<string, unknown>;
      // The header is the contract's idempotency channel; the body repeats it so either works.
      const key = str(req.headers['idempotency-key']) || str(b.idempotencyKey);
      if (!key) throw new HttpError(400, 'missing_idempotency_key', 'An Idempotency-Key is required.');
      return send(res, 200, await svc.createCharge({ authorization: str(b.authorization), idempotencyKey: key }));
    }

    // GET /v1/charges/:id
    if (m === 'GET' && seg[0] === 'v1' && seg[1] === 'charges' && seg[2] && seg.length === 3) {
      return send(res, 200, svc.getCharge(seg[2]));
    }

    // GET /v1/drivers/:wallet/today
    if (m === 'GET' && seg[0] === 'v1' && seg[1] === 'drivers' && seg[2] && seg[3] === 'today') {
      return send(res, 200, svc.getDriverToday(seg[2]));
    }

    // Stands in for a LI.FI top-up landing, until that exists.
    //
    // This endpoint mints balance from nothing, so it is gated twice. The bearer key above is not enough
    // on its own: that key ships inside the APK, so anyone who unzips the app would be able to credit
    // themselves without limit. KOLO_TOPUP_KEY is a second secret that stays on the server and in the
    // operator's hands, never in a build. Locally, KOLO_DEV_ENDPOINTS=1 enables it with no second key.
    if (m === 'POST' && path === '/v1/dev/topup' && (opts.allowDevEndpoints || opts.topupKey)) {
      if (opts.topupKey) {
        const given = str(req.headers['x-topup-key']);
        const a = Buffer.from(given, 'utf8');
        const b2 = Buffer.from(opts.topupKey, 'utf8');
        if (a.length !== b2.length || !timingSafeEqual(a, b2)) {
          throw new HttpError(404, 'not_found', 'No such endpoint.'); // 404, not 403: do not advertise it
        }
      }
      const b = (await readJson(req)) as Record<string, unknown>;
      const amount = BigInt(str(b.amount) || '0');
      if (amount <= 0n) throw new HttpError(400, 'bad_amount', 'amount must be a positive minor-unit string.');
      svc.credit(str(b.wallet), amount, str(b.sourceChain) || 'Base');
      return send(res, 200, svc.getPass(str(b.wallet)));
    }

    send(res, 404, { error: { code: 'not_found', message: 'No such endpoint.' } });
  }
}
