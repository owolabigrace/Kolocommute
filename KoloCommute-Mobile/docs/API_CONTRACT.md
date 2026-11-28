# API contract (app <-> backend)

This is what `src/api/live.ts` calls. The TypeScript source of truth is `src/api/types.ts`. Base URL: `EXPO_PUBLIC_API_URL`. All bodies are JSON. Amounts are **USDC minor units (6 decimals) as strings**: `"250000"` = 0.25 USDC.

Errors: non-2xx with
```json
{ "error": { "code": "charge_rejected", "message": "Human readable", "reason": "insufficient_balance" } }
```
`reason` (optional) is one of: `insufficient_balance`, `qr_expired`, `qr_invalid`, `qr_replayed`, `unknown_pass`, `unknown_route`, `settlement_failed`. The driver app turns these into plain-language messages.

## Endpoints

### `POST /v1/devices` (link a phone to a pass)
```json
{ "wallet": "<base58 pubkey>", "deviceKey": "<base64url ed25519 pubkey>",
  "issuedAt": "2026-11-27T10:00:00.000Z", "message": "<exact signed text>", "signature": "<base64url 64-byte sig>" }
```
Server must call `verifyDeviceAuth(req, { now: Date.now() })` from `src/lib/auth.ts`. Do not hand-roll this check. It applies, in order:

1. The message is the exact canonical five-line form. A substring test is **not** enough — a wallet can be induced to sign text that carries extra lines, so the parsed fields are re-serialized and must reproduce the input byte for byte.
2. The signed `wallet`, `deviceKey` and `issuedAt` match the request fields you are about to store (`wallet_mismatch` / `device_mismatch`).
3. Both keys decode to 32 bytes.
4. `issuedAt` is within +/- `DEVICE_AUTH_MAX_AGE_MS` (10 min) of the server clock. Without this window a captured registration payload is replayable forever.
5. The wallet really signed it.

On `ok`, store `wallet -> deviceKey` (one active key per wallet, or a set). Response `200 { "wallet": "...", "registeredAt": "<ISO>" }`. On failure respond `401`, with code `stale_request` for `reason: 'stale'` and `bad_signature` otherwise. Reference: `verifyDeviceAuth()` in `src/lib/auth.ts`, `registerDevice()` in `src/api/mock.ts`, tests in `tests/verify.test.ts`.

### `GET /v1/passes/:wallet`
`200 { "wallet": "...", "balance": "4750000", "updatedAt": "<ISO>" }`. Unknown wallet may return balance `"0"`.

### `GET /v1/passes/:wallet/transactions`
`200 { "items": [Tx] }`, newest first, covering top-ups and fares for that wallet. `Tx`:
```json
{ "id": "…", "kind": "topup|fare", "status": "pending|confirmed|failed",
  "direction": "in|out", "amount": "500000", "createdAt": "<ISO>",
  "routeId": "…", "routeName": "Yaba to Oshodi", "counterparty": "<wallet>",
  "signature": "<solana tx signature, only when a real on-chain settlement exists>",
  "sourceChain": "Base", "sourceTxUrl": "https://… (LI.FI / source tx)",
  "failureReason": "…" }
```
`direction` is from the requester's side: top-ups are `in`; a fare is `out` for the rider and `in` for the driver. **Never set `simulated: true` for real settlements; only demo data carries it.**

### `GET /v1/transactions/:id?viewer=<wallet>`
`200 Tx` (same shape, direction computed for `viewer`). `404` if unknown.

### `GET /v1/routes`
`200 { "items": [{ "id": "yaba-oshodi", "name": "Yaba to Oshodi", "fare": "300000" }] }`

