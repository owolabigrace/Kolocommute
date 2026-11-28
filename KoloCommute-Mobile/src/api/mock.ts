/**
 * In-memory demo backend. It is NOT a stub that always says yes: it verifies the wallet's device-authorization
 * signature, the rider's payment-authorization signature and expiry, nonce replay, and balance, using the same code the real
 * backend must implement (lib/qr.ts, lib/auth.ts). Everything it produces is flagged `simulated: true`, so the
 * UI never presents demo data as an on-chain settlement.
 */
import nacl from 'tweetnacl';
import { fromBase58, fromBase64Url, utf8 } from '@/lib/encoding';
import { parseQr, verifyQr } from '@/lib/qr';
import { toMinor } from '@/lib/money';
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
  type TxStatus,
} from './types';

type Rec = {
  id: string;
  kind: 'topup' | 'fare';
  status: TxStatus;
  amount: bigint;
  createdAt: number;
  confirmAt?: number;
  passenger: string;
  driver?: string;
  routeId?: string;
  routeName?: string;
  signature?: string;
  sourceChain?: string;
  failureReason?: FailureReason;
};

const ROUTES: Route[] = [
  { id: 'ikorodu-ojota', name: 'Ikorodu to Ojota', fare: '500000' },
  { id: 'yaba-oshodi', name: 'Yaba to Oshodi', fare: '300000' },
  { id: 'campus-shuttle', name: 'Campus shuttle', fare: '150000' },
];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const FAKE_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function fakeSignature(): string {
  // 88 chars, base58-looking. Clearly flagged simulated everywhere it is shown.
  let s = '';
  const bytes = nacl.randomBytes(88);
  for (let i = 0; i < 88; i++) s += FAKE_ALPHABET.charAt(bytes[i]! % FAKE_ALPHABET.length);
  return s;
}

export class MockBackend implements Api {
  private devices = new Map<string, string>(); // wallet -> deviceKey
  private balances = new Map<string, bigint>();
  private recs: Rec[] = [];
  private seenNonces = new Set<string>();
  private idempotency = new Map<string, string>(); // key -> rec id
  private seq = 0;
  constructor(private latencyMs = 350) {}

  private nextId(prefix: string) {
    this.seq += 1;
    return `${prefix}_${Date.now().toString(36)}${this.seq}`;
  }

  private settle(rec: Rec) {
    if (rec.status === 'pending' && rec.confirmAt !== undefined && Date.now() >= rec.confirmAt) {
      rec.status = 'confirmed';
      rec.signature = fakeSignature();
    }
  }

  private view(rec: Rec, viewer: string): Tx {
    this.settle(rec);
    const isDriver = rec.driver === viewer;
    return {
      id: rec.id,
      kind: rec.kind,
      status: rec.status,
      direction: rec.kind === 'topup' ? 'in' : isDriver ? 'in' : 'out',
      amount: rec.amount.toString(),
      createdAt: new Date(rec.createdAt).toISOString(),
      routeId: rec.routeId,
      routeName: rec.routeName,
      counterparty: rec.kind === 'fare' ? (isDriver ? rec.passenger : rec.driver) : undefined,
      signature: rec.signature,
      simulated: true,
      sourceChain: rec.sourceChain,
      failureReason: rec.failureReason,
    };
  }

  async registerDevice(req: RegisterDeviceRequest) {
    await sleep(this.latencyMs);
    let ok = false;
    try {
      ok =
        req.message.includes(req.wallet) &&
        req.message.includes(req.deviceKey) &&
        nacl.sign.detached.verify(utf8(req.message), fromBase64Url(req.signature), fromBase58(req.wallet));
    } catch {
      ok = false;
    }
    if (!ok) throw new ApiError('bad_signature', 'The wallet signature could not be verified.', 401);
    this.devices.set(req.wallet, req.deviceKey);
    if (!this.balances.has(req.wallet)) this.balances.set(req.wallet, 0n);
    return { wallet: req.wallet, registeredAt: new Date().toISOString() };
  }

  async getPass(wallet: string): Promise<Pass> {
    await sleep(this.latencyMs / 2);
    return { wallet, balance: (this.balances.get(wallet) ?? 0n).toString(), updatedAt: new Date().toISOString() };
  }

