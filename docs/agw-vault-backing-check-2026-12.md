# AGW Vault Backing & Redemption Check

**Period:** Dec 4 – Dec 11, 2026
**Revision audited:** `main` @ `e7891e8` (last sync Dec 5, 2026 — no new commits or live vault telemetry since)
**Scope:** `contracts/AlphaGenesisWrapperBasket.sol`, `src/contract/AlphaGenesisWrapperBasket.abi.json`, `src/services/alphaGenesisWrapperContract.ts`, `src/adapters/multiChainRpcClient.ts`, `src/components/AlphaGenesisWalletSigning.ts`, `firestore.rules`, `.env.example`
**Purpose:** verify collateral custody, supply parity and network separation before moving from testnet to mainnet.

> **This audit is against source, not against a live deployment.** There is no deployment artefact, no deployed address and no RPC endpoint committed anywhere in the repo, so no vault telemetry could be read. Every verdict below is a source-level judgement: what the code does when it runs, not what a chain reported. Run `scripts/verify-agw-vault-backing.ts` against a real deployment to convert these into live results.

## Result at a glance

12 checks across 4 sections: **2 pass, 5 partial, 5 fail.**

| Check | Verdict | Hard gate | Live? |
| --- | --- | --- | --- |
| **1. BTC and ETH Vault Reserve Balances** | | | |
| `1.1` Custody & vault address verification | FAIL | yes | no |
| `1.2` Live balance reconciliation (multiChainRpcClient.ts) | PARTIAL | yes | no |
| `1.3` Precision & unit normalization | PASS | no | no |
| **2. Coverage Ratio Against Circulating AGW Supply** | | | |
| `2.1` 1:1 minimum collateralization invariant | PARTIAL | no | no |
| `2.2` Total supply vs. vault reserve query | PARTIAL | yes | no |
| `2.3` Under-collateralization circuit breaker | FAIL | yes | no |
| **3. Anytime-Redemption Status (unwrap / Burn-to-Release)** | | | |
| `3.1` Permissionless burn & release | PASS | yes | no |
| `3.2` Hot vs. cold reserve liquidity buffer | FAIL | yes | no |
| `3.3` Firestore & settlement state alignment (firestore.rules) | FAIL | yes | no |
| **4. Testnet-to-Mainnet Environment Consistency** | | | |
| `4.1` Strict chain ID & RPC isolation (.env.example → .env) | FAIL | yes | no |
| `4.2` Contract bytecode & ABI parity | PARTIAL | no | no |
| `4.3` Signing & network guardrails (AlphaGenesisWalletSigning.ts) | PARTIAL | no | no |

---

## 1. BTC and ETH Vault Reserve Balances

### `1.1` Custody & vault address verification — **FAIL** (hard)

**Checked:** whether the contract and the TS service point at dedicated, verifiable BTC (native SegWit / BIP-84) and ETH reserve vault addresses rather than placeholder or developer-local addresses.

**Found:** the basket holds assets *inside itself* — there is no separate reserve-vault address layer at all. `readBasketState()` enumerates `getAssets()` from the deployed contract, and native ETH is held as the contract's own balance (`NATIVE_COIN = address(0)`), so custody is "the wrapper contract is the vault."

Two separate problems follow:

- **No committed deployment.** Nothing in the repo records a wrapper address on any network. `isDeployedWrapperAddress()` correctly rejects the zero address, and `readBasketState()` returns `deployed: false` when `getCode()` is `0x` — so the app degrades honestly rather than inventing data — but there is nothing to verify *against*.
- **The BTC leg is not native BTC.** The BTC preset in `alphaGenesisWrapperContract.ts` is `MAINNET_WBTC_ADDRESS = 0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599` — WBTC, an ERC-20 on Ethereum. The native-SegWit path (`m/84'/0'/0'/0/0`, `p2wpkh`) exists in `AlphaGenesisWalletSigning.ts` for *sending BTC from the user's wallet*, but no native BTC ever enters the basket. A BIP-84 reserve vault is not modelable by this contract: it accepts `msg.value` or ERC-20 `safeTransferFrom` only.

**To close:** commit a deployment manifest (address + chainId + deploy tx + block) per network, and decide explicitly whether native BTC custody is in scope. If it is, it needs a custodian or bridge layer the current contract does not have; if it is not, the WBTC-only posture should be stated so it is not read as native-BTC backing.

### `1.2` Live balance reconciliation — **PARTIAL** (hard)

**Checked:** whether balance queries pull confirmed on-chain UTXO totals for BTC and `eth_getBalance` / ERC-20 vault balances for ETH, with no hardcoded mocks or stale snapshots.