### `POST /v1/charges` (driver scans a rider)
Headers: `Idempotency-Key: <same as body.idempotencyKey>`
```json
{ "qr": "kolo1.<wallet>.<deviceKey>.<nonce>.<expiresAtMs>.<sig>", "routeId": "yaba-oshodi",
  "driverWallet": "<base58>", "idempotencyKey": "<qr nonce>" }
```
Server must, in order:
1. Look up the route; fare comes **from the route**, never from the client.
2. Parse the QR (`parseQr` in `src/lib/qr.ts`), find the device key registered for `qr.wallet`, then run `verifyQr(payload, { now, registeredDeviceKey })`. It checks the signature over `kolo1|wallet|deviceKey|nonce|expiresAt`, the device match, and two time bounds — `expiresAt` is minted by the rider's phone but checked against *your* clock, so one bound is not enough:
   - `skewMs` (default `QR_SKEW_MS`, 30 s) forgives a phone running slightly behind, whose tickets would otherwise be born expired.
   - `maxTtlMs` (default `QR_MAX_TTL_MS`, 300 s) caps how far ahead `expiresAt` may sit, so a phone running fast — or a tampered client — cannot mint a ticket that stays valid for hours. The short window *is* the security property: enforce it, never trust the client to.

   Reasons are `wrong_device`, `ttl_too_long`, `expired` and `bad_signature`; map everything but `expired` to `qr_invalid`. A rider whose clock is wrong by more than `skewMs` cannot prove freshness and will keep failing, so it is worth surfacing that case as "check your phone's date and time" rather than a generic error.
3. Reject a previously seen nonce (`qr_replayed`). Record the nonce **atomically with the debit, and never before it**: `INSERT INTO nonces(nonce)` under a `UNIQUE` constraint, inside the same transaction as the balance update. Consuming the nonce any earlier means an insufficient-balance rejection burns the rider's still-valid QR, so topping up and re-showing the same code wrongly reads as a replay. Covered by `tests/verify.test.ts`.
4. Check balance, debit, start settlement to the driver, return the charge.
5. Be idempotent on `Idempotency-Key`: a retry returns the same charge and never double-debits.

Response `200`:
```json
{ "id": "chg_…", "status": "pending|confirmed|failed", "amount": "300000",
  "routeId": "…", "routeName": "…", "passengerWallet": "…", "driverWallet": "…",
  "createdAt": "<ISO>", "signature": "<when confirmed>", "failureReason": "…" }
```
Rejections: `422` with `error.reason`. A rejected charge must not debit.

### `GET /v1/charges/:id`
Same `Charge` shape. The driver app polls every 1.2 s while `pending` (gives up after ~48 s with a message pointing to the Today tab), so settle fast or keep status `pending` until final.

### `GET /v1/drivers/:wallet/today`
`200 { "total": "1800000", "count": 6, "items": [Tx] }` for the current day. Only `confirmed` fares count toward `total` and `count`.

## Funding page (AnyChainBlink)
The app opens `${EXPO_PUBLIC_FUNDING_URL}?to=<rider wallet>`. That page runs the LI.FI route into **Solana USDC credited to the rider's pass**, and the backend must reflect it as a `topup` Tx with `sourceChain` (and `sourceTxUrl` if possible). The "Ask someone to top up" button shares the same link, so it must work for someone who is not the pass owner.

## Settlement design
How funds are held is the blockchain engineer's call. The app only needs: a balance per wallet, a charge that ends `confirmed` with a real Solana `signature`, and receipts a judge can open on an explorer.

**Decided: SPL transfers plus an off-chain ledger.** The backend holds a custody token account and the authoritative `passes` / `nonces` / `charges` tables; each fare does a real SPL transfer to the driver's ATA, and that transaction's signature is what lands on the charge. This reuses `verifyQr` and `verifyDeviceAuth` unchanged, with replay protection from the `nonces` UNIQUE constraint and double-spend protection from `Idempotency-Key`.

The trade-off is explicit: this is **custodial**, and balance integrity rests on the database rather than on-chain state. Receipts are honest about what they prove — a real signature links to a real SPL transfer, nothing more. Demo records carry `simulated: true` and `src/lib/proof.ts` makes sure they can never offer an explorer link.
