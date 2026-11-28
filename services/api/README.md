# @kolocommute/api

The backend behind `docs/API_CONTRACT.md`. Passes, device links, charges, and settlement to the driver.

```sh
npm install
KOLO_DEV_ENDPOINTS=1 npm start     # http://localhost:8787
npm test                           # 9 tests, no server needed
npm run smoke                      # drives a running server over HTTP with real signatures
```

Point the app at it with `EXPO_PUBLIC_API_URL=http://<your-ip>:8787` and `EXPO_PUBLIC_API_MODE=live`.
The app's `src/api/live.ts` already matches these routes exactly; nothing in the app needs changing.

## Why it looks like this

**No framework and no database driver.** `node:http` and `node:sqlite` are both built in, so `npm install`
pulls one runtime dependency (tweetnacl, for signature checks) and the deploy is "run node". For a service
this size the framework would be the larger risk.

**Verification is not reimplemented here.** `verifyDeviceAuth` and `verifyQr` are imported from the mobile
app's `src/lib`, which is the same code the app and the mock backend run. One definition of what a valid
authorization is, not three that drift. The contract says not to hand-roll these.

**Money is INTEGER minor units.** Never a float, never a string in arithmetic position. The wire format is
a decimal string; conversion happens at the edge.

## The two rules that are easy to get wrong

**The nonce is consumed with the debit, never before it.** Both happen inside one `BEGIN IMMEDIATE`
transaction, and the debit is conditional:

```sql
INSERT INTO nonces(nonce, charge_id, seen_at) VALUES (?,?,?);           -- PRIMARY KEY = replay guard
UPDATE passes SET balance = balance - ? WHERE wallet = ? AND balance >= ?;  -- check and write are one step
```

If the nonce were taken earlier, an insufficient-balance rejection would burn a still-valid authorization,
and the rider topping up and retrying would look like a replay. The conditional `UPDATE` matters too: two
concurrent charges cannot both read a sufficient balance and both succeed, because there is no read.

**The signature is recorded before the transfer is broadcast.** `settlement.prepare()` signs locally and
touches no network, so the signature is final while nothing can have landed yet. That is the moment to
persist it. A crash after that leaves a charge that can be reconciled instead of a paid driver and no
record of it. And a thrown send is not a failed send — the settlement module asks the chain before saying
so and reports `pending` when it cannot tell, so a refund only ever follows a definite failure.

## Settlement

Defaults to the **fake** settlement: it enforces custody balances and amounts, moves nothing, and flags
every result `simulated`, which the app's `proof.ts` turns into "no explorer link". Running without a chain
is a supported mode, not a broken one.

`KOLO_SETTLEMENT=solana` switches to the real path, which needs the settlement module's own environment —
see `packages/settlement/README.md`. Verified end to end on 2026-11-28 against a local validator: a fare
charged through this API moved real SPL tokens to the driver's associated token account, the receipt came
back `simulated: false` with a base58 signature, and the ledger balanced. To repeat it:

```sh
solana-test-validator --ledger /tmp/kolo-ledger --reset --quiet &
cd packages/settlement && KOLO_RPC_URL=http://127.0.0.1:8899 KOLO_RPC_WS_URL=ws://127.0.0.1:8900 npm run setup:devnet
cd ../../services/api && set -a && . ../../packages/settlement/.env && set +a
KOLO_SETTLEMENT=solana KOLO_DEV_ENDPOINTS=1 npm start
```

