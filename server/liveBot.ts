import crypto from 'crypto';
import type express from 'express';
import { accountsDatabaseConfigured, getAlphaDbPool, sessionFromRequest } from './alphaAuth.ts';
import { KrakenClient } from './alphaGenesisCashOutConverter.ts';

// Alpha Genesis live-money Kraken trading bot (Travis's own account only).
//
// Travis's exact confirmed limits (Jan 1, 2027 say-back): $30 CAD bankroll
// cap, $10 CAD max per trade, 10 trades max per day, bot stops itself at
// $3 CAD daily loss, BTC/CAD only, limit orders only, no margin, no
// withdrawals, kill switch in app, SMA/RSI signals, live only after Travis
// unlocks Gate 3 himself. Default state OFF (armed-but-off). Nothing here
// enables itself; enabling requires the owner session/token, the Gate 3
// live flag, and a confirm payload restating the exact limits.
//
// Strategy rule (stated verbatim in the UI, no profit promise):
//   Hourly BTC/CAD candles. BUY up to $10 when RSI(14) < 35 and price is
//   above SMA(20). SELL bot-bought BTC only when RSI(14) > 65, or price is
//   +2% above the bot's average entry, or -1.5% below it.
// The bot only ever sells BTC it bought itself (tracked separately); it
// never touches Travis's existing BTC or his open 0.00067 BTC limit sell
// at 76,544 CAD, and it only ever cancels its own order ids.
//
// Honest limit: Render's free tier sleeps when idle, so the 5-minute loop
// only runs while the service is awake. State persists in Postgres
// (alpha_live_bot_state) with a labelled in-memory fallback.

export const LIVE_BOT_LIMITS = {
  bankrollCad: 30,
  perTradeCad: 10,
  maxTradesPerDay: 10,
  dailyLossStopCad: 3,
} as const;

const PAIR = 'XXBTZCAD';
const TICK_MS = 5 * 60_000;
const STALE_ORDER_MS = 60 * 60_000;
const DUST_BTC = 0.00002;

interface BotOpenOrder {
  txid: string;
  side: 'buy' | 'sell';
  volume: number;
  price: number;
  placedAt: string;
  day: string;
}
interface BotDay { trades: number; pnlCad: number }
interface BotLogLine { at: string; msg: string }
interface BotState {
  enabled: boolean;
  killed: boolean;
  botBtc: number;
  botCostCad: number; // cost basis (incl. fees) of botBtc
  netSpentCad: number; // buys (cost+fees) minus sell proceeds (net of fees)
  openOrder: BotOpenOrder | null;
  days: Record<string, BotDay>;
  log: BotLogLine[];
  lastTickAt: string | null;
  lastSignal: string | null;
  persisted: boolean;
}

const freshState = (): BotState => ({
  enabled: false,
  killed: false,
  botBtc: 0,
  botCostCad: 0,
  netSpentCad: 0,
  openOrder: null,
  days: {},
  log: [],
  lastTickAt: null,
  lastSignal: null,
  persisted: false,
});

let state: BotState = freshState();
let loaded = false;
let ticking = false;

