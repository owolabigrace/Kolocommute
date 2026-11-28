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

### `POST /v1/charges` (rider scans the driver's sticker)
Headers: `Idempotency-Key: <the authorization's nonce>`
```json
{ "authorization": "kolo2.<wallet>.<deviceKey>.<driver>.<routeId>.<nonce>.<expiresAtMs>.<sig>",
  "idempotencyKey": "<the same nonce>" }
```
The driver displays a static sticker (`kolodrv1.<driver>.<routeId>`, `src/lib/sticker.ts`). The rider scans
it, confirms, and their phone signs one authorization. **Nothing that decides who gets paid, or how much,
travels outside the signature** — there is no `driverWallet` or `routeId` field to disagree with it, which is
why the body carries only these two values.

Server must, in order:
1. Return the existing charge if `Idempotency-Key` has been seen. Checked first, so a retry is never
   mistaken for a replay at step 4.
2. Parse the authorization (`parseQr` in `src/lib/qr.ts`), find the device key registered for its `wallet`,
   then run `verifyQr(payload, { now, registeredDeviceKey })`. It checks the signature over
   `kolo2|wallet|deviceKey|driver|routeId|nonce|expiresAt`, the device match, and two time bounds —
   `expiresAt` is minted by the rider's phone but checked against *your* clock, so one bound is not enough:
   - `skewMs` (default `QR_SKEW_MS`, 30 s) forgives a phone running slightly behind, whose authorizations
     would otherwise be born expired.
   - `maxTtlMs` (default `QR_MAX_TTL_MS`, 300 s) caps how far ahead `expiresAt` may sit, so a phone running
     fast — or a tampered client — cannot mint one valid for hours. The short window *is* the security
     property: enforce it, never trust the client to.

   Reasons are `wrong_device`, `wrong_driver`, `wrong_route`, `ttl_too_long`, `expired` and `bad_signature`;
   map everything but `expired` to `qr_invalid`. A rider whose clock is wrong by more than `skewMs` cannot
   prove freshness and will keep failing, so surface that as "check your phone's date and time".
3. Take the driver and route **from the verified payload**, and the fare **from the route**, never from the
   client. An unknown route is `unknown_route`; an unregistered wallet is `unknown_pass`.
4. Record the nonce **atomically with the debit, and never before it**: `INSERT INTO nonces(nonce)` under a
   `UNIQUE` constraint, inside the same transaction as the balance update, and make the debit conditional
   (`UPDATE passes SET balance = balance - ? WHERE wallet = ? AND balance >= ?`) so the check and the write
   cannot race. Consuming the nonce any earlier means an insufficient-balance rejection burns the rider's
   still-valid authorization, so topping up and retrying wrongly reads as a replay. A duplicate nonce is
   `qr_replayed`.
5. Settle to the driver in two phases — persist the signature from `prepare()` *before* broadcasting, so a
   crash in between leaves something to reconcile. See `packages/settlement/README.md`.

Response `200`:
```json
{ "id": "chg_…", "status": "pending|confirmed|failed", "amount": "300000",
  "routeId": "…", "routeName": "…", "passengerWallet": "…", "driverWallet": "…",
  "createdAt": "<ISO>", "signature": "<when settled>", "simulated": true, "failureReason": "…" }
```
Rejections: `422` with `error.reason`. A rejected charge must not debit.

**Implemented** in `services/api/` (`src/service.ts`), with these rules covered by `services/api/tests/api.test.ts`.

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
