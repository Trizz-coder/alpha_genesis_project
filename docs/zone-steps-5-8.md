# Alpha Genesis Zone — Steps 5–8

Steps 1–4 are done (chain built, HTLC tested, devnet blocks Dec 2 2026,
IBC channel-0 open, 1000stake round trip reconciled). Steps 5–8 are **not**
done until the live status in the app (`GET /api/zone/status` → `steps`)
shows evidence. Testnet only — mainnet last. `stake` here is devnet test
token, not real money.

## Step 6 first (so the hop address exists)
In Render Dashboard → Environment Groups → `alpha-genesis-env` add rows
(name left, value right; values never in chat/code):
- `ALPHA_ZONE_MNEMONIC` — hop wallet mnemonic. Render only.
- `ALPHA_ZONE_COUNTERPARTY_ADDRESS` — recipient `alpha1...` on counterparty.
- `ALPHA_ZONE_RPC_URL` — https public RPC for the zone (see Step 8).
- Optional: `ALPHA_ZONE_COUNTERPARTY_RPC_URL`, `ALPHA_ZONE_HOP_ADDRESS`
  (funding target before mnemonic is set), `ALPHA_ZONE_MIN_HOP_BALANCE`
  (default `1000`), `ALPHA_ZONE_PUBLIC_RPC_URL`.

The app derives and shows the hop `alpha1...` address (address only, never
the mnemonic) and validates config as booleans.

## Step 5 — Fund the hop wallet
Send at least **1000stake** (or `ALPHA_ZONE_MIN_HOP_BALANCE`) from a funded
devnet key to the hop address shown in the app, e.g. on the chain machine:
`alphagenesiszoned tx bank send <funded-key> <hop-alpha1-address> 1000stake --chain-id alphagenesiszone --keyring-backend test -y`
Then check status: Step 5 turns done only when the server reads that balance
over a live RPC. Only Travis can do this — it needs his chain/keys.

## Step 7 — One full IBC packet test
1. In the app (Interledger/Zone screen) click **Dry-run** — sends nothing,
   lists every blocker.
2. Sign in as Owner (Travis), then **Send** (capped at 10000stake; the live
   endpoint rejects non-owners).
3. On success, record the tx hash in Render as `ALPHA_ZONE_IBC_TEST_TX_HASH`
   so Step 7 shows done with evidence. Relayer (Hermes) must be running for
   the packet to land on the counterparty; verify voucher balance there.

## Step 8 — Public testnet RPC
Expose Tendermint RPC (port 26657) at a stable **https** URL (VPS/reverse
proxy or tunnel), set `ALPHA_ZONE_PUBLIC_RPC_URL` (and `ALPHA_ZONE_RPC_URL`)
in Render. Step 8 is done only when `/status` answers publicly with network
`alphagenesiszone` and advancing height. Do not expose validator keys or
unsafe RPC; testnet only.
