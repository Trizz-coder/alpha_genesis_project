# Alpha Genesis Security Specification (Phase 0)

## 1. Data Invariants
1. **Owner-Only Isolation**: Every document under `/users/{userId}/private/profile`, `/users/{userId}/portfolios/{portfolioId}`, `/users/{userId}/orders/{orderId}`, and `/users/{userId}/cashoutJobs/{jobId}` belongs exclusively to the verified user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **PII Isolation**: User `email` and `displayName` exist solely in `/users/{userId}/private/profile` and are never readable or listable by any other user.
3. **Immutable Audit & Ownership Fields**: `uid` / `ownerUid` and `createdAt` must equal `request.auth.uid` and `request.time` at creation and must remain immutable on update. Trade orders under `/users/{userId}/orders/{orderId}` are append-only (`status == 'EXECUTED'`) and cannot be mutated after execution. Cash-out jobs under `/users/{userId}/cashoutJobs/{jobId}` enforce `isValidCashOutJob()`, keep `id`, `ownerUid`, `asset`, `amount`, `withdrawMethod`, `apiWithdrawal`, `quote`, `jobCreatedAt`, and `createdAt` immutable, disallow deletion, and lock updates once `step` reaches `done` or `failed`.
4. **Native Bounded Structures**: All portfolio collections (`pools`, `staking`, `collateral`, `debt`, `proposals`, `deployedAssets`, `activity`) and `cashoutJobs.receipts` are native Firestore lists strictly bounded by `.size()` limits to prevent storage exhaustion. Optional `assetNotes` is a native map whose keys are restricted to supported portfolio symbols (`BTC`, `ETH`, `SOL`, `DOT`, `ATOM`, `USDC`, `AGW`) with string values capped at 280 characters.
5. **Strict Key & Path Variable Hardening**: Every single-document `get`, `create`, `update`, and `delete` rule validates `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) and enforces `data.keys().hasAll(...) && data.keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Portfolio Read**: `get(/users/userA/portfolios/primary)` with `auth == null` -> DENIED.
2. **Unverified Email Write**: `set(/users/userA/private/profile, ...)` with `email_verified: false` -> DENIED.
3. **Cross-User Profile Spoof**: User B (`uid: "userB"`) attempts `get(/users/userA/private/profile)` -> DENIED.
4. **Identity Spoofing on Create**: User A attempts `set(/users/userA/portfolios/primary, { ownerUid: "userB", ... })` -> DENIED.
5. **Shadow Field Injection on Create**: User A includes `"isAdmin": true` in `/users/userA/private/profile` or `"evilKey": "x"` inside `assetNotes` -> DENIED via `hasOnly`.
6. **Shadow Field Injection on Update**: User A includes `"ownerUid": "userB"` or `"createdAt": <newTime>` on portfolio or cashoutJob update -> DENIED via `affectedKeys().hasOnly` + immutability check.
7. **Timestamp Forgery**: User A supplies a past `createdAt` or `updatedAt != request.time` -> DENIED.
8. **ID Poisoning**: User A writes to `/users/userA/orders/bad$id..with..slash` or 200-char ID -> DENIED via `isValidId`.
9. **String Size Exhaustion**: User A sends a 5KB `displayName` in `/users/userA/private/profile` or a >280-char note in `assetNotes.BTC` or >500-char `failure` -> DENIED via `size()` bounds.
10. **Array Exhaustion**: User A submits 200 items in `activity` or `receipts` list -> DENIED via `size() <= 50`.
11. **Mutation After Terminal State**: User A attempts `update` on `/users/userA/orders/ord-1` (`status: 'EXECUTED'`) or `/users/userA/cashoutJobs/cashout-1` (`step: 'done'` or `'failed'`) -> DENIED.
12. **Blanket List Query**: User B queries `/users/userA/orders` or `/users/userA/cashoutJobs` without owning `userA` -> DENIED (`allow list: if isVerifiedOwner(userId) && resource.data.ownerUid == request.auth.uid`).
