/**
 * The settlement port: everything the backend needs in order to move a fare on Solana, and nothing else.
 *
 * Scope boundary (see TEAMS.md). This package owns the chain: the custody account, the SPL transfer to the
 * driver, and confirmation. It does NOT touch the database. The backend service owns `passes`, `nonces` and
 * `charges`, so there is exactly one writer for the ledger. The atomicity rules the service must follow are
 * specified in KoloCommute-Mobile/docs/API_CONTRACT.md and restated in this package's README.
 */

/** USDC minor units (6 decimals) as a decimal string, exactly as the API contract carries them. */
export type Minor = string;

export type SettlementStatus = 'pending' | 'confirmed' | 'failed';

export type SettlementErrorCode =
  | 'not_configured'
  | 'invalid_address'
  | 'invalid_amount'
  | 'insufficient_custody'
  | 'no_custody_account'
  | 'send_failed';

export class SettlementError extends Error {
  constructor(
    public readonly code: SettlementErrorCode,
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'SettlementError';
  }
}

export interface PayDriverRequest {
  /** Driver's base58 wallet address. Funds land in their associated token account for the configured mint. */
  driverWallet: string;
  amount: Minor;
  /**
   * The charge id or QR nonce. Carried for traceability and to collapse retries. Durable idempotency is the
   * caller's job (`charges.idem_key UNIQUE`); this is a convenience, not a guarantee across restarts.
   */
  reference: string;
}

export interface PayDriverResult {
  signature: string;
  status: SettlementStatus;
  /**
   * True when this came from a fake settlement and has no on-chain counterpart. The service must copy this
   * straight onto the Tx/Charge it returns, because KoloCommute-Mobile/src/lib/proof.ts keys the receipt's
   * "can this be verified on an explorer" decision on exactly this field.
   */
  simulated?: boolean;
}

/**
 * A transfer that has been built and signed but NOT broadcast. Its `signature` is already final, which is
 * what makes crash-safe settlement possible: persist the signature first, then submit.
 *
 * Only valid while its blockhash lives (roughly 60-90 s). After that, `submit` fails and you prepare again.
 */
export interface PreparedTransfer {
  readonly signature: string;
  readonly reference: string;
  readonly driverWallet: string;
  readonly amount: Minor;
  /** Opaque wire form. Hand it back to `submit` unchanged. */
  readonly wire: unknown;
}

export interface Settlement {
  /** The custody wallet funds are paid from. */
  readonly custodyAddress: string;

  /**
   * Phase 1: build and sign without touching the network, so the caller can record the signature before
   * anything can land. Use this when a crash between "paid" and "recorded" is unacceptable.
   */
  prepare(req: PayDriverRequest): Promise<PreparedTransfer>;

  /** Phase 2: broadcast a prepared transfer and wait for confirmation. */
  submit(prepared: PreparedTransfer): Promise<PayDriverResult>;

  /** prepare + submit. Convenient, but leaves a window where a landed transfer has no recorded signature. */
  payDriver(req: PayDriverRequest): Promise<PayDriverResult>;

  /** Reconciliation: what became of a signature we already hold. */
  statusOf(signature: string): Promise<SettlementStatus>;

  /** Spendable USDC in the custody token account. */
  custodyBalance(): Promise<Minor>;
}

/** Parses a minor-unit string, rejecting anything that is not a positive whole number of units. */
export function parseAmount(amount: Minor): bigint {
  if (!/^\d+$/.test(amount.trim())) {
    throw new SettlementError('invalid_amount', `Amount must be whole minor units as a decimal string, got "${amount}".`);
  }
  const value = BigInt(amount.trim());
  if (value <= 0n) throw new SettlementError('invalid_amount', 'Amount must be greater than zero.');
  return value;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function assertBase58Address(value: string, label: string): string {
  if (!BASE58.test(value)) throw new SettlementError('invalid_address', `${label} is not a base58 Solana address.`);
  return value;
}
