# @kolocommute/settlement

Fare settlement on Solana: USDC leaves a custody token account and lands in the driver's associated token
account, and the transaction signature is what a rider's receipt shows.

Owned by the blockchain engineer (see `TEAMS.md`). Consumed by the backend API service.

## Scope boundary

This package owns **the chain only**. It does not open a database connection, and it has no opinion about
HTTP.

| This package | The backend service |
|---|---|
| Custody account and its balance | `passes`, `nonces`, `charges` tables |
| SPL transfer to the driver's ATA | The 8 endpoints in `docs/API_CONTRACT.md` |
| Confirmation and the real signature | Request validation, deployment |
| Verification (`verifyQr`, `verifyDeviceAuth` in the mobile repo) | Driver endpoints, LI.FI funding page |

One writer for the ledger, on purpose. The atomicity rules below are specified here and implemented there.

## Install and configure

```bash
npm install
npm test          # runs offline against the fake settlement
npm run typecheck
```

| Variable | Meaning |
|---|---|
| `KOLO_RPC_URL` | HTTP RPC endpoint, e.g. `https://api.devnet.solana.com` |
| `KOLO_RPC_WS_URL` | WebSocket endpoint, used to await confirmation |
| `KOLO_USDC_MINT` | The USDC mint. **No default on purpose** — a wrong mint moves the wrong asset |
| `KOLO_USDC_DECIMALS` | Defaults to `6`. Passed to TransferChecked, which aborts on-chain if it disagrees with the mint |
| `KOLO_CUSTODY_SECRET_KEY` | 64-byte custody key, base64 or the JSON array `solana-keygen` writes |

```ts
import { createSolanaSettlement, settlementConfigFromEnv } from '@kolocommute/settlement';

const settlement = await createSolanaSettlement(settlementConfigFromEnv());
```

Developing the service with no cluster and no key:

```ts
import { createFakeSettlement } from '@kolocommute/settlement';

const settlement = createFakeSettlement({ custodyBalance: '1000000000', confirmAfterMs: 1500 });
```

The fake still enforces custody balance, amount and address validity. It is not a yes-machine.

## The atomicity rules the service must follow

`POST /v1/charges` writes to the ledger **and** moves money on a chain. Those cannot be one transaction, so
the order matters. Use the two-phase API:

```
1. ONE database transaction:
     verifyQr(...)                          -- reference impl, mobile repo src/lib/qr.ts
     SELECT balance FOR UPDATE               -- reject insufficient_balance here
     INSERT INTO nonces(nonce)               -- UNIQUE; this is the replay guard
     UPDATE passes SET balance = balance - fare
     INSERT INTO charges(... status='pending', idem_key)
   COMMIT

2. const prepared = await settlement.prepare({ driverWallet, amount, reference: chargeId })
     -> signs locally, touches no network, and the signature is already final

3. UPDATE charges SET signature = prepared.signature   -- persist BEFORE anything can land

4. const { status } = await settlement.submit(prepared)
5. UPDATE charges SET status = ...                      -- 'confirmed' | 'pending'
     on 'pending', reconcile later with settlement.statusOf(signature)
     on SettlementError, mark 'failed' AND credit the balance back
```

Three rules this encodes, each with a failure it prevents:

- **The nonce is consumed with the debit, never before it.** A rejected charge must leave the rider's QR
  usable, otherwise topping up and re-showing the same code reads as a replay. (`qr_replayed` for a rider who
  simply had no money is a confusing dead end at a bus door.)
- **The signature is recorded before the transfer is broadcast.** `prepare()` exists only for this. If you use
  `payDriver()` instead, a crash between "landed" and "recorded" leaves a paid driver and a charge with no
  signature, and nothing to reconcile from.
- **A thrown send is not a failed send.** `submit()` asks the chain before reporting anything, and returns
  `pending` rather than `failed` when it cannot tell. Only credit a balance back on an actual
  `SettlementError`. Refunding a transfer that did land pays the driver twice out of custody.

## Honesty chain

`createFakeSettlement` returns `simulated: true` on every result. **Copy that onto the `Tx` / `Charge` the API
returns.** `KoloCommute-Mobile/src/lib/proof.ts` keys the receipt's "View on Solana Explorer" button on
exactly that field, and `simulated` wins over `signature`.

As a second line of defence, fake signatures contain a `-`, which is not in the base58 alphabet — so if a
caller drops the flag, an explorer link breaks visibly instead of looking plausible. Both properties are
tested in `tests/settlement.test.ts`.

## Built against

`@solana/kit` 8.x with `@solana-program/token` 0.18.x — the current recommended pairing for new work.
`@solana/web3.js` v3 still exists but is a migration bridge for large v1 codebases. Every signature used here
was checked against the installed `.d.ts` files rather than documentation, because the two have drifted.

Notable choices:

- **TransferChecked, not Transfer.** It verifies mint and decimals on-chain, so a misconfigured `decimals`
  aborts instead of silently moving the wrong amount.
- **An idempotent ATA create rides along with every transfer.** A driver who has never held USDC has no token
  account and the transfer would fail outright. The idempotent variant is a no-op once the account exists;
  custody pays the rent the first time.

