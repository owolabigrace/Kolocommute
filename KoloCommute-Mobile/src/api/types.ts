/**
 * The contract between the app and the backend. The same shapes are documented in docs/API_CONTRACT.md.
 * Amounts are USDC minor units (6 decimals) as decimal strings: "250000" = 0.25 USDC.
 */
export type Minor = string;
export type TxKind = 'topup' | 'fare';
export type TxStatus = 'pending' | 'confirmed' | 'failed';

export type FailureReason =
  | 'insufficient_balance'
  | 'qr_expired'
  | 'qr_invalid'
  | 'qr_replayed'
  | 'unknown_pass'
  | 'unknown_route'
  | 'settlement_failed';

export interface Tx {
  id: string;
  kind: TxKind;
  status: TxStatus;
  /** From the viewer's side: top-ups are "in"; fares are "out" for riders and "in" for drivers. */
  direction: 'in' | 'out';
  amount: Minor;
  createdAt: string; // ISO 8601
  routeId?: string;
  routeName?: string;
  /** The other party's wallet (driver for a rider, rider for a driver). */
  counterparty?: string;
  /** Solana transaction signature. Present only when a real on-chain settlement exists. */
  signature?: string;
  /** True when this record is demo data and has no on-chain counterpart. */
  simulated?: boolean;
  /** Top-ups: where the money came from, e.g. "Base". */
  sourceChain?: string;
  /** Top-ups: link to the LI.FI / source-chain transaction, if known. */
  sourceTxUrl?: string;
  failureReason?: FailureReason;
}

export interface Pass {
  wallet: string;
  balance: Minor;
  updatedAt: string;
}

export interface Route {
  id: string;
  name: string;
  fare: Minor;
}

export interface RegisterDeviceRequest {
  wallet: string;
  /** base64url ed25519 public key of this phone */
  deviceKey: string;
  issuedAt: string;
  /** Exact message the wallet signed (see lib/auth.ts) */
  message: string;
  /** base64url 64-byte ed25519 signature of `message` by `wallet` */
  signature: string;
}

export interface ChargeRequest {
  /** The rider's signed payment authorization (kolo2.…). It names the driver and route; the fare is derived server-side. */
  authorization: string;
  /** Use the authorization's nonce, so a retry can never double-charge. */
  idempotencyKey: string;
}

export interface Charge {
  id: string;
  status: TxStatus;
  amount: Minor;
  routeId: string;
  routeName: string;
  passengerWallet: string;
  driverWallet: string;
  createdAt: string;
  signature?: string;
  simulated?: boolean;
  failureReason?: FailureReason;
}

export interface DriverToday {
  total: Minor;
  count: number;
  items: Tx[];
}

export interface Api {
  registerDevice(req: RegisterDeviceRequest): Promise<{ wallet: string; registeredAt: string }>;
  getPass(wallet: string): Promise<Pass>;
  listTransactions(wallet: string): Promise<Tx[]>;
  getTransaction(id: string, viewerWallet: string): Promise<Tx>;
  listRoutes(): Promise<Route[]>;
  createCharge(req: ChargeRequest): Promise<Charge>;
  getCharge(id: string): Promise<Charge>;
  getDriverToday(wallet: string): Promise<DriverToday>;
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status?: number,
    public reason?: FailureReason,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function failureMessage(reason: FailureReason | undefined): string {
  switch (reason) {
    case 'insufficient_balance':
      return 'Not enough balance on this pass.';
    case 'qr_expired':
      return 'This payment took too long to confirm. Scan the sticker again.';
    case 'qr_replayed':
      return 'This payment was already sent. Check your receipts before paying again.';
    case 'qr_invalid':
      return 'This payment could not be verified. Scan the sticker again.';
    case 'unknown_pass':
      return 'No pass found. Link this phone to your pass first.';
    case 'unknown_route':
      return 'This route is not available. Ask the driver for a new sticker.';
    case 'settlement_failed':
      return 'The payment could not be settled. The rider was not charged.';
    default:
      return 'The payment did not go through.';
  }
}
