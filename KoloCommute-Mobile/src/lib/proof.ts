/**
 * What proof of payment a receipt is allowed to claim.
 *
 * This is the product's core honesty rule, so it lives in one tested place rather than as branch ordering
 * inside a screen. The mock backend mints base58-shaped `signature` values that look exactly like real
 * Solana signatures (see `fakeSignature` in src/api/mock.ts), so `simulated` MUST win over `signature`.
 * If those two tests are ever swapped, demo data starts offering working-looking Explorer links, which is
 * the one thing the app must never do.
 *
 * Structurally typed on purpose: it serves both `Tx` and `Charge`, and keeps src/lib free of any dependency
 * on src/api.
 */
export type Proof =
  /** Demo data. There is no on-chain record, so offer nothing to verify. */
  | { kind: 'simulated' }
  /** A real settlement. `signature` is safe to put in an explorer link. */
  | { kind: 'signature'; signature: string }
  /** Real, but not settled yet. Proof shows up once it confirms. */
  | { kind: 'pending' };

export function proofOf(record: { simulated?: boolean; signature?: string }): Proof {
  // Order matters. See the note above before changing it.
  if (record.simulated) return { kind: 'simulated' };
  if (record.signature) return { kind: 'signature', signature: record.signature };
  return { kind: 'pending' };
}

/** True only when `signature` came from a real settlement and may be linked to an explorer. */
export function hasVerifiableProof(record: { simulated?: boolean; signature?: string }): boolean {
  return proofOf(record).kind === 'signature';
}
