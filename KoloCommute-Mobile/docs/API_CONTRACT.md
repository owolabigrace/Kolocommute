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
Server must: verify `ed25519.verify(utf8(message), sig, base58decode(wallet))`; check `message` contains the same wallet and deviceKey; check `issuedAt` is recent (suggest +/- 10 min); then store `wallet -> deviceKey` (one active key per wallet, or a set). Response `200 { "wallet": "...", "registeredAt": "<ISO>" }`. Reference: `deviceAuthMessage()` in `src/lib/auth.ts`, `registerDevice()` in `src/api/mock.ts`.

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
2. Parse the QR (`parseQr` in `src/lib/qr.ts`), find the device key registered for `qr.wallet`, run `verifyQr` (signature over `kolo1|wallet|deviceKey|nonce|expiresAt`, expiry, device match). Allow small clock skew at most.
3. Reject a previously seen nonce (`qr_replayed`). Record the nonce atomically with the debit.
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

## Settlement design is yours
How funds are held (a Solana program, or SPL transfers plus a ledger) is the blockchain engineer's call. The app only needs: a balance per wallet, a charge that ends `confirmed` with a real Solana `signature`, and receipts a judge can open on an explorer.
