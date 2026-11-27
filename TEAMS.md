# KoloCommute — Team Ownership

This repo contains the KoloCommute mobile app (Expo/React Native). Ownership is split across four roles. Replace the CODEOWNER handles (e.g. `@fullstack-1`) with actual GitHub usernames or team slugs.

## Ownership matrix

| Person | Owns |
|---|---|
| Blockchain engineer | Solana program or settlement logic (transit balance, fare transfer, driver payout), plus verification and receipt data |
| Full-stack #1 | Mobile app: passenger flow, QR display and scan, wallet connect |
| Full-stack #2 | Backend API and driver side (dashboard, scanner, history), plus the LI.FI funding link page |
| DevOps | EAS/APK build pipeline from hour one, backend and DB deploy, RPC and env config, and a demo fallback setup |

## Where each area lives in this repo

### Full-stack #1 — Mobile app (passenger flow, QR, wallet connect)
- `KoloCommute-Mobile/src/app/(passenger)/` — passenger screens (pay, pass, rides)
- `KoloCommute-Mobile/src/app/connect.tsx` — wallet connection screen
- `KoloCommute-Mobile/src/app/role.tsx` — rider/driver role selection
- `KoloCommute-Mobile/src/app/index.tsx` — app root
- `KoloCommute-Mobile/src/app/_layout.tsx` — root layout
- `KoloCommute-Mobile/src/components/` — shared UI components (QrTicket, Screen, Button, etc.)
- `KoloCommute-Mobile/src/hooks/` — React Query + QR ticket hooks
- `KoloCommute-Mobile/src/wallet/` — Seeker Connect + demo wallet wrapper
- `KoloCommute-Mobile/src/theme/` — theme tokens and navigation
- `KoloCommute-Mobile/src/state/` — session state (zustand)

### Full-stack #2 — Backend API and driver side
- `KoloCommute-Mobile/src/app/(driver)/` — driver screens (collect, today)
- `KoloCommute-Mobile/src/api/` — API types, mock backend, live backend client

### Blockchain engineer — Settlement logic, verification, receipts
- `KoloCommute-Mobile/src/lib/qr.ts` — QR sign/verify (ed25519)
- `KoloCommute-Mobile/src/lib/auth.ts` — device-authorization signature verification
- `KoloCommute-Mobile/src/lib/keys.ts` — demo wallet keypair
- `KoloCommute-Mobile/src/lib/money.ts` — USDC formatting
- `KoloCommute-Mobile/src/app/receipt/[id].tsx` — receipt screen

### DevOps — Build pipeline, env config, demo fallback
- `KoloCommute-Mobile/eas.json` — EAS build profiles (development, demo-mock, preview)
- `KoloCommute-Mobile/app.json` — Expo config
- `KoloCommute-Mobile/.env.example` — environment variable template
- `KoloCommute-Mobile/.gitignore` — ignore rules
- `KoloCommute-Mobile/plugins/` — config plugins

### Shared — all
- `KoloCommute-Mobile/docs/` — API contract and other docs
- `KoloCommute-Mobile/README.md` — project overview
- `KoloCommute-Mobile/AGENTS.md` — agent instructions
- `KoloCommute-Mobile/tsconfig.json` — TypeScript config
- `KoloCommute-Mobile/package.json` — dependencies

## Notes

- The Solana on-chain program and the live backend API are **not** in this repo — they live in separate repositories owned by the Blockchain engineer and Full-stack #2 respectively. This repo's `src/api/` is the mobile-side API client and mock backend only.
- Demo/mock mode is the default (`EXPO_PUBLIC_API_MODE=mock`). No user-facing banner labels data as "demo" — the mock data is functional but discreet.
- Before first push, update `CODEOWNERS` with real GitHub handles.