## Proving it on devnet

Two scripts, no Solana CLI required.

```sh
npm run setup:devnet     # custody keypair, SPL mint, custody ATA, starting supply -> writes .env
npm run smoke            # settles one real fare, prints the explorer link
npm run smoke -- <addr>  # ...to a specific driver wallet
```

`setup:devnet` creates its **own** 6-decimal mint rather than using Circle's devnet USDC. The token
program, the ATA derivation and `TransferChecked` behave identically, so this proves what we need to
prove without depending on a second faucet. Point `KOLO_USDC_MINT` at the real devnet USDC once the path
is known good.

### Fastest route: a local validator (no faucet, no waiting)

Verified working on 2026-11-28. This proves every chain code path and costs nothing:

```sh
brew install solana
solana-test-validator --ledger /tmp/kolo-ledger --reset --quiet &
KOLO_RPC_URL=http://127.0.0.1:8899 KOLO_RPC_WS_URL=ws://127.0.0.1:8900 npm run setup:devnet
npm run smoke
```

Airdrops still work against a local validator, which is the whole reason this route is open while every
public cluster's faucet RPC is closed. What it cannot give you is a link anyone else can open, so `smoke`
prints the bare signature and says so rather than a devnet URL that would not resolve.

Note that `getTransaction` returns nothing on a default test validator -- it does not keep transaction
history unless started with `--enable-rpc-transaction-history`. Use `getSignatureStatuses` to confirm a
transaction landed, which is what `statusOf` does anyway.

### Getting SOL on a public cluster

The whole setup needs about **0.0041 SOL**: mint rent 1,066,800 lamports (82 bytes), each associated
token account 1,488,440 (165 bytes, one for custody and one for the driver), plus fees. The script asks
for 0.01 to leave headroom.

**There is no longer an RPC route to test SOL.** Checked 2026-11-28: public devnet and testnet both
answer `requestAirdrop` with `410 "The RPC faucet is closed on this cluster"`, Helius answers it with a
500 on the free tier, and Ankr and Alchemy's demo endpoints require an authenticated key. Everything
funnels through https://faucet.solana.com, which allows 2 drops per 8 hours per account.

So fund the address the script prints -- from any devnet wallet you already have, or from the web faucet
-- then re-run with `KOLO_CUSTODY_SEED=<printed> KOLO_SKIP_AIRDROP=1`, which reuses the same keypair so
the funding still applies.

```sh
KOLO_HELIUS_KEY=<key> npm run setup:devnet   # expands to the devnet https+wss URL pair
```

`KOLO_HELIUS_KEY` is worth setting regardless: it does **not** get you SOL, but the public endpoint
rate-limits under load and is a poor thing to stand a live demo on.

`.env` and `.devnet/custody.json` are gitignored. The custody key is a hot key holding play money on a
test cluster; it must never be reused for anything real.

## Verified

Run on 2026-11-28 against **public devnet**, and read back from the chain independently rather than
trusting the script's own report:

- Settlement module: [`2hk67b8B…`](https://explorer.solana.com/tx/2hk67b8BN3GQPUyRXSzHRKigFcxj1pygfXfk6JUDHR8RraqtmYkjefTrBKnQwZmYNgATT71bcucp9NBUosGiXH8J?cluster=devnet)
- A fare charged through `services/api`: [`3o7QYi3r…`](https://explorer.solana.com/tx/3o7QYi3r6QjMPFKHukWmBpspEnAwnLunDBFzQp7xnbgr5XyMTyc8K6kooTZBGTuBR3JE7wL7kznMYw9puJLNiE73?cluster=devnet)

Mint `AYhoYgp1NiDFb7B4rVzuaDvbekZ1r8XiX5GeDdmbDsKN`, custody `4xaGd1NWevCDsCXSin5xhN59VY3uu6Qrwk2BB5kU5nTW`.
The transaction decodes to `createIdempotent` followed by `transferChecked`, `err: null`, and the mint's
token accounts total exactly the 1,000,000,000 minted — nothing created or lost.

That closes the five things typechecking could not reach: custody ATA derivation against a real account,
`TransferChecked` with the configured decimals, idempotent ATA creation for a driver holding no token
account (both test drivers were fresh wallets), confirmation inside the blockhash window, and the shape
`getSignatureStatuses` returns.

## Still open

- The mint is **ours**, not Circle's devnet USDC. The token program, ATA derivation and `TransferChecked`
  behave identically, so this proves the mechanism; it does not prove we can move the real asset. Point
  `KOLO_USDC_MINT` at Circle's devnet mint, or at mainnet USDC, when that matters.
- `prepare()`'s blockhash lives roughly 60-90 seconds. A prepared transfer held longer must be rebuilt.
  There is no durable-nonce path yet, which is the proper fix if settlement ever needs longer gaps.
- Idempotency across process restarts is the caller's (`charges.idem_key UNIQUE`). The `reference` map in
  the fake collapses retries in-process only; the real implementation deliberately keeps no such state.
- Custody is a single hot key. Fine for a demo; a real deployment wants a separate payout service and
  limits.
- Nothing has run on **mainnet**, where the transfer moves money that matters.