  async listTransactions(wallet: string): Promise<Tx[]> {
    await sleep(this.latencyMs / 2);
    return this.recs
      .filter((r) => r.passenger === wallet || r.driver === wallet)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => this.view(r, wallet));
  }

  async getTransaction(id: string, viewer: string): Promise<Tx> {
    await sleep(this.latencyMs / 3);
    const rec = this.recs.find((r) => r.id === id);
    if (!rec) throw new ApiError('not_found', 'Receipt not found.', 404);
    return this.view(rec, viewer);
  }

  async listRoutes(): Promise<Route[]> {
    await sleep(this.latencyMs / 3);
    return ROUTES;
  }

  async createCharge(req: ChargeRequest): Promise<Charge> {
    await sleep(this.latencyMs);
    const existing = this.idempotency.get(req.idempotencyKey);
    if (existing) return this.getCharge(existing);

    const fail = (reason: FailureReason): never => {
      throw new ApiError('charge_rejected', reason, 422, reason);
    };
    const parsed = parseQr(req.authorization);
    if (!parsed.ok) return fail('qr_invalid');
    const { payload } = parsed;
    // The route and driver come from the signed authorization, never from loose request fields.
    const route = ROUTES.find((r) => r.id === payload.routeId);
    const registered = this.devices.get(payload.wallet);
    if (!registered) return fail('unknown_pass');
    const v = verifyQr(payload, { now: Date.now(), registeredDeviceKey: registered });
    if (!v.ok) return fail(v.reason === 'expired' ? 'qr_expired' : 'qr_invalid');
    if (!route) return fail('unknown_route');
    if (this.seenNonces.has(payload.nonce)) return fail('qr_replayed');
    this.seenNonces.add(payload.nonce);

    const fare = toMinor(route.fare);
    const balance = this.balances.get(payload.wallet) ?? 0n;
    if (balance < fare) return fail('insufficient_balance');
    this.balances.set(payload.wallet, balance - fare);

    const rec: Rec = {
      id: this.nextId('chg'),
      kind: 'fare',
      status: 'pending',
      amount: fare,
      createdAt: Date.now(),
      confirmAt: Date.now() + 1600, // pretend settlement latency
      passenger: payload.wallet,
      driver: payload.driver,
      routeId: route.id,
      routeName: route.name,
    };
    this.recs.push(rec);
    this.idempotency.set(req.idempotencyKey, rec.id);
    return this.toCharge(rec);
  }

  private toCharge(rec: Rec): Charge {
    this.settle(rec);
    return {
      id: rec.id,
      status: rec.status,
      amount: rec.amount.toString(),
      routeId: rec.routeId ?? '',
      routeName: rec.routeName ?? '',
      passengerWallet: rec.passenger,
      driverWallet: rec.driver ?? '',
      createdAt: new Date(rec.createdAt).toISOString(),
      signature: rec.signature,
      simulated: true,
      failureReason: rec.failureReason,
    };
  }

  async getCharge(id: string): Promise<Charge> {
    await sleep(this.latencyMs / 3);
    const rec = this.recs.find((r) => r.id === id);
    if (!rec) throw new ApiError('not_found', 'Charge not found.', 404);
    return this.toCharge(rec);
  }

  async getDriverToday(wallet: string): Promise<DriverToday> {
    await sleep(this.latencyMs / 2);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const mine = this.recs
      .filter((r) => r.driver === wallet && r.createdAt >= start.getTime())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => this.view(r, wallet));
    const confirmed = mine.filter((t) => t.status === 'confirmed');
    const total = confirmed.reduce((sum, t) => sum + toMinor(t.amount), 0n);
    return { total: total.toString(), count: confirmed.length, items: mine };
  }

  /** Demo-only: simulates a LI.FI top-up landing on the rider's pass. */
  demoTopUp(wallet: string, amountMinor: bigint, sourceChain = 'Base') {
    this.balances.set(wallet, (this.balances.get(wallet) ?? 0n) + amountMinor);
    this.recs.push({
      id: this.nextId('top'),
      kind: 'topup',
      status: 'confirmed',
      amount: amountMinor,
      createdAt: Date.now(),
      passenger: wallet,
      sourceChain,
      signature: fakeSignature(),
    });
  }
}

export const mockBackend = new MockBackend();