Also verified on **public devnet** the same day: a charge through `POST /v1/charges` settled on chain and
the receipt came back `simulated: false` with a signature anyone can open —
[`3o7QYi3r…`](https://explorer.solana.com/tx/3o7QYi3r6QjMPFKHukWmBpspEnAwnLunDBFzQp7xnbgr5XyMTyc8K6kooTZBGTuBR3JE7wL7kznMYw9puJLNiE73?cluster=devnet).
The token still comes from a mint we created, not Circle's USDC; see `packages/settlement/README.md`.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | listen port |
| `KOLO_DB` | `kolo.sqlite` | SQLite file; `:memory:` for throwaway runs |
| `KOLO_SETTLEMENT` | fake | `solana` for the real chain path |
| `KOLO_RPC_URL` | — | required when settlement is `solana` |
| `KOLO_RPC_WS_URL` | — | **no longer used.** Settlement confirms by polling, not a subscription |
| `KOLO_API_KEY` | unset | bearer token for /v1; unset means the gate is off |
| `KOLO_TOPUP_KEY` | unset | operator key for /fund/credit; never ships in the app |
| `KOLO_FAKE_CUSTODY` | `1000000000` | fake custody float, minor units |
| `KOLO_DEV_ENDPOINTS` | off | `1` enables `POST /v1/dev/topup` |

## Not done yet

- **Routes are hardcoded** in `src/service.ts`. They belong in the database once someone owns them.
- **Top-ups are a dev endpoint.** The real path is the LI.FI funding page crediting a pass; nothing here
  watches for that yet, so `POST /v1/dev/topup` stands in and is off unless explicitly enabled.
- **No auth on reads.** Any caller who knows a wallet address can read its pass and history. Fine for a
  demo on a local network, not fine on the public internet.
- **Settlement runs inline** with the request. A slow confirmation holds the HTTP response open. A queue is
  the right answer once there is more than one bus.

## Live

Deployed 2026-11-28: **https://kolocommute-api.fly.dev** (jnb, 1 machine, 1GB volume).
A fare charged through it settled on devnet —
[`64B67HiN…`](https://explorer.solana.com/tx/64B67HiNyHJv5NGNdTCK4Vn1bcbNNfHsub1c4n9zAJTMwbKckaNra1Z27M2uazDqtJwcgB2HGP26kqLRYnLRSzm4?cluster=devnet).

## Funding a pass before the LI.FI page exists

Nothing else can credit a pass yet, so without this the demo stops after linking a phone. `/v1/dev/topup`
is gated **twice**: the app's bearer key, plus `X-Topup-Key`, an operator secret that is deliberately not
built into the APK. The bearer key is extractable from the app, so on its own it would let anyone mint
themselves unlimited balance. A wrong or missing operator key returns 404 rather than 403, so the endpoint
does not advertise itself.

```sh
curl -X POST https://kolocommute-api.fly.dev/v1/dev/topup \
  -H "Authorization: Bearer $KOLO_API_KEY" \
  -H "X-Topup-Key: $KOLO_TOPUP_KEY" \
  -H 'content-type: application/json' \
  -d '{"wallet":"<rider wallet>","amount":"5000000"}'
```

Remove `KOLO_TOPUP_KEY` from the Fly secrets the moment real money is involved.

## Deploying to Fly

`Dockerfile`, `.dockerignore` and `fly.toml` live at the **repo root**, not here: the service imports the
mobile app's `src/lib` and the settlement package, so the build context spans all three directories.

Built and run locally on 2026-11-28 — full charge flow through the container, and the ledger survived a
restart on a mounted volume.

```sh
fly launch --no-deploy                                  # accepts the existing fly.toml
fly volumes create kolo_data --region jnb --size 1      # without this the ledger dies on every deploy
fly secrets set \
  KOLO_API_KEY="$(openssl rand -hex 24)" \
  KOLO_CUSTODY_SECRET_KEY="<base64 from packages/settlement/.env>" \
  KOLO_USDC_MINT="<mint address>" \
  KOLO_RPC_URL="<rpc url>" \
  KOLO_RPC_WS_URL="<wss url>"
fly deploy
curl https://<app>.fly.dev/health                       # {"ok":true}
```

Then point the app at it, in `eas.json`'s `preview` profile:

| Key | Value |
|---|---|
| `EXPO_PUBLIC_API_URL` | `https://<app>.fly.dev` |
| `EXPO_PUBLIC_API_KEY` | the same value as `KOLO_API_KEY` |
| `EXPO_PUBLIC_SOLANA_CLUSTER` | `devnet` — already set |

These are inlined by Metro at build time, so **the backend has to exist before the APK is built**.

### Things that will bite

- **`KOLO_DEV_ENDPOINTS` must never be set on Fly.** `/v1/dev/topup` credits any pass any amount. It is
  absent from `fly.toml` on purpose.
- **The volume is not optional.** SQLite is a file; no volume means a silent empty ledger after each deploy.
- **HTTPS is not optional either.** `app.json` sets no `usesCleartextTraffic`, so Android refuses plain
  HTTP in a release build. `force_https` is on.
- **Single instance only.** SQLite does not survive two machines writing to one volume. Do not scale out
  without moving to Postgres first.
- **The custody key is a Fly secret**, never a committed file. `packages/settlement/.env` is gitignored and
  must stay that way.
