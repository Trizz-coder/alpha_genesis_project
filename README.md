# Alpha Genesis Project

**Alpha Genesis Crypto Suite** & **Alpha Grid Markets** — a multi-chain
cryptocurrency and trading platform built with **Vite**, **TypeScript**,
**Tailwind CSS**, and **PWA** support.

## Stack & Foundation

* **Frontend:** Vite 8, React 19, TypeScript, Tailwind CSS 4, Progressive Web
  App (PWA) configuration via `vite-plugin-pwa`
* **Server:** Express (`server.ts`) run through `tsx` in development —
  handles AI and privileged operations that must not reach the browser
* **Environment Setup:** Configured via `.env.example` (including
  `ALPHA_AI_API_KEY` for the Alpha AI Brain, `DATABASE_URL` for accounts, and RPC/endpoint settings)
* **Core Assets:** Multi-asset architecture focused on **BTC**, **ETH**, and
  **AGW**
* **Build tooling:** wasm and top-level-await plugins, node polyfills for
  browser-side crypto libraries

## Getting Started

1. Install dependencies:
   `npm install`
2. Configure environment variables:
   `cp .env.example .env`
   Then fill in `ALPHA_AI_API_KEY`, `DATABASE_URL`, and your RPC endpoints. In production these live ONLY in Render Dashboard > alpha-genesis-env Environment Group.
3. Start the development server:
   `npm run dev`
4. Build for production:
   `npm run build`
5. Type-check without emitting:
   `npm run lint`

> `.env` is gitignored — never commit it. Only `.env.example` belongs in the
> repository.

## Architecture & Modules

* **Alpha Genesis Crypto Suite:** Multi-chain wrapped asset architecture,
  vaults, and Zone/testnet connectivity for BTC, ETH, and AGW.
* **Alpha Grid Markets:** AI-assisted trading workflows, market insights, and
  conversion/settlement modules.
* **Client & PWA:** Responsive web and mobile-ready interface built with Vite,
  TypeScript, and Tailwind CSS.

## Chain Support

The signing and key-management layer spans several ecosystems:

| Chain family | Libraries |
| --- | --- |
| Cosmos | `@cosmjs/stargate`, `@cosmjs/proto-signing`, `@cosmjs/crypto` |
| Substrate / Polkadot | `@polkadot/api`, `@polkadot/keyring`, `@polkadot/extension-dapp` |
| Bitcoin | `bitcoinjs-lib`, `bip32`, `bip39`, `tiny-secp256k1` |
| EVM | `ethers` |
| Solana | `@solana/web3.js` |

Cryptographic primitives come from `@noble/curves`, `@noble/hashes`, and
`@noble/post-quantum`.

## Security Notes

* The Alpha AI Brain key (`ALPHA_AI_API_KEY`, open model via OpenRouter) is
  server-side only — never in a client component or chat.
* Accounts are Alpha Genesis accounts in PostgreSQL (`DATABASE_URL`);
  passwords are scrypt-hashed, sessions are HMAC-signed httpOnly cookies.
  No Firebase / Google sign-in.
* SI agent orchestration key roles: `ALPHA_SECRET_KEY` (orchestration) and
  `OWNER_API_TOKEN` (owner control) guard `/api/agents/*` server-side;
  `VITE_ALPHA_PUBLISHABLE_KEY` is a public app ID with no control power;
  `ALPHA_AI_API_KEY` is the agents' brain. Agents propose only (paper mode,
  owner approval, kill switch) and never execute live trades or transfers.
* Private key material (`@noble/*`, `bitcoinjs-lib`) is handled in the client
  for signing — review carefully before any real funds are in scope.

## Repository Layout

    src/            React application source
    server/         Express server modules
    contracts/      On-chain contract sources
    pallets/        Substrate pallets
    ilp/            Interledger protocol work
    scripts/        Build and maintenance scripts
    assets/         Static assets
    public/         PWA assets, manifest, icons
    .github/workflows/   CI workflows