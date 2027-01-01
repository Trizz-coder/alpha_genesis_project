# Kraken Swing-Rotation Bot — Runbook

Owner-only bot that runs Travis's approved BTC/CAD swing rotation on his own
Kraken account from inside Alpha Genesis (Render). It replaces website
sign-in automation, which Kraken's human-verification/device-approval
checks kept blocking.

## Strategy (fixed in code, not configurable per-user)

- BTC/CAD spot only (`XXBTZCAD`), limit orders only, post-only (`oflags=post`).
- Sell half the BTC at +4% above the cycle baseline; buy back at −4% below
  the sell price with the proceeds; repeat. The other half stays in BTC.
- Existing balance only. No leverage, no other pairs, no deposits.
- **No withdrawal code paths exist.** The API key also has no withdraw
  permission, so funds cannot leave Kraken through this bot.
- Max order notional cap: 60 CAD by default.
- The bot adopts an existing resting BTC/CAD order (e.g. the website-placed
  limit sell at 76,544 CAD) instead of placing a duplicate. If a tracked
  order disappears without filling (cancelled/expired), the bot halts and
  waits for manual review rather than guessing.

## Keys

Create a Kraken API key (Kraken Pro → Settings → API → Spot trading API)
with exactly: Query Funds, Query open orders & trades, Query closed orders
& trades, Create & modify orders, Cancel & close orders.
**Off:** Withdraw, Deposit, Earn, Internal transfer, WebSocket.

Store in Render → alpha-genesis-env environment group only:

- `SWING_KRAKEN_API_KEY`
- `SWING_KRAKEN_API_SECRET` (the private key)

Never in chat, code, or the repo. These are separate from the cash-out
feature's `KRAKEN_API_KEY` / `KRAKEN_API_SECRET` rows — do not reuse or
overwrite those.

## Switches (Render env)

| Variable | Default | Meaning |
|---|---|---|
| `SWING_BOT_ENABLED` | `false` | Master switch. Off = no interval checks, no orders. |
| `SWING_BOT_DRY_RUN` | `true` | On = logs intended orders, places nothing. |
| `SWING_BOT_INTERVAL_MINUTES` | `15` | Check cadence while the app is awake. |
| `SWING_BOT_MAX_NOTIONAL_CAD` | `60` | Hard cap per order. |
| `SWING_BOT_SWING_PCT` | `4` | Swing size in percent. |
| `SWING_BOT_BASELINE_CAD` | `73600` | Initial cycle baseline. |

Note: Render's free tier sleeps after inactivity, so checks only run while
the app is awake. Resting limit orders on Kraken still fill on time; the
bot places the *next* order after a fill whenever it next wakes/checks.

## Dry-run verification (do this first)

1. Merge the PR; Render deploys. Keys already in Render.
2. Set `SWING_BOT_ENABLED=true`, leave `SWING_BOT_DRY_RUN=true`. Redeploy.
3. Sign in as owner and open `GET /api/swing-bot/status`, or
   `POST /api/swing-bot/run-once` for an immediate check.
4. Confirm status shows `keysConfigured: true`, the resting sell order
   adopted (stage `awaiting_sell_fill`), and Render logs show
   `[swing-bot] ...` lines with no orders placed.

## Going live

Set `SWING_BOT_DRY_RUN=false` (keep `SWING_BOT_ENABLED=true`), redeploy,
then watch the first tick in Render logs and `/api/swing-bot/status`.
Every action and error is logged with a `[swing-bot]` prefix; secrets are
never logged or returned.

## Kill switch

`POST /api/swing-bot/kill` (owner session or `x-owner-api-token` header)
halts the cycle immediately. It does **not** cancel resting Kraken orders —
cancel those manually on Kraken if wanted. `POST /api/swing-bot/resume`
clears the halt; the next tick re-reads Kraken and adopts any resting
order before considering a new one. Fastest hard stop: set
`SWING_BOT_ENABLED=false` in Render, or delete the API key in Kraken.

## Risks

- A leaked trade-only key cannot withdraw, but could place bad trades.
  Keep it only in Render; delete/rotate it in Kraken if in doubt.
- The rotation only profits if price actually swings ±4%; it can sit idle
  for days/weeks, and after a sell, price may never dip back to the
  buy-back level (cash + half BTC held; decision to reset is manual).
- Fees (~0.40% maker) apply per fill; each full cycle nets roughly
  $1.50–$1.80 at the current ~$99 balance. This is not rent money.
- State persists in Postgres (`alpha_swing_bot_state`) when available,
  else memory (reset on restart; the bot re-adopts resting orders, so a
  reset cannot duplicate an order).
