# KoloCommute mobile app

The Android app for **KoloCommute + AnyChainBlink**: riders hold a transit pass funded from other chains, show a QR to pay, and drivers scan it to collect a fare with verifiable settlement on Solana.

One app, two modes (chosen after connecting a wallet):

| Mode | Screens |
|---|---|
| Rider | **Pass** (balance, top up, share a top-up link) · **Pay** (rotating signed QR ticket) · **Rides** (history) · receipts |
| Driver | **Collect** (route fare, camera scan, instant result) · **Today** (total and fares) · receipts |

Stack: Expo SDK 58 · React Native 0.88 · expo-router · TypeScript · TanStack Query · zustand · Seeker Connect (Solana Mobile) · expo-camera · tweetnacl.

## What is real and what is simulated

The app talks to a backend through one typed interface (`src/api/types.ts`). There are two implementations, switched by `EXPO_PUBLIC_API_MODE`:

- `mock` (default): an in-memory demo backend. It is not a yes-machine. It verifies the wallet's device-authorization signature, the QR's ed25519 signature, expiry, replay, and balance using the same code the real backend needs (`src/lib/qr.ts`, `src/lib/auth.ts`). Every record it creates is flagged `simulated: true`, every screen shows a "Demo mode" banner, and receipts say there is no on-chain record. Nothing in demo mode can be mistaken for a real settlement.
- `live`: calls your backend per [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md). Receipts link to the Solana Explorer when the backend returns a transaction signature.

Funding does **not** happen inside the app. "Top up" opens the AnyChainBlink funding page (`EXPO_PUBLIC_FUNDING_URL?to=<wallet>`) in the browser, and the app watches the balance. LI.FI has no testnet support, so real funding demos use small mainnet amounts.

## Verified in this build

- `npm run typecheck` passes (strict TypeScript).
- `npm test` passes (10 tests): base58/base64url vectors, money formatting, QR sign/verify, tamper/expiry/replay/wrong-device rejection, and the full mock charge flow.
- `expo export --platform android` produces a Hermes bundle; `expo prebuild --platform android` generates a valid native project (permissions and config plugins resolve).
- The full app flow was run in a mobile-size browser build with no console errors: connect, link phone (real signature checked), top up, signed QR, scan, charge, settle, receipt, driver totals.

## Not verified yet (needs a real phone)

- Building the APK. There was no Android SDK in the environment where this was written; use EAS (below).
- Seeker Connect and wallet signing on a device, and camera scanning with a real QR. The code follows the SDK's published types, but no device ran it.
- A live backend and the funding page. The mock stands in for them.

Treat the first EAS build and a two-phone test as the first thing to do.

## Run it

```bash
npm install
cp .env.example .env.local      # edit values
npm run start:dev               # needs a development build installed on the phone
```

Seeker Connect is a native module, so **Expo Go will not work**. Use a development build (below). In a desktop browser (`npm run web`) the app runs in demo mode with the demo wallet, which is handy for UI work.

## Build the APK (EAS)

```bash
npx eas-cli login
npx eas-cli init                 # links the project and writes the EAS project ID into app.json
npx eas-cli build -p android --profile development   # dev client APK, then: npm run start:dev
npx eas-cli build -p android --profile demo-mock     # standalone APK with demo data, no backend needed
npx eas-cli build -p android --profile preview       # standalone APK against the live backend
```

Before the `preview` build, replace the `REPLACE-WITH-…` values in `eas.json` (or set them with `eas env:create`) with the real backend URL, funding page URL, and an https dapp URL. `demo-mock` is the safe fallback for the live demo: it needs no backend and clearly labels itself as a demo.

Open the build link on the phone, allow installs from the browser, and install the APK.

## Project map

```
src/app/            screens (expo-router): connect, role, (passenger)/*, (driver)/*, receipt/[id], settings
src/components/     Button, Amount, QrTicket, StripeBand, TxRow, Notice, ...
src/theme/          design tokens + tab styling (see docs/DESIGN.md)
src/api/            types.ts (the contract), live.ts, mock.ts, mockDemo.ts
src/lib/            qr.ts (signed QR), auth.ts (device linking), money.ts, encoding.ts, keys.ts, config.ts
src/wallet/         Seeker Connect wrapper + demo wallet
src/state/          session store (wallet, role)
tests/              node:test suites (run with npm test)
plugins/            Android config plugin (wallet package visibility)
docs/               API_CONTRACT.md, DESIGN.md
```

## How a payment works

1. **Link the phone (once).** The rider's wallet signs a readable message that binds this phone's device key to their wallet. No funds move. The backend stores `wallet -> deviceKey`.
2. **Show the QR.** The phone signs `kolo1|wallet|deviceKey|nonce|expiresAt` with its device key, with no wallet pop-up while boarding. The code lasts 2 minutes and re-signs itself.
3. **Scan.** The driver's app posts the raw QR plus the chosen route to `POST /v1/charges`. The backend derives the fare from the route (the driver never types an amount), verifies signature, expiry and nonce, checks balance, settles, and returns a charge.
4. **Proof.** Both phones poll until `confirmed`. Receipts show the Solana signature and an Explorer link.

## Known gaps (decide before the live demo)

- **Driver identity is not authenticated.** `driverWallet` is whatever the driver's app sends. For a hackathon demo that is fine; for real use the backend should require a signed driver registration like the rider one.
- **Ride splitting is not in this drop.** The P0 path (fund, balance, QR, settle, verify) is complete; splitting needs a multi-rider session in the backend first.
- **Polling, not push.** Balances and receipts refresh every 2.5 to 15 seconds depending on the screen.
- **Mock state resets** when the app restarts.
- **Naira values are estimates** from `EXPO_PUBLIC_NGN_PER_USDC`. Update it before the demo and keep the word "estimate" on screen.
