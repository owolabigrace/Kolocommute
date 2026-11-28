/**
 * An in-memory settlement, so the backend service can be built and tested with no cluster, no custody key
 * and no money. It is deliberately NOT a yes-machine: it enforces custody balance and rejects bad amounts
 * and addresses, the same way the real one does.
 *
 * Two safeguards keep its output from ever being mistaken for a real settlement:
 *   1. every result carries `simulated: true`, which the service must copy onto the Tx/Charge it returns —
 *      KoloCommute-Mobile/src/lib/proof.ts keys the receipt's explorer link on exactly that field;
 *   2. its signatures contain characters that are not in the base58 alphabet, so even if a caller ignores
 *      `simulated`, an explorer link breaks visibly instead of looking plausible and 404ing.
 */
import {
  type Minor,
  type PayDriverRequest,
  type PayDriverResult,
  type PreparedTransfer,
  type Settlement,
  SettlementError,
  type SettlementStatus,
  assertBase58Address,
  parseAmount,
} from './types.js';

export interface FakeSettlementOptions {
  /** Starting custody balance in minor units. Default 1000 USDC. */
  custodyBalance?: Minor;
  /** How long a submitted transfer stays `pending` before it reports `confirmed`. Default 0 (immediate). */
  confirmAfterMs?: number;
  /** Reported as `custodyAddress`. Not a real account. */
  custodyAddress?: string;
}

type Entry = { status: SettlementStatus; confirmAt: number; amount: bigint };

export function createFakeSettlement(opts: FakeSettlementOptions = {}): Settlement {
  let balance = parseAmount(opts.custodyBalance ?? '1000000000');
  const confirmAfterMs = opts.confirmAfterMs ?? 0;
  const custodyAddress = opts.custodyAddress ?? 'FakeCustody11111111111111111111111111111111';

  const bySignature = new Map<string, Entry>();
  const byReference = new Map<string, string>();
  const prepared = new Map<string, bigint>();
  let seq = 0;

  /** Contains '-', which base58 does not, so this can never pass for a real Solana signature. */
  function fakeSignature(): string {
    seq += 1;
    return `sim-${seq}-${Math.random().toString(16).slice(2, 10)}`;
  }

  function settle(signature: string): SettlementStatus {
    const entry = bySignature.get(signature);
    if (!entry) return 'pending';
    if (entry.status === 'pending' && Date.now() >= entry.confirmAt) entry.status = 'confirmed';
    return entry.status;
  }

  async function prepareTransfer(req: PayDriverRequest): Promise<PreparedTransfer> {
    const amount = parseAmount(req.amount);
    assertBase58Address(req.driverWallet, 'driverWallet');

    // Retrying the same reference must not pay twice.
    const existing = byReference.get(req.reference);
    if (existing) {
      return { signature: existing, reference: req.reference, driverWallet: req.driverWallet, amount: req.amount, wire: existing };
    }
    if (amount > balance) {
      throw new SettlementError(
        'insufficient_custody',
        `Custody holds ${balance} minor units; ${amount} was requested.`,
      );
    }
    const signature = fakeSignature();
    prepared.set(signature, amount);
    return { signature, reference: req.reference, driverWallet: req.driverWallet, amount: req.amount, wire: signature };
  }

  async function submit(transfer: PreparedTransfer): Promise<PayDriverResult> {
    const already = bySignature.get(transfer.signature);
    if (already) return { signature: transfer.signature, status: settle(transfer.signature), simulated: true };

    const amount = prepared.get(transfer.signature);
    if (amount === undefined) {
      throw new SettlementError('send_failed', `Unknown prepared transfer ${transfer.signature}.`);
    }
    if (amount > balance) {
      throw new SettlementError('insufficient_custody', `Custody holds ${balance} minor units; ${amount} was requested.`);
    }
    prepared.delete(transfer.signature);
    balance -= amount;
    bySignature.set(transfer.signature, { status: 'pending', confirmAt: Date.now() + confirmAfterMs, amount });
    byReference.set(transfer.reference, transfer.signature);
    return { signature: transfer.signature, status: settle(transfer.signature), simulated: true };
  }

  return {
    custodyAddress,
    prepare: prepareTransfer,
    submit,
    async payDriver(req) {
      return submit(await prepareTransfer(req));
    },
    async statusOf(signature) {
      return settle(signature);
    },
    async custodyBalance(): Promise<Minor> {
      return balance.toString();
    },
  };
}