function winnipegDay(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Winnipeg', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}
function dayOf(s: BotState, day = winnipegDay()): BotDay {
  if (!s.days[day]) s.days[day] = { trades: 0, pnlCad: 0 };
  return s.days[day];
}
function logLine(msg: string): void {
  state.log = [{ at: new Date().toISOString(), msg }, ...state.log].slice(0, 100);
}

async function loadState(): Promise<void> {
  if (loaded) return;
  loaded = true;
  if (!accountsDatabaseConfigured()) return;
  try {
    const pool = getAlphaDbPool();
    if (!pool) return;
    await pool.query(
      `CREATE TABLE IF NOT EXISTS alpha_live_bot_state (
         id INT PRIMARY KEY, state JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
    );
    const { rows } = await pool.query('SELECT state FROM alpha_live_bot_state WHERE id = 1');
    if (rows[0]?.state) {
      state = { ...freshState(), ...(rows[0].state as BotState), persisted: true };
    } else {
      state.persisted = true;
      await saveState();
    }
  } catch {
    state.persisted = false; // in-memory fallback, labelled in status
  }
}
async function saveState(): Promise<void> {
  if (!accountsDatabaseConfigured()) { state.persisted = false; return; }
  try {
    const pool = getAlphaDbPool();
    if (!pool) { state.persisted = false; return; }
    await pool.query(
      `CREATE TABLE IF NOT EXISTS alpha_live_bot_state (
         id INT PRIMARY KEY, state JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
    );
    await pool.query(
      `INSERT INTO alpha_live_bot_state (id, state, updated_at) VALUES (1, $1::jsonb, now())
       ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
      [JSON.stringify({ ...state, persisted: true })],
    );
    state.persisted = true;
  } catch {
    state.persisted = false;
  }
}

function isOwnerRequest(req: express.Request): boolean {
  const session = sessionFromRequest(req);
  if (session?.role === 'owner') return true;
  const expected = process.env.OWNER_API_TOKEN?.trim() || '';
  const given = String(req.headers['x-owner-api-token'] || '');
  return Boolean(expected && given && given.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected)));
}
function krakenKeys(): { apiKey: string; apiSecret: string } | null {
  const apiKey = process.env.KRAKEN_API_KEY?.trim() || '';
  const apiSecret = process.env.KRAKEN_API_SECRET?.trim() || '';
  return apiKey && apiSecret ? { apiKey, apiSecret } : null;
}

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}
function rsi(values: number[], period = 14): number | null {
  if (values.length < period + 1) return null;
  let gains = 0; let losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff; else losses -= diff;
  }
  if (losses === 0) return 100;
  const rs = gains / period / (losses / period);
  return 100 - 100 / (1 + rs);
}

async function fetchCloses(): Promise<number[]> {
  const res = await fetch(`https://api.kraken.com/0/public/OHLC?pair=${PAIR}&interval=60`);
  if (!res.ok) throw new Error(`Kraken OHLC HTTP ${res.status}`);
  const data = (await res.json()) as { error?: string[]; result?: Record<string, unknown> };
  if (data.error?.length) throw new Error(`Kraken OHLC: ${data.error.join(', ')}`);
  const rows = (data.result?.[PAIR] ?? []) as Array<[number, string, string, string, string, string, string, number]>;
  return rows.map((r) => Number(r[4])).filter((n) => Number.isFinite(n) && n > 0);
}

// Apply a finished bot order's fill to bot accounting exactly once.
function applyFill(order: BotOpenOrder, volExec: number, cost: number, fee: number): void {
  if (volExec <= 0) { logLine(`Bot ${order.side} order ${order.txid} closed with no fill.`); return; }
  if (order.side === 'buy') {
    const total = cost + fee;
    state.botBtc += volExec;
    state.botCostCad += total;
    state.netSpentCad += total;
    logLine(`Bot BUY filled: ${volExec.toFixed(8)} BTC for ${total.toFixed(2)} CAD (incl. ${fee.toFixed(4)} fee). Bot BTC now ${state.botBtc.toFixed(8)}.`);
  } else {
    const proceeds = cost - fee;
    const basis = state.botBtc > 0 ? state.botCostCad * Math.min(1, volExec / state.botBtc) : 0;
    const pnl = proceeds - basis;
    dayOf(state).pnlCad += pnl;
    state.botCostCad = Math.max(0, state.botCostCad - basis);
    state.botBtc = Math.max(0, state.botBtc - volExec);
    if (state.botBtc < DUST_BTC) { state.botBtc = 0; state.botCostCad = 0; }
    state.netSpentCad -= proceeds;
    logLine(`Bot SELL filled: ${volExec.toFixed(8)} BTC for ${proceeds.toFixed(2)} CAD net, realized P&L ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} CAD.`);
  }
}

async function reconcileOpenOrder(client: KrakenClient): Promise<boolean> {
  const order = state.openOrder;
  if (!order) return false;
  const info = await client.getOrder(order.txid);
  if (info.status === 'closed' || info.status === 'canceled' || info.status === 'expired') {
    applyFill(order, info.volExec, info.cost, info.fee);
    state.openOrder = null;
    await saveState();
    return false;
  }
  const ageMs = Date.now() - new Date(order.placedAt).getTime();
  if (ageMs > STALE_ORDER_MS) {
    // Cancel only the bot's own order id, then account any partial fill.
    try {
      await client.privateCall('/0/private/CancelOrder', { txid: order.txid });
      const after = await client.getOrder(order.txid);
      applyFill(order, after.volExec, after.cost, after.fee);
      logLine(`Cancelled stale bot ${order.side} order ${order.txid} after 60 min.`);
    } catch (err) {
      logLine(`Stale bot order cancel failed: ${err instanceof Error ? err.message : 'unknown error'}`);
      return true; // still open; do not stack another order
    }
    state.openOrder = null;
    await saveState();
    return false;
  }
  return true; // one open bot order at a time
}

async function botTick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await loadState();
    if (!state.enabled || state.killed) return;
    state.lastTickAt = new Date().toISOString();
    const today = dayOf(state);
    if (today.pnlCad <= -LIVE_BOT_LIMITS.dailyLossStopCad) {
      state.enabled = false;
      logLine(`Daily loss stop hit (${today.pnlCad.toFixed(2)} CAD). Bot auto-disabled for today.`);
      await saveState();
      return;
    }
    const keys = krakenKeys();
    if (!keys) { logLine('Tick skipped: Kraken keys not configured in Render env.'); await saveState(); return; }
    const client = new KrakenClient(keys);

    if (await reconcileOpenOrder(client)) { await saveState(); return; }
    if (today.trades >= LIVE_BOT_LIMITS.maxTradesPerDay) {
      state.lastSignal = `Daily trade cap reached (${today.trades}/${LIVE_BOT_LIMITS.maxTradesPerDay}).`;
      await saveState();
      return;
    }

    const closes = await fetchCloses();
    const price = closes[closes.length - 1];
    const sma20 = sma(closes, 20);
    const rsi14 = rsi(closes, 14);
    if (!price || sma20 === null || rsi14 === null) {
      state.lastSignal = 'Not enough hourly candles for SMA20/RSI14 yet.';
      await saveState();
      return;
    }
    state.lastSignal = `BTC/CAD ${price.toFixed(1)} · SMA20 ${sma20.toFixed(1)} · RSI14 ${rsi14.toFixed(1)}`;

    const placeLimit = async (side: 'buy' | 'sell', volume: number, limitPrice: number): Promise<void> => {
      const vol = Math.floor(volume * 1e8) / 1e8;
      if (vol <= 0) throw new Error('volume rounds to zero');
      const result = await client.privateCall<{ txid?: string[] }>('/0/private/AddOrder', {
        pair: PAIR, type: side, ordertype: 'limit',
        price: limitPrice.toFixed(1), volume: vol.toFixed(8), oflags: 'post',
      });
      const txid = result.txid?.[0];
      if (!txid) throw new Error('Kraken did not return an order id');
      state.openOrder = { txid, side, volume: vol, price: limitPrice, placedAt: new Date().toISOString(), day: winnipegDay() };
      dayOf(state).trades += 1;
      logLine(`Bot ${side.toUpperCase()} limit placed: ${vol.toFixed(8)} BTC @ ${limitPrice.toFixed(1)} CAD (order ${txid}). Trade ${dayOf(state).trades}/${LIVE_BOT_LIMITS.maxTradesPerDay} today.`);
    };

    if (state.botBtc >= DUST_BTC) {
      const entry = state.botCostCad / state.botBtc;
      const shouldSell = rsi14 > 65 || price >= entry * 1.02 || price <= entry * 0.985;
      if (!shouldSell) { await saveState(); return; }
      const volume = Math.min(state.botBtc, LIVE_BOT_LIMITS.perTradeCad / price);
      await placeLimit('sell', volume, price * 0.999);
      await saveState();
      return;
    }

    const shouldBuy = rsi14 < 35 && price > sma20;
    if (!shouldBuy) { await saveState(); return; }
    const bankrollRoom = LIVE_BOT_LIMITS.bankrollCad - state.netSpentCad;
    if (bankrollRoom < 5) {
      logLine(`Buy signal skipped: bankroll room ${bankrollRoom.toFixed(2)} CAD under the $30 cap.`);
      await saveState();
      return;
    }
    const balances = await client.getBalances();
    const cad = Number(balances.ZCAD ?? balances.CAD ?? 0);
    const notional = Math.min(LIVE_BOT_LIMITS.perTradeCad, bankrollRoom, cad * 0.99);
    if (notional < 5) {
      logLine(`Buy signal skipped: only ${cad.toFixed(2)} CAD available in Kraken (need about $5+). Deposit CAD or wait for sells.`);
      await saveState();
      return;
    }
    await placeLimit('buy', notional / price, price * 0.999);
    await saveState();
  } catch (err) {
    logLine(`Tick error: ${err instanceof Error ? err.message : 'unknown error'}`);
    await saveState().catch(() => undefined);
  } finally {
    ticking = false;
  }
}

function statusPayload() {
  const today = dayOf(state);
  return {
    ok: true,
    enabled: state.enabled,
    killed: state.killed,
    limits: LIVE_BOT_LIMITS,
    strategy:
      'Hourly BTC/CAD: BUY up to $10 when RSI(14) < 35 and price above SMA(20). ' +
      'SELL bot-bought BTC only when RSI(14) > 65, or +2% above bot entry, or -1.5% below it. ' +
      'Limit (post-only) orders only. No profit promise; strategy unproven live.',
    botBtc: state.botBtc,
    botCostCad: state.botCostCad,
    netSpentCad: state.netSpentCad,
    openOrder: state.openOrder,
    today: { day: winnipegDay(), trades: today.trades, pnlCad: today.pnlCad },
    lastTickAt: state.lastTickAt,
    lastSignal: state.lastSignal,
    persisted: state.persisted,
    krakenConfigured: Boolean(krakenKeys()),
    log: state.log.slice(0, 20),
  };
}

export function registerLiveBotRoutes(app: express.Express): void {
  void loadState();
  const timer = setInterval(() => { void botTick(); }, TICK_MS);
  timer.unref?.();

  app.get('/api/kraken/live-bot/status', async (req, res) => {
    if (!isOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only: sign in as Travis (Owner) to see the live bot.' });
      return;
    }
    await loadState();
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload());
  });

  app.get('/api/kraken/live-bot/log', async (req, res) => {
    if (!isOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only.' });
      return;
    }
    await loadState();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, log: state.log });
  });

  app.post('/api/kraken/live-bot/enable', async (req, res) => {
    if (!isOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only: sign in as Travis (Owner) to enable the live bot.' });
      return;
    }
    const body = (req.body ?? {}) as {
      liveEnabledByOwner?: unknown;
      confirmLimits?: { bankrollCad?: unknown; perTradeCad?: unknown; maxTradesPerDay?: unknown; dailyLossStopCad?: unknown };
    };
    if (body.liveEnabledByOwner !== true) {
      res.status(403).json({
        ok: false, gate3Off: true,
        error: 'Gate 3 is OFF. Turn ON the Owner Live-Trading Switch (Real-Money Gates panel, "Enable Live Kraken Cash-Out") first, then enable the bot.',
      });
      return;
    }
    const c = body.confirmLimits ?? {};
    if (
      Number(c.bankrollCad) !== LIVE_BOT_LIMITS.bankrollCad ||
      Number(c.perTradeCad) !== LIVE_BOT_LIMITS.perTradeCad ||
      Number(c.maxTradesPerDay) !== LIVE_BOT_LIMITS.maxTradesPerDay ||
      Number(c.dailyLossStopCad) !== LIVE_BOT_LIMITS.dailyLossStopCad
    ) {
      res.status(400).json({
        ok: false,
        error: 'Confirm payload must restate the exact hard-coded limits: $30 bankroll cap, $10 per trade, 10 trades/day, $3 daily loss stop.',
      });
      return;
    }
    await loadState();
    const today = dayOf(state);
    if (today.pnlCad <= -LIVE_BOT_LIMITS.dailyLossStopCad) {
      res.status(409).json({ ok: false, error: `Daily loss stop already hit today (${today.pnlCad.toFixed(2)} CAD). Bot stays off until tomorrow (Winnipeg).` });
      return;
    }
    state.enabled = true;
    state.killed = false;
    logLine('Live bot ENABLED by owner with limits $30 cap / $10 per trade / 10 per day / $3 daily stop.');
    await saveState();
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload());
    void botTick();
  });

  const disable = async (req: express.Request, res: express.Response, kill: boolean) => {
    if (!isOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only.' });
      return;
    }
    await loadState();
    state.enabled = false;
    if (kill) state.killed = true;
    logLine(kill ? 'KILL SWITCH hit by owner. Bot off.' : 'Live bot disabled by owner.');
    // Best-effort cancel of the bot's own open order only.
    if (state.openOrder) {
      const keys = krakenKeys();
      if (keys) {
        try {
          const client = new KrakenClient(keys);
          const order = state.openOrder;
          await client.privateCall('/0/private/CancelOrder', { txid: order.txid });
          const after = await client.getOrder(order.txid);
          applyFill(order, after.volExec, after.cost, after.fee);
          state.openOrder = null;
          logLine(`Cancelled bot order ${order.txid} on ${kill ? 'kill' : 'disable'}.`);
        } catch (err) {
          logLine(`Bot order cancel on ${kill ? 'kill' : 'disable'} failed: ${err instanceof Error ? err.message : 'unknown error'} (order ${state.openOrder.txid} may still be open on Kraken).`);
        }
      }
    }
    await saveState();
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload());
  };

  app.post('/api/kraken/live-bot/disable', (req, res) => { void disable(req, res, false); });
  app.post('/api/kraken/live-bot/kill', (req, res) => { void disable(req, res, true); });
}
