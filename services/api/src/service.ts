/**
 * The charge flow and everything around it.
 *
 * Verification is NOT reimplemented here. `verifyDeviceAuth` and `verifyQr` are imported from the mobile
 * app's lib, which is the same code the app and the mock backend run, so there is exactly one definition
 * of what a valid authorization is. docs/API_CONTRACT.md says not to hand-roll these; this obeys it.
 */
import { randomUUID } from 'node:crypto';
import { verifyDeviceAuth } from '../../../KoloCommute-Mobile/src/lib/auth.js';
import { parseQr, verifyQr } from '../../../KoloCommute-Mobile/src/lib/qr.js';
import type {
  Charge,
  DriverToday,
  FailureReason,
  Pass,
  RegisterDeviceRequest,
  Route,
  Tx,
} from '../../../KoloCommute-Mobile/src/api/types.js';
import type { Settlement } from '../../../packages/settlement/src/index.js';
import { inTransaction, type DB } from './db.js';

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public reason?: FailureReason,
  ) {
    super(message);
  }
}

/** Routes are static for the MVP. The fare lives here and is never accepted from a client. */
export const ROUTES: Route[] = [
  { id: 'ikorodu-ojota', name: 'Ikorodu to Ojota', fare: '500000' },
  { id: 'yaba-oshodi', name: 'Yaba to Oshodi', fare: '300000' },
  { id: 'campus-shuttle', name: 'Campus shuttle', fare: '150000' },
];

const now = () => new Date().toISOString();

export class Service {
  constructor(
    private db: DB,
    private settlement: Settlement,
  ) {}

  // ---------------------------------------------------------------- devices

  registerDevice(req: RegisterDeviceRequest): { wallet: string; registeredAt: string } {
    const v = verifyDeviceAuth(req, { now: Date.now() });
    if (!v.ok) {
      throw new HttpError(
        401,
        v.reason === 'stale' ? 'stale_request' : 'bad_signature',
        v.reason === 'stale'
          ? 'This link request has expired. Open the app again to retry.'
          : 'The wallet signature could not be verified.',
      );
    }
    const at = now();
    inTransaction(this.db, () => {
      this.db
        .prepare('INSERT INTO devices(wallet, device_key, registered_at) VALUES (?,?,?) ON CONFLICT(wallet) DO UPDATE SET device_key = excluded.device_key, registered_at = excluded.registered_at')
        .run(req.wallet, req.deviceKey, at);
      this.db.prepare('INSERT INTO passes(wallet, balance, updated_at) VALUES (?,0,?) ON CONFLICT(wallet) DO NOTHING').run(req.wallet, at);
    });
    return { wallet: req.wallet, registeredAt: at };
  }

  // ----------------------------------------------------------------- passes

  getPass(wallet: string): Pass {
    const row = this.db.prepare('SELECT balance, updated_at FROM passes WHERE wallet = ?').get(wallet) as
      | { balance: number | bigint; updated_at: string }
      | undefined;
    return { wallet, balance: String(row?.balance ?? 0), updatedAt: row?.updated_at ?? now() };
  }

  listRoutes(): Route[] {
    return ROUTES;
  }

  // ----------------------------------------------------------------- charges