**Found — and the brief's premise is wrong here:** `multiChainRpcClient.ts` performs **no balance queries whatsoever**. It exports `MULTI_CHAIN_RPC_CONFIG`, `requireIlpEndpoint()` and `queryChainTip()`, and that is all — it reads chain *tips*, never balances. Native BTC UTXO reads live in `AlphaGenesisWalletSigning.ts` as `fetchBitcoinUtxos()`, which is **module-private**, so nothing outside the signing module can reconcile BTC at all.

The ETH/WBTC side is genuinely live: `readBasketState()` calls `wrapper.lockedBalances(asset)` over `eth_call` — real reads, no mocks, no cache. Worth noting `lockedBalances` is *tracked* accounting rather than raw token balance, which is deliberate and good (the contract header explains that coins sent directly cannot inflate share price), but it means a reconciliation must compare tracked against real holdings, which nothing currently does.

**To close:** export a balance-read path from the adapter module so reconciliation has one home, and add an assertion that `lockedBalances(asset) <=` real contract holdings per asset.

### `1.3` Precision & unit normalization — **PASS**

`assetValueUsd()` divides by `10 ** assets[asset].decimals` and uses OpenZeppelin `Math.mulDiv`, which carries full-precision intermediate arithmetic and floor-rounds exactly once. `previewWrap()` computes the fee with `mulDiv(amount, wrapFeeBps, BPS)` and then values the **net** amount, so the fee is taken before shares are priced and cannot mint unbacked shares.

WBTC at 8 decimals is the live non-18 case, and the path is correct: `_wrap` credits `amount - feeAmount` in the asset's own smallest units, and the USD conversion scales by that asset's `decimals`. Rounding drift over repeated deposits is bounded by one wei per call in the vault's favour, which is the safe direction.

---

## 2. Coverage Ratio Against Circulating AGW Supply

### `2.1` 1:1 minimum collateralization invariant — **PARTIAL**

`_wrap()` credits `lockedBalances[asset] += amount - feeAmount` **before** `_mint`, and prices the mint off current basket value. Within one wrap the new supply is backed by the deposit that just landed, so the invariant holds step by step.

What is missing is any *global* assertion. There is no coverage-ratio function in the contract — no `coverageBps()`, no mint guard. Correctness rests on "deposit lands, then shares mint, atomically," which is true for `wrapNative`/`wrapERC20` and false for the `receive()` entrypoint (see `2.3`).

### `2.2` Total supply vs. vault reserve query — **PARTIAL** (hard)

`OnChainVaultSnapshot` does carry `agwTotalSupplyFormatted`, `basketValueUsdFormatted` and `navPerShareUsdFormatted` side by side, so the comparison is displayable on the Vault screen. `navPerShare()` returns `1e18` when supply is zero and `mulDiv(basketValueUsd(), 1e18, supply)` otherwise — correct.

Nothing enforces it. There is no function that asserts supply against reserves, and no genesis-allocation concept anywhere: the constructor mints nothing, so AGW supply today is purely wrap-derived. That is the safe starting position, but it is an accident of the current state rather than a guarantee — the moment genesis AGW is distributed outside `wrap()`, nothing reserves it.

### `2.3` Under-collateralization circuit breaker — **FAIL** (hard)

**There is no automatic coverage trigger in the contract.** The only halt is the owner-called `pause()`. A stale feed makes `priceUsd18()` revert (via `require(block.timestamp - updatedAt <= info.maxStaleness, "Feed price stale")`), which makes `basketValueUsd()` revert, which makes `previewWrap()` revert — so minting *does* stop during a total oracle outage, by revert rather than by design.

The real hole is the asymmetry between deposit and redemption:

- `_wrap()` checks `require(info.depositsEnabled, "Deposits disabled for asset")`.
- `unwrap()` **does not check the flag at all** — it pays out *every* listed asset, enabled or not. This is documented and intentional ("disabling deposits never blocks redemption"), and it is the right design for redemption.
- But `accountStray(asset)` lets the owner move coins into `lockedBalances` for a *disabled* asset, and `receive()` wraps plain incoming ETH with no sender control, so an asset can accrue locked balance while deposits are nominally off.
- Net effect: the coverage ratio can move in ways the "deposits disabled" flag appears to prevent, and nothing watches the ratio.

**To close:** add an explicit `coverageBps()` view and a mint guard, and either make `accountStray` respect `depositsEnabled` or document precisely why it does not.

---

## 3. Anytime-Redemption Status

### `3.1` Permissionless burn & release — **PASS** (hard)

`unwrap(uint256 shares)` is `external nonReentrant whenNotPaused` and validates exactly two things: `shares > 0` and `balanceOf(msg.sender) >= shares`. No owner gate, no allowlist, no admin approval, no claim-token indirection — the comment "Redemption depends only on the AGW balance, never on who wrapped" is accurate, and it is the key improvement over the claims-model `AlphaGenesisWrapper.sol`.

