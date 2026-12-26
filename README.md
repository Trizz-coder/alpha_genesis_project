# Alpha Genesis Project

> **One-app rule (Travis, Dec 26, 2026) — read this first**
>
> This is the **only** Alpha Genesis app. All updates go to
> `Trizz-coder/alpha_genesis_project` on `main`, which deploys to the one
> live link: <https://alpha-genesis-project.onrender.com/>
> (the 5D Three.js app, Render service `alpha_genesis_project`).
>
> Whoever already has that link gets every update on refresh — no new
> links, no forks, no second copy to keep in sync.
>
> The older `https://alpha-genesis.onrender.com/` service (from the
> `crazyhorse202458-dotcom` repo) is **frozen**: no new features go there.
> It stays untouched — not deleted, not shut down — pending Travis's
> confirmation on shutdown vs. keeping it as a backup.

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
* **Owner Analytics:** owner-only dashboard (menu: Owner Analytics) backed by `GET /api/owner/analytics` — aggregate sign-ups, waitlist/referrals, paper leaderboard, plans, AI usage, and API key counts from the existing PostgreSQL tables. No tracking cookies or third-party analytics.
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
  server-side only — never in a client component or chat. Default model is
  `openrouter/free` (OpenRouter Free Models Router: $0, rate-limited; a free
  OpenRouter account key is still required). Set
  `ALPHA_AI_MODEL=meta-llama/llama-3.3-70b-instruct` in Render to switch back
  to the paid model.
* Accounts are Alpha Genesis accounts in PostgreSQL (`DATABASE_URL`);
  passwords are scrypt-hashed, sessions are HMAC-signed httpOnly cookies.
  No Firebase / Google sign-in.
* SI agent orchestration key roles: `ALPHA_SECRET_KEY` (orchestration) and
  `OWNER_API_TOKEN` (owner control) guard `/api/agents/*` server-side;
  `VITE_ALPHA_PUBLISHABLE_KEY` is a public app ID with no control power;
  `ALPHA_AI_API_KEY` is the agents' brain. Agents propose only (paper mode,
  owner approval, kill switch) and never execute live trades or transfers.
* Key verification for any client: `POST /api/v1/keys/verify` (CORS enabled)
  checks `X-API-Key` against the server keys by role (owner/control,
  orchestration, optional `INTERLEDGER_SI_API_KEY`, publishable) and returns
  role + scopes only — never key values. Publishable = public/read scopes only.

```js
// Works from any website, React app, or browser client (CORS enabled)
const res = await fetch('https://alpha-genesis-project.onrender.com/api/v1/keys/verify', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-API-Key': '<YOUR_ALPHA_GENESIS_API_KEY>',
  },
  body: JSON.stringify({ app: 'my-app' }),
});
const data = await res.json();
if (!res.ok) throw new Error(data.error || 'Key verification failed');
console.log(data); // { ok, valid, role, app, scopes, owner, service, checkedAt }
```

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
* Owner key generator: in the SI panel (owner account only), generate any key
  type — publishable `pk_`, secret/orchestration `sk_`, owner `own_`,
  Interledger SI `ilp_si_`, agent `agt_`, generic `api_` — for any website or
  app. Keys are shown once; only SHA-256 hashes are stored in PostgreSQL
  (`alpha_api_keys`). List/revoke in the panel; generated keys verify through
  the same `/api/v1/keys/verify` route above.
* Alpha AI Brain for Travis's other apps: generate an **agent** (`agt_`) or
  **api** (`api_`) key above, put it in the other app's Render env as
  `ALPHA_API_KEY` (value never in chat/code), and call
  `POST /api/ai/chat` with header `X-API-Key: <key>` and body
  `{ "message": "...", "history": [{ "role": "user"|"model", "text": "..." }], "module": "oracle" }`.
  Agent/api/orchestration/owner keys carry the `ai:chat` scope; publishable
  keys are refused (403), unknown/revoked keys 401. Key callers get plain
  chat only — no app action tools, trades or transfers — with the daily AI
  allowance counted per key at the premium limit. Quantum Oracle
  (`AI_Driven_Development`) is wired this way, falling back to its own
  OpenRouter key only if Alpha is unreachable.