  async createCharge(req: { authorization: string; idempotencyKey: string }): Promise<Charge> {
    // Step 5 of the contract: a retry returns the same charge and never debits twice. Checked first so a
    // replayed request never even reaches the nonce guard, which would reject it as a replay instead.
    const prior = this.db.prepare('SELECT id FROM charges WHERE idem_key = ?').get(req.idempotencyKey) as { id: string } | undefined;
    if (prior) return this.getCharge(prior.id);

    const fail = (reason: FailureReason): never => {
      throw new HttpError(422, 'charge_rejected', reason, reason);
    };

    const parsed = parseQr(req.authorization);
    if (!parsed.ok) return fail('qr_invalid');
    const { payload } = parsed;

    // The driver and the route come from the signed authorization; the fare comes from the route. Nothing
    // that decides who gets paid, or how much, is read from an unsigned part of the request.
    const device = this.db.prepare('SELECT device_key FROM devices WHERE wallet = ?').get(payload.wallet) as { device_key: string } | undefined;
    if (!device) return fail('unknown_pass');

    const v = verifyQr(payload, { now: Date.now(), registeredDeviceKey: device.device_key });
    if (!v.ok) return fail(v.reason === 'expired' ? 'qr_expired' : 'qr_invalid');

    const route = ROUTES.find((r) => r.id === payload.routeId);
    if (!route) return fail('unknown_route');

    const fare = BigInt(route.fare);
    const id = `chg_${randomUUID()}`;
    const createdAt = now();

    // Steps 3 and 4, in one transaction. The nonce insert and the debit succeed or fail together, so a
    // rejected charge leaves the rider's authorization usable -- topping up and retrying is not a replay.
    try {
      inTransaction(this.db, () => {
        this.db.prepare('INSERT INTO nonces(nonce, charge_id, seen_at) VALUES (?,?,?)').run(payload.nonce, id, createdAt);
        // Conditional debit: the balance check and the write are one statement, so two concurrent charges
        // cannot both read a sufficient balance and both succeed.
        const res = this.db.prepare('UPDATE passes SET balance = balance - ?, updated_at = ? WHERE wallet = ? AND balance >= ?').run(fare, createdAt, payload.wallet, fare);
        if (res.changes !== 1) throw new HttpError(422, 'charge_rejected', 'insufficient_balance', 'insufficient_balance');
        this.db
          .prepare('INSERT INTO charges(id, idem_key, status, amount, route_id, passenger, driver, created_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(id, req.idempotencyKey, 'pending', fare, route.id, payload.wallet, payload.driver, createdAt);
      });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      // The only other way this transaction fails is the nonce PRIMARY KEY, i.e. a genuine replay.
      if (String(err).includes('UNIQUE') || String(err).includes('PRIMARY KEY')) return fail('qr_replayed');
      throw err;
    }

    await this.settle(id, payload.driver, route.fare);
    return this.getCharge(id);
  }

  /**
   * Two-phase, per packages/settlement/README.md. The signature is recorded *before* the transfer is
   * broadcast, so a crash in between leaves a charge that can be reconciled rather than a paid driver and
   * no record of it. A thrown send is not a failed send: `submit` asks the chain before saying so, and
   * anything short of a definite failure stays pending rather than triggering a refund.
   */
  private async settle(chargeId: string, driver: string, amount: string): Promise<void> {
    try {
      const prepared = await this.settlement.prepare({ driverWallet: driver, amount, reference: chargeId });
      this.db.prepare('UPDATE charges SET signature = ? WHERE id = ?').run(prepared.signature, chargeId);

      const result = await this.settlement.submit(prepared);
      this.db
        .prepare('UPDATE charges SET status = ?, signature = ?, simulated = ? WHERE id = ?')
        .run(result.status, result.signature, result.simulated ? 1 : 0, chargeId);

      if (result.status === 'failed') this.refund(chargeId, 'settlement_failed');
    } catch (err) {
      // prepare() never broadcasts, so a throw here means nothing was sent and the rider must get their
      // money back. A throw from submit() is handled inside the settlement module, which reports `pending`
      // when it cannot tell -- so reaching this branch really does mean nothing left the custody account.
      this.db.prepare("UPDATE charges SET status = 'failed', failure_reason = 'settlement_failed' WHERE id = ?").run(chargeId);
      this.refund(chargeId, 'settlement_failed');
      if (process.env.NODE_ENV !== 'test') console.error(`settlement failed for ${chargeId}:`, err);
    }
  }

  private refund(chargeId: string, reason: FailureReason): void {
    inTransaction(this.db, () => {
      const c = this.db.prepare('SELECT passenger, amount, status FROM charges WHERE id = ?').get(chargeId) as
        | { passenger: string; amount: number | bigint; status: string }
        | undefined;
      if (!c) return;
      this.db.prepare('UPDATE passes SET balance = balance + ?, updated_at = ? WHERE wallet = ?').run(c.amount, now(), c.passenger);
      this.db.prepare("UPDATE charges SET status = 'failed', failure_reason = ? WHERE id = ?").run(reason, chargeId);
    });
  }

  getCharge(id: string): Charge {
    const c = this.db.prepare('SELECT * FROM charges WHERE id = ?').get(id) as ChargeRow | undefined;
    if (!c) throw new HttpError(404, 'not_found', 'Charge not found.');
    const route = ROUTES.find((r) => r.id === c.route_id);
    return {
      id: c.id,
      status: c.status,
      amount: String(c.amount),
      routeId: c.route_id,
      routeName: route?.name ?? c.route_id,
      passengerWallet: c.passenger,
      driverWallet: c.driver,
      createdAt: c.created_at,
      ...(c.signature ? { signature: c.signature } : {}),
      ...(c.simulated ? { simulated: true } : {}),
      ...(c.failure_reason ? { failureReason: c.failure_reason as FailureReason } : {}),
    };
  }

  // -------------------------------------------------------------- history

  listTransactions(wallet: string): Tx[] {
    const charges = this.db.prepare('SELECT * FROM charges WHERE passenger = ? OR driver = ? ORDER BY created_at DESC').all(wallet, wallet) as ChargeRow[];
    const topups = this.db.prepare('SELECT * FROM topups WHERE wallet = ? ORDER BY created_at DESC').all(wallet) as TopupRow[];
    return [...charges.map((c) => this.chargeToTx(c, wallet)), ...topups.map(topupToTx)].sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : -1,
    );
  }