It is stronger than the brief assumes in one respect: **it uses no price feed at all.** Payouts are `mulDiv(lockedBalances[asset], shares, supply)` per asset, so redemption keeps working through an oracle outage — the header calls this out and it is a real property, not a claim.

One correction to the brief's framing: payout is **synchronous**, not queued. `unwrap()` burns then pays in the same transaction. There is no settlement-queue layer.

### `3.2` Hot vs. cold reserve liquidity buffer — **FAIL** (hard)

There is no hot/cold tiering, no buffer accounting, and no partial-fill fallback. `unwrap()` pays out of the contract's own balance and reverts on failure — `"Native transfer failed"` or `SafeERC20FailedOperation`. If reserves are momentarily short, the holder's redemption reverts outright, which at the UI layer is indistinguishable from a paused vault.

Redemption also takes the **unwrap fee** (`unwrapFeeBps`, default 50 bps = 0.5%) on every payout coin, sent straight to `treasury`. That is by design and disclosed in the header, but it means "anytime redemption" returns less than NAV per share, which matters for how the UI describes it.

### `3.3` Firestore & settlement state alignment — **FAIL** (hard)

`firestore.rules` has the top-level deny (`match /{document=**} { allow read, write: if false; }`) plus the `isValidId()`, `incoming()` and `existing()` helpers exactly as described. What it does **not** have is any AGW redemption collection. The rules cover four entity types only: `users/{userId}/private/profile`, `users/{userId}/portfolios/{portfolioId}`, `users/{userId}/orders/{orderId}` and `users/{userId}/cashoutJobs/{jobId}`.

So there is no *silent* failure to fix — the collection simply does not exist, and any UI redemption-status write has nowhere to land. The good news is there is a working template in the same file: `isValidCashOutJob` already models a multi-step job with `walletTxHash`, terminal-state locking (`!(existing().step in ['done', 'failed'])`), and an `affectedKeys().hasOnly([...])` allowlist on update. An AGW wrap/unwrap job document should be built by copying that shape rather than inventing a new one — the burn tx hash, the per-asset release payout hashes, and the step machine all map directly onto it.

Two details to preserve when you do: the terminal-state lock must be present or redemption status can be rewritten after the fact, and the `ownerUid == request.auth.uid` binding must be in the validator or one user can write another's redemption record.

---

## 4. Testnet-to-Mainnet Environment Consistency

### `4.1` Strict chain ID & RPC isolation — **FAIL** (hard)

This is the most concrete defect the audit found, and it is the one most likely to cause an incident.

`.env.example` contains **no blockchain RPC variables at all** — no `BTC_RPC_URL`, `ETH_RPC_URL`, `SOL_RPC_URL`, `DOT_WS_URL`, `DOT_RPC_URL`, `COSMOS_REST_URL` or `ILP_CONNECTOR_URL`. It holds `GEMINI_API_KEY`, `APP_URL`, `VITE_API_BASE_URL`, `VITE_PARACHAIN_WS`, the Kraken and IBKR credentials, ngrok settings and Alpha Zone devnet values.

`multiChainRpcClient.ts` reads those unset names and **falls back to public mainnet endpoints**:

```
ethereum:   'https://ethereum-rpc.publicnode.com'   // chainId 1
bitcoin:    'https://mempool.space/api'             // mainnet
cosmos:     'https://cosmos-rest.publicnode.com'    // cosmoshub-4
polkadot:   'https://polkadot-rpc.publicnode.com'   // mainnet
solana:     'https://solana-rpc.publicnode.com'     // mainnet-beta
```

`DEFAULT_RPCS` in `AlphaGenesisWalletSigning.ts` defaults the same way — `ethereum: 'https://ethereum-rpc.publicnode.com'`, `bitcoinApi: 'https://mempool.space/api'`. There is no environment profile, no `NODE_ENV` branching, and no startup validation that the configured RPC matches the intended chain.

The consequence is precise: **a build intended for Sepolia with a missing `ETH_RPC_URL` silently talks to Ethereum mainnet.** The Sepolia entries exist in `DEFAULT_RPCS` (`sepolia`, `sepoliaFallback`) but nothing selects them automatically, and `readAlphaGenesisWrapperVault()` defaults `rpcUrl` to `DEFAULT_RPCS.sepolia` while the adapter module defaults to mainnet — two different defaults in two files.

**To close:** add an explicit `CHAIN_PROFILE` (or per-network env block) to `.env.example`, make every RPC read require its variable with no mainnet fallback, and assert the profile against `provider.getNetwork().chainId` at startup — failing closed, not falling back.

### `4.2` Contract bytecode & ABI parity — **PARTIAL**

Two ABI files exist and are easy to confuse: `AlphaGenesisWrapper.abi.json` (9.4 KB) is the **claims-model** contract, `AlphaGenesisWrapperBasket.abi.json` (21.7 KB) is the **basket** contract. The app imports the basket one, correctly.

