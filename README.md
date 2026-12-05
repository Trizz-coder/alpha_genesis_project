<div align="center">

<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />

  <h1>Built with AI Studio</h2>

  <p>The fastest path from prompt to production with Gemini.</p>

  <a href="https://aistudio.google.com/apps">Start building</a>

I've created a README.md tailored to your Alpha Genesis & Alpha Grid Markets repository—covering the multi-asset architecture (BTC, ETH, AGW), repository structure, setup instructions, environment configuration, and mainnet/security guardrails. You can download it above or copy the raw Markdown below directly into GitHub:

# Alpha Genesis & Alpha Grid Markets

An all-in-one multi-chain cryptocurrency network, wrapped-asset vault, and AI-assisted stock and crypto trading application built for **Alpha Genesis** and **Alpha Grid Markets**.

---

## Overview

Alpha Genesis consolidates multi-chain asset topology, wrapped reserve mechanics, post-quantum cryptography, and multi-algorithm trading into a single unified application:

* **Multi-Asset Architecture (`BTC`, `ETH`, `AGW`):** Supports native Bitcoin, Ethereum, and **Alpha Genesis Wrapped (`AGW`)**—a wrapped basket token backed by underlying BTC and ETH reserves with anytime redemption parity checks.
* **Alpha Grid Markets Trading Layer:** Integrates a 7-algorithm stock and market trading engine, conversational AI market insights, and an internal AI diagnostics/bug-fixing assistant.
* **Token-to-Fiat & Compliance Guardrails:** Structured conversion state machine (`QUOTE_LOCKED` → `PENDING_BURN_OR_LOCK` → `FIAT_UNSETTLED` → `FIAT_AVAILABLE` → `BROKER_ALLOCATED` → `PAYOUT`) paired with risk limits and Canadian/Alberta (FINTRAC) cash-out verification checks.
* **Hybrid Post-Quantum Security:** Combines classical signatures (`Ed25519`, `secp256k1`) with NIST post-quantum algorithms (`ML-DSA-65`, `SLH-DSA-SHA2-256s`, `ML-KEM-768`/`1024`) and canonical `SHA3-256` payload digests.
* **Substrate Mainnet & Genesis Key Wallet:** Custom Substrate runtime and `ChainSpec` configuration with `Genesis Key Wallet` identity and explicit master-owner (`Block #0`) confirmation gates isolated from testnet environments.
* **3D & 5D Visual Topology:** Lightweight WebGL/Three.js 3D AGW coin and 6-node Interledger network views tuned for mobile hardware (30+ FPS target, DPR capped at 2, reduced-motion support, and graceful 2D fallback).

---

## Repository Structure

```text
├── src/
│   ├── components/
│   │   └── VaultShell.tsx              # Mobile-responsive vault shell with Demo/Live environment badge
│   ├── config/
│   │   ├── identityAndNetwork.ts       # Genesis Key Wallet identity & Alpha Genesis chain endpoints
│   │   └── multiAssetTopology.ts       # BTC, ETH, and AGW topology definitions & 5D theme mappings
│   ├── vault/
│   │   └── vaultRedemptionParity.ts    # AGW vault reserve backing & anytime redemption parity checks
│   ├── ledger/
│   │   └── conversionLedger.ts         # AGW-to-fiat conversion state machine & settlement guardrails
│   ├── compliance/
│   │   └── tradeGuardrails.ts          # Order risk limits & Canadian/FINTRAC compliance checks
│   ├── crypto/
│   │   ├── pqCryptoEnvelope.ts         # Hybrid classical + post-quantum envelope verification
│   │   └── pqAdapter.ts                # @noble/hashes & @noble/post-quantum cryptographic adapter
│   └── three/
│       ├── AgwCoin3D.tsx               # Interactive 3D AGW coin viewer (Three.js / WebGL)
│       └── ChainNetwork3D.tsx          # 6-node Interledger cross-chain hop visualization
├── substrate/
│   ├── chain_spec.rs                   # Substrate mainnet ChainSpec & initial supply configuration
│   └── genesis_patch.json              # Runtime genesis patch (balances, sudo, alphaGenesisCore)
├── docs/
│   └── Section18-3D-Graphics-Spec.txt  # 3D graphics & mobile performance specification
├── .env.example                        # Environment variable template
└── README.md

Getting Started
​Prerequisites
​Node.js (v18+ recommended) and npm or pnpm
​Rust & Cargo (with wasm32-unknown-unknown target, if building the Substrate node)
​Installation

Clone the repository:
git clone [https://github.com/crazyhorse202458-dotcom/The-alpha_genesis_project.git](https://github.com/crazyhorse202458-dotcom/The-alpha_genesis_project.git)
cd The-alpha_genesis_project

dependencies
npm install

Configure environment variables:
Copy .env.example to .env and populate your RPC and proof-of-reserve endpoints:
cp .env.example .env

Key variables:
​ALPHA_ZONE_RPC — Alpha Genesis Zone RPC endpoint
​VITE_PARACHAIN — Substrate parachain WebSocket/HTTP endpoint
​BTC_POR_ENDPOINT — Bitcoin Proof-of-Reserve feed endpoint

Run the development server:
npm run dev

Mainnet & Security Configuration
​Never commit secrets: Keep .env, private keys, and seed phrases out of version control.
​Master Owner Setup: Replace YOUR_MAINNET_SS58_ADDRESS in substrate/chain_spec.rs and substrate/genesis_patch.json with your public mainnet SS58 address before building a live genesis block.
​Environment Isolation: Demo and testnet flags remain visible in the UI until live reserves and mainnet settlement checks pass evaluateVaultRedemptionParity.
​License
​See the LICENSE file in this repository for details.

License
See the LICENSE file in this repository for details.

