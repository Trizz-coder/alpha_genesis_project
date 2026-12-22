# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 0.1.x   | :white_check_mark: |
| < 0.1   | :x:                |

The project is in pre-release. Only the current development line receives
security fixes.

## Reporting a Vulnerability

Report suspected vulnerabilities privately through GitHub's
[private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
on this repository. Do not open a public issue for a security problem.

Please include:

- what the issue is and where in the code it lives
- the steps to reproduce it
- the impact you believe it has
- any suggested fix

You can expect an acknowledgement within 7 days, and an assessment within
30 days. If the report is accepted, the fix will be released and credited
unless you ask to remain anonymous. If it is declined, you will receive an
explanation of why.

## Scope

This project handles key material, so a few areas deserve particular care.
Reports touching any of the following are in scope and welcome.

### Post-quantum signing (`src/engine/pqCryptoEnvelope.ts`, `pqVerifierRegistry.ts`)

Envelope construction and verification, including:

- digest canonicalisation, and any input that could produce two different
  digests for the same signed payload
- downgrade paths, such as an envelope that verifies with one half of a
  hybrid signature missing
- replay of a validly signed envelope outside its intended validity window
- algorithm confusion, where the key record and the envelope's declared
  algorithm do not match

### Key handling and secret boundaries

- any server-side secret (`ALPHA_AI_API_KEY`, `ALPHA_SECRET_KEY`,
  `OWNER_API_TOKEN`, `DATABASE_URL`, `SESSION_SECRET`, `KRAKEN_API_KEY`, `KRAKEN_API_SECRET`,
  `ALPHA_ZONE_MNEMONIC`, `IBKR_*`) reaching the browser bundle
  (`VITE_ALPHA_PUBLISHABLE_KEY` is the browser-safe publishable key)
- privileged server code (accounts DB, session signing) being imported into client code
- private key material being logged, transmitted, or persisted in plaintext

### Contract and vault logic (`contracts/`)

- issues in `AlphaGenesisWrapper.sol` or `AlphaGenesisWrapperBasket.sol`
  affecting custody, minting, redemption or reserve accounting
- discrepancies between the deployed wrapper and the source in this repo

### Access control (Alpha Genesis accounts)

- session cookie/token forgery, privilege escalation to the owner role,
  or reading/writing another user's account data
- password hashing or login rate-limit bypasses

### Out of scope

- the simulated engines under `src/engine/`. `evmSimulator`,
  `ilpSimulator` and `cryptoPlatformSimulator` model chain behaviour in
  memory and hold no real value.
- unreachable or unconfigured integrations. Kraken, IBKR, Banxa and
  Mercuryo are inert until their credentials are supplied.
- missing hardening headers, dependency version bumps with no exploit path,
  and reports produced solely by an automated scanner.
- the Alpha Genesis Zone devnet. It is a local development chain and is not
  exposed to the public internet.

## Operational Notes for Contributors

- Never commit `.env`. Only `.env.example` belongs in the repository.
- Secrets belong in Render Dashboard > alpha-genesis-env Environment Group,
  not in source or in `.env` on a shared host.
- The deployed frontend is a static build. Anything reachable from the
  browser must be treated as public.
- Accounts live in PostgreSQL via `DATABASE_URL` (Render alpha-genesis-env
  group). Passwords are scrypt-hashed; sessions are HMAC-signed httpOnly
  cookies. Never commit a database URL or session secret.
- Run `npm run lint` (`tsc --noEmit`) before opening a pull request.

### SI agent orchestration (`/api/agents/*`)

- `ALPHA_SECRET_KEY` (orchestration) + `OWNER_API_TOKEN` (owner control) are
  timing-safe-checked server-side headers; running an agent requires the
  owner session or BOTH control keys. `VITE_ALPHA_PUBLISHABLE_KEY` is a
  public app ID and must never grant control. `ALPHA_AI_API_KEY` is the
  agents' brain (server-only).
- Agents propose only: paper mode, owner approval, kill switch
  (`SI_KILL_SWITCH`), rate limits, and an audit log. They must never execute
  live trades, transfers, or cash-outs.
- `POST /api/v1/keys/verify` is CORS-enabled (no credentials) so any
  website/app can verify a key. It timing-safe-checks `X-API-Key` (or Bearer)
  against `OWNER_API_TOKEN` (owner/control), `ALPHA_SECRET_KEY`
  (orchestration), optional `INTERLEDGER_SI_API_KEY` (interledger-si), and
  `VITE_ALPHA_PUBLISHABLE_KEY` (publishable, public/read scopes only), and
  returns role + scopes only — never values. Invalid keys get a generic 401;
  attempts are rate-limited per IP and audited without key values.
- Generated keys (`POST /api/v1/keys/generate`, owner session/token only) are
  cryptographically random, shown once, and stored only as SHA-256 hashes with
  prefix/last4 metadata in `alpha_api_keys`; list/revoke are owner-only and
  never return values or hashes. Revoked keys fail verification.

## Disclosure

Please allow a reasonable period to release a fix before any public
disclosure of a reported issue.

## Growth layer (waitlist, paper leaderboard, premium)

- Waitlist/referrals, paper leaderboard, plans, and AI usage live in
  PostgreSQL (`alpha_waitlist`, `alpha_paper_leaderboard`, `alpha_user_plans`,
  `alpha_ai_usage`) via `DATABASE_URL`. Public waitlist stats expose counts
  only; the full list and plan changes are owner-session only.
- Leaderboard is PAPER/DEMO only with server sanity caps. Past paper
  performance is not profit and guarantees nothing. No AGW is sold.
- Premium gating: free/premium/owner plans with daily AI/agent limits
  (`FREE_AI_DAILY_LIMIT`, `PREMIUM_AI_DAILY_LIMIT`, `FREE_AGENT_DAILY_LIMIT`,
  `PREMIUM_AGENT_DAILY_LIMIT`); owner is unlimited. Premium is tool access,
  never a promise of profit or returns.
- Stripe is a placeholder: `POST /api/premium/checkout` returns 503 until
  `STRIPE_SECRET_KEY` + `STRIPE_PREMIUM_PRICE_ID` are set in Render
  Dashboard > alpha-genesis-env Environment Group. No fake payments; values
  never go in code, chat, or the browser (except the publishable key).
- Demo AMM pool (AGW/USDC) is a front-end simulator with pretend balances:
  no mainnet, no real funds, no AGW sale. Real liquidity requires the launch
  roadmap (testnet deploy, audit, FINTRAC/securities legal advice, seed
  capital, locked liquidity, licensed channels) — all currently not done.