Spot-checking the basket ABI against `AlphaGenesisWrapperBasket.sol` shows the surface matches: `getAssets`, `assets`, `lockedBalances`, `basketValueUsd`, `navPerShare`, `compositionBps`, `priceUsd18`, `previewWrap`, `previewUnwrap`, `wrapNative`, `wrapERC20`, `unwrap`, plus owner functions (`addAsset`, `setDepositsEnabled`, `setFeed`, `setFees`, `setTreasury`, `pause`, `unpause`, `accountStray`) and events. The `WRAPPER_ABI` hand-written in `AlphaGenesisWalletSigning.ts` is a subset of the same surface and is consistent with it.

What is missing is any *automated* parity check and any deployment parameter record. There is no build script, no `artifacts/` output, no bytecode file, and nothing recording testnet basket weights, fee basis points or pause-role assignment to compare against a planned mainnet config.

**To close:** add a compile step producing the ABI + bytecode together, and a deployment manifest per network recording `wrapFeeBps`, `unwrapFeeBps`, `treasury`, listed assets with their feeds and `maxStaleness`. Then the parity claim becomes checkable rather than inspected.

### `4.3` Signing & network guardrails — **PARTIAL**

EVM replay protection is present at the protocol level: `getEvmWallet()` wraps the derived key in a `JsonRpcProvider`, and ethers v6 signs with that provider's `chainId`, giving EIP-155 binding for free. Every EVM path — `sendEth`, `wrapNativeEth`, `wrapErc20Agw`, `unwrapAgw` — routes through it. Cosmos signing passes an explicit `prefix` to `DirectSecp256k1HdWallet` and derives `chain-id` from the connected node.

What is missing is an **app-level assertion**. `getEvmWallet(mnemonic, rpcUrl)` accepts any RPC URL and never compares the resulting `chainId` against an expected value. `readAlphaGenesisWrapperVault()` computes `isSepoliaTestnet` from the live chain, which is the right instinct, but it uses that flag only to *label* assets as test tokens — it never refuses to proceed.

Combined with `4.1`, the failure mode is concrete: a user who selects Sepolia, whose `ETH_RPC_URL` is unset, is pointed at a mainnet RPC and signs a **mainnet** wrap. EIP-155 makes that signature valid on mainnet rather than replayable across chains, which is arguably worse — nothing reverts, the transaction simply executes on the wrong network.

**To close:** pass an expected `chainId` into the signing entry points and `require(provider.getNetwork().chainId === expected)` before building any transaction. The check is cheap; the incident it prevents is not.

---

## Recommended order to close

1. **`4.1` — RPC isolation.** Highest blast radius, smallest change. Add the env profile, remove the mainnet fallbacks, validate at startup.
2. **`4.3` — chain-ID assertion at signing time.** Pairs with the above and closes the same incident path.
3. **`3.3` — Firestore redemption schema.** Copy `isValidCashOutJob`; no chain work required, unblocks redemption-status UI.
4. **`2.3` — coverage view + mint guard.** Add `coverageBps()` and an explicit check; settle the `accountStray` / `depositsEnabled` asymmetry.
5. **`1.1` / `1.2` / `4.2` — deployment manifest and reconciliation.** Commit addresses, build artefacts and per-network parameters, and add the tracked-vs-real holdings assertion.
6. **`3.2` — liquidity posture.** Decide whether a buffer is contractual or operational, and make the UI honest about a reverting redemption.

## Running the harness

`scripts/verify-agw-vault-backing.ts` turns the source-level verdicts above into live results against a deployment. It is read-only by construction — it never signs, never sends, never touches a mnemonic — and exits non-zero on a hard failure so it can gate CI.

```bash
npx tsx scripts/verify-agw-vault-backing.ts \
  --rpc https://ethereum-sepolia-rpc.publicnode.com \
  --wrapper 0xYourDeployedAddress \
  --holder  0xYourWallet \
  --expect-chain-id 11155111 \
  --wallet-chain sepolia
```

It checks: every listed asset resolves to real bytecode (`1.1`); tracked balances never exceed real contract holdings (`1.2`); decimals are in range (`1.3`); `basketValueUsd()` matches an independent per-asset recompute and coverage is ≥ 100% (`2.1`, `2.2`); the contract is not minting through a stale feed (`2.3`); a holder's full balance is actually payable (`3.1`) and so is the whole supply (`3.2`); the ABI exposes every function the app calls (`4.2`); and the RPC's live `chainId` matches the expected profile (`4.1`, `4.3`).

`--expect-chain-id` is what catches the `4.1` bug: run it against the intended Sepolia endpoint with `--expect-chain-id 11155111` and a mainnet fallback will fail loudly.