  getTransaction(id: string, viewer: string): Tx {
    const c = this.db.prepare('SELECT * FROM charges WHERE id = ?').get(id) as ChargeRow | undefined;
    if (c) return this.chargeToTx(c, viewer);
    const t = this.db.prepare('SELECT * FROM topups WHERE id = ?').get(id) as TopupRow | undefined;
    if (t) return topupToTx(t);
    throw new HttpError(404, 'not_found', 'Receipt not found.');
  }

  getDriverToday(wallet: string): DriverToday {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const rows = this.db
      .prepare('SELECT * FROM charges WHERE driver = ? AND created_at >= ? ORDER BY created_at DESC')
      .all(wallet, start.toISOString()) as ChargeRow[];
    const items = rows.map((c) => this.chargeToTx(c, wallet));
    const confirmed = items.filter((t) => t.status === 'confirmed');
    const total = confirmed.reduce((sum, t) => sum + BigInt(t.amount), 0n);
    return { total: total.toString(), count: confirmed.length, items };
  }

  /** Demo/ops only: credit a pass, standing in for a LI.FI top-up landing. */
  credit(wallet: string, amount: bigint, sourceChain = 'Base'): void {
    const at = now();
    inTransaction(this.db, () => {
      this.db.prepare('INSERT INTO passes(wallet, balance, updated_at) VALUES (?,?,?) ON CONFLICT(wallet) DO UPDATE SET balance = balance + excluded.balance, updated_at = excluded.updated_at').run(wallet, amount, at);
      this.db.prepare('INSERT INTO topups(id, wallet, amount, created_at, source_chain) VALUES (?,?,?,?,?)').run(`top_${randomUUID()}`, wallet, amount, at, sourceChain);
    });
  }

  private chargeToTx(c: ChargeRow, viewer: string): Tx {
    const isDriver = c.driver === viewer;
    const route = ROUTES.find((r) => r.id === c.route_id);
    return {
      id: c.id,
      kind: 'fare',
      status: c.status,
      direction: isDriver ? 'in' : 'out',
      amount: String(c.amount),
      createdAt: c.created_at,
      routeId: c.route_id,
      routeName: route?.name ?? c.route_id,
      counterparty: isDriver ? c.passenger : c.driver,
      ...(c.signature ? { signature: c.signature } : {}),
      ...(c.simulated ? { simulated: true } : {}),
      ...(c.failure_reason ? { failureReason: c.failure_reason as FailureReason } : {}),
    };
  }
}

function topupToTx(t: TopupRow): Tx {
  return {
    id: t.id,
    kind: 'topup',
    status: 'confirmed',
    direction: 'in',
    amount: String(t.amount),
    createdAt: t.created_at,
    ...(t.source_chain ? { sourceChain: t.source_chain } : {}),
    ...(t.source_tx_url ? { sourceTxUrl: t.source_tx_url } : {}),
    ...(t.signature ? { signature: t.signature } : {}),
  };
}

type ChargeRow = {
  id: string;
  idem_key: string;
  status: 'pending' | 'confirmed' | 'failed';
  amount: number | bigint;
  route_id: string;
  passenger: string;
  driver: string;
  created_at: string;
  signature: string | null;
  simulated: number;
  failure_reason: string | null;
};

type TopupRow = {
  id: string;
  wallet: string;
  amount: number | bigint;
  created_at: string;
  source_chain: string | null;
  source_tx_url: string | null;
  signature: string | null;
};
