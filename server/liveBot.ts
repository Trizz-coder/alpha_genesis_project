import crypto from 'crypto';
import type express from 'express';
import { accountsDatabaseConfigured, getAlphaDbPool, sessionFromRequest } from './alphaAuth.ts';
import { KrakenClient } from './alphaGenesisCashOutConverter.ts';
import { getVaultKrakenKeys, isOperatorEmail, operatorSessionFromRequest } from './operatorKraken.ts';
import {
  OPERATOR_BOT_DEFAULT_LIMITS,
  OPERATOR_BOT_LIMIT_CEILINGS,
  botAccessDecision,
  validateOperatorLimits,
  type BotLimits,
} from './botAccess.ts';

export {
  OPERATOR_BOT_DEFAULT_LIMITS,
  OPERATOR_BOT_LIMIT_CEILINGS,
  botAccessDecision,
  validateOperatorLimits,
  type BotLimits,
};
import {
  NET_EXIT_THRESHOLD,
  orchestrateSevenAlgos,
  pairSpreadZScore,
  regimeWeightsTable,
  type Orchestration,
} from './sevenAlgoOrchestrator.ts';
import type { Candle } from '../src/engine/unifiedSevenAlgoEngine.ts';

// Alpha Genesis live-money Kraken trading bot — per-user instances.
// Travis's instance trades his Kraken (env keys, fixed $30/$10/10/$3).
// Each Root Operator instance trades ONLY that operator's own Kraken
// (vault keys), own limits under hard ceilings, own persisted Gate 3
// flag, own kill switch. Identity comes from the session only, never
// from a request parameter, so cross-access between bots is impossible.
//
// Travis's exact confirmed limits (Jan 1, 2027 say-back): $30 CAD bankroll
// cap, $10 CAD max per trade, 10 trades max per day, bot stops itself at
// $3 CAD daily loss, BTC/CAD only, limit orders only, no margin, no
// withdrawals, kill switch in app, SMA/RSI signals, live only after Travis
// unlocks Gate 3 himself. Default state OFF (armed-but-off). Nothing here
// enables itself; enabling requires the owner session/token, the Gate 3
// live flag, and a confirm payload restating the exact limits.
//
// Strategy rule, ALL 7 ALGORITHMS ORCHESTRATED, BOTH WAYS (stated verbatim
// in the UI, no profit promise): every tick all 7 algos (Trend, Mean
// Reversion, Momentum, Volatility Breakout, Stat Arb/Pairs signal-only,
// Grid signal-only, VWAP/TWAP ATR-risk-only) vote on hourly BTC/CAD; the
// regime (TREND/MEAN_REVERT/HIGH_VOL_BREAKOUT/LOW_VOL_RANGE) weights the
// votes and they net into ONE score. |net| < 0.25 = NO TRADE.
//   BUY-LOW side: net score >= +0.25 (and RSI < 70 guard) BUYs up to $10.
//   SELL that bot-bought BTC when net score <= -0.25, or price is +2%
//   above entry, or ATR-scaled stop (1.5x hourly ATR, clamped 1%-2.5%)
//   below it.
//   SELL-HIGH side: net score <= -0.25 (and RSI > 30 guard) SELLs up to
//   $10 of a bot-allocated slice of AVAILABLE BTC (total minus open-order
//   holds, minus bot-bought). BUY back when net >= +0.25, or -2% below
//   avg sell, or ATR-scaled stop above it. Bought-back BTC returns to
//   Travis's holdings; CAD difference is realized P&L.
// Pairs/grid never place their own orders; VWAP/TWAP only sizes the stop.
// Bankroll accounting (never double-counted): exposure = net CAD spent on
// the buy-low side + CAD value of the allocated sell slice at allocation
// + allocation-value basis of BTC sold and awaiting buy-back. Exposure
// must stay within the $30 cap; a new leg only starts with >= $5 room.
// The bot never sells beyond its allocated slice plus bot-bought BTC, never
// touches Travis's open 0.00067 BTC limit sell at 76,544 CAD (that BTC is
// held by his order and excluded from available), and only ever cancels
// its own order ids.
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

type BotOrderPurpose = 'buyLow' | 'sellBotBought' | 'sellHigh' | 'buyBack';
interface BotOpenOrder {
  txid: string;
  side: 'buy' | 'sell';
  purpose?: BotOrderPurpose; // absent on pre-both-ways orders; inferred from side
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
  limits: BotLimits;
  gate3Enabled: boolean; // operator's own persisted live switch; Travis uses his Gate 3 flag
  vaultConnected: boolean; // operator only: vault keys present at last check
  botBtc: number;
  botCostCad: number; // cost basis (incl. fees) of botBtc
  netSpentCad: number; // buy-low buys (cost+fees) minus their sell proceeds
  allocBtc: number; // allocated sell-high slice, not yet sold
  allocCostCad: number; // CAD value of allocBtc at allocation time
  soldBtc: number; // BTC sold high, awaiting buy-back
  soldProceedsCad: number; // net CAD proceeds held for buy-back
  soldGrossCad: number; // gross CAD (pre-fee) of soldBtc, for avg sell price
  soldBasisCad: number; // allocation-value basis of soldBtc
  openOrder: BotOpenOrder | null;
  days: Record<string, BotDay>;
  log: BotLogLine[];
  lastTickAt: string | null;
  lastSignal: string | null;
  lastOrchestration: Orchestration | null;
  persisted: boolean;
}

const freshState = (limits: BotLimits = { ...LIVE_BOT_LIMITS }): BotState => ({
  enabled: false,
  killed: false,
  limits: { ...limits },
  gate3Enabled: false,
  vaultConnected: false,
  botBtc: 0,
  botCostCad: 0,
  netSpentCad: 0,
  allocBtc: 0,
  allocCostCad: 0,
  soldBtc: 0,
  soldProceedsCad: 0,
  soldGrossCad: 0,
  soldBasisCad: 0,
  openOrder: null,
  days: {},
  log: [],
  lastTickAt: null,
  lastSignal: null,
  lastOrchestration: null,
  persisted: false,
});

interface BotInstance {
  key: string; // 'travis' or operator email
  kind: 'travis' | 'operator';
  email: string | null;
  state: BotState;
  loaded: boolean;
  ticking: boolean;
}
const travisBot: BotInstance = {
  key: 'travis', kind: 'travis', email: null,
  state: freshState(), loaded: false, ticking: false,
};
const operatorBots = new Map<string, BotInstance>();
function operatorBot(emailRaw: string): BotInstance {
  const email = emailRaw.trim().toLowerCase();
  let inst = operatorBots.get(email);
  if (!inst) {
    inst = {
      key: email, kind: 'operator', email,
      state: freshState(OPERATOR_BOT_DEFAULT_LIMITS), loaded: false, ticking: false,
    };
    operatorBots.set(email, inst);
  }
  return inst;
}
function limitsOf(inst: BotInstance): BotLimits {
  return inst.kind === 'travis' ? LIVE_BOT_LIMITS : inst.state.limits;
}

function winnipegDay(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Winnipeg', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}
function dayOf(s: BotState, day = winnipegDay()): BotDay {
  if (!s.days[day]) s.days[day] = { trades: 0, pnlCad: 0 };
  return s.days[day];
}
function logLine(inst: BotInstance, msg: string): void {
  inst.state.log = [{ at: new Date().toISOString(), msg }, ...inst.state.log].slice(0, 100);
}
// Total bankroll exposure across BOTH sides; capped at $30. See header.
function exposureCad(inst: BotInstance): number {
  return inst.state.netSpentCad + inst.state.allocCostCad + inst.state.soldBasisCad;
}
function orderPurpose(order: BotOpenOrder): BotOrderPurpose {
  return order.purpose ?? (order.side === 'buy' ? 'buyLow' : 'sellBotBought');
}

async function ensureBotTables(pool: NonNullable<ReturnType<typeof getAlphaDbPool>>): Promise<void> {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS alpha_live_bot_state (
       id INT PRIMARY KEY, state JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  );
  await pool.query(
    `CREATE TABLE IF NOT EXISTS alpha_operator_live_bot_state (
       email TEXT PRIMARY KEY, state JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  );
}

async function loadState(inst: BotInstance): Promise<void> {
  if (inst.loaded) return;
  inst.loaded = true;
  if (!accountsDatabaseConfigured()) return;
  try {
    const pool = getAlphaDbPool();
    if (!pool) return;
    await ensureBotTables(pool);
    const { rows } = inst.kind === 'travis'
      ? await pool.query('SELECT state FROM alpha_live_bot_state WHERE id = 1')
      : await pool.query('SELECT state FROM alpha_operator_live_bot_state WHERE email = $1', [inst.email]);
    if (rows[0]?.state) {
      inst.state = { ...freshState(limitsOf(inst)), ...(rows[0].state as BotState), persisted: true };
      if (inst.kind === 'travis') inst.state.limits = { ...LIVE_BOT_LIMITS };
      if (inst.kind === 'operator') {
        // Never trust persisted limits beyond today's ceilings.
        const err = validateOperatorLimits(inst.state.limits);
        if (err) inst.state.limits = { ...OPERATOR_BOT_DEFAULT_LIMITS };
      }
    } else {
      inst.state.persisted = true;
      await saveState(inst);
    }
  } catch {
    inst.state.persisted = false; // in-memory fallback, labelled in status
  }
}
async function saveState(inst: BotInstance): Promise<void> {
  if (!accountsDatabaseConfigured()) { inst.state.persisted = false; return; }
  try {
    const pool = getAlphaDbPool();
    if (!pool) { inst.state.persisted = false; return; }
    await ensureBotTables(pool);
    if (inst.kind === 'travis') {
      await pool.query(
        `INSERT INTO alpha_live_bot_state (id, state, updated_at) VALUES (1, $1::jsonb, now())
         ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
        [JSON.stringify({ ...inst.state, persisted: true })],
      );
    } else {
      await pool.query(
        `INSERT INTO alpha_operator_live_bot_state (email, state, updated_at) VALUES ($1, $2::jsonb, now())
         ON CONFLICT (email) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
        [inst.email, JSON.stringify({ ...inst.state, persisted: true })],
      );
    }
    inst.state.persisted = true;
  } catch {
    inst.state.persisted = false;
  }
}

/** Load every persisted operator bot so enabled ones tick after restart. */
async function loadOperatorBots(): Promise<void> {
  if (!accountsDatabaseConfigured()) return;
  try {
    const pool = getAlphaDbPool();
    if (!pool) return;
    await ensureBotTables(pool);
    const { rows } = await pool.query<{ email: string }>(
      'SELECT email FROM alpha_operator_live_bot_state',
    );
    for (const row of rows) {
      if (isOperatorEmail(row.email)) await loadState(operatorBot(row.email));
    }
  } catch {
    // Operator bots load lazily on their next status call instead.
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
function travisKrakenKeys(): { apiKey: string; apiSecret: string } | null {
  const apiKey = process.env.KRAKEN_API_KEY?.trim() || '';
  const apiSecret = process.env.KRAKEN_API_SECRET?.trim() || '';
  return apiKey && apiSecret ? { apiKey, apiSecret } : null;
}
/** Keys for one instance only: Travis env keys, or that operator's vault. */
async function krakenKeysFor(inst: BotInstance): Promise<{ apiKey: string; apiSecret: string } | null> {
  if (inst.kind === 'travis') return travisKrakenKeys();
  return inst.email ? getVaultKrakenKeys(inst.email) : null;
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

async function fetchCandles(pair: string): Promise<Candle[]> {
  const res = await fetch(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=60`);
  if (!res.ok) throw new Error(`Kraken OHLC HTTP ${res.status}`);
  const data = (await res.json()) as { error?: string[]; result?: Record<string, unknown> };
  if (data.error?.length) throw new Error(`Kraken OHLC: ${data.error.join(', ')}`);
  const rows = (data.result?.[pair] ?? []) as Array<[number, string, string, string, string, string, string, number]>;
  return rows
    .map((r) => ({
      timestampMs: Number(r[0]) * 1000,
      open: Number(r[1]), high: Number(r[2]), low: Number(r[3]),
      close: Number(r[4]), volume: Number(r[6]),
    }))
    .filter((c) => [c.open, c.high, c.low, c.close].every((n) => Number.isFinite(n) && n > 0));
}

// Apply a finished bot order's fill to bot accounting exactly once.
function applyFill(inst: BotInstance, order: BotOpenOrder, volExec: number, cost: number, fee: number): void {
  if (volExec <= 0) { logLine(inst, `Bot ${order.side} order ${order.txid} closed with no fill.`); return; }
  const purpose = orderPurpose(order);
  if (purpose === 'buyLow') {
    const total = cost + fee;
    inst.state.botBtc += volExec;
    inst.state.botCostCad += total;
    inst.state.netSpentCad += total;
    logLine(inst, `Bot BUY-LOW filled: ${volExec.toFixed(8)} BTC for ${total.toFixed(2)} CAD (incl. ${fee.toFixed(4)} fee). Bot BTC now ${inst.state.botBtc.toFixed(8)}.`);
  } else if (purpose === 'sellBotBought') {
    const proceeds = cost - fee;
    const basis = inst.state.botBtc > 0 ? inst.state.botCostCad * Math.min(1, volExec / inst.state.botBtc) : 0;
    const pnl = proceeds - basis;
    dayOf(inst.state).pnlCad += pnl;
    inst.state.botCostCad = Math.max(0, inst.state.botCostCad - basis);
    inst.state.botBtc = Math.max(0, inst.state.botBtc - volExec);
    if (inst.state.botBtc < DUST_BTC) { inst.state.botBtc = 0; inst.state.botCostCad = 0; }
    inst.state.netSpentCad -= proceeds;
    logLine(inst, `Bot SELL (bot-bought) filled: ${volExec.toFixed(8)} BTC for ${proceeds.toFixed(2)} CAD net, realized P&L ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} CAD.`);
  } else if (purpose === 'sellHigh') {
    const proceeds = cost - fee;
    const frac = inst.state.allocBtc > 0 ? Math.min(1, volExec / inst.state.allocBtc) : 0;
    const basis = inst.state.allocCostCad * frac;
    inst.state.allocCostCad = Math.max(0, inst.state.allocCostCad - basis);
    inst.state.allocBtc = Math.max(0, inst.state.allocBtc - volExec);
    if (inst.state.allocBtc < DUST_BTC) { inst.state.allocBtc = 0; inst.state.allocCostCad = 0; }
    inst.state.soldBtc += volExec;
    inst.state.soldProceedsCad += proceeds;
    inst.state.soldGrossCad += cost;
    inst.state.soldBasisCad += basis;
    logLine(inst, `Bot SELL-HIGH filled: ${volExec.toFixed(8)} BTC for ${proceeds.toFixed(2)} CAD net (avg sell ${(cost / volExec).toFixed(1)}). Awaiting buy-back; bot CAD proceeds held ${inst.state.soldProceedsCad.toFixed(2)}.`);
  } else {
    // buyBack: BTC returns to Travis's holdings (not botBtc); CAD
    // difference vs the sell proceeds is the rotation's realized P&L.
    const total = cost + fee;
    const frac = inst.state.soldBtc > 0 ? Math.min(1, volExec / inst.state.soldBtc) : 0;
    const proceedsShare = inst.state.soldProceedsCad * frac;
    const pnl = proceedsShare - total;
    dayOf(inst.state).pnlCad += pnl;
    inst.state.soldProceedsCad = Math.max(0, inst.state.soldProceedsCad - proceedsShare);
    inst.state.soldGrossCad = Math.max(0, inst.state.soldGrossCad - inst.state.soldGrossCad * frac);
    inst.state.soldBasisCad = Math.max(0, inst.state.soldBasisCad - inst.state.soldBasisCad * frac);
    inst.state.soldBtc = Math.max(0, inst.state.soldBtc - volExec);
    if (inst.state.soldBtc < DUST_BTC) {
      inst.state.soldBtc = 0; inst.state.soldProceedsCad = 0; inst.state.soldGrossCad = 0; inst.state.soldBasisCad = 0;
    }
    logLine(inst, `Bot BUY-BACK filled: ${volExec.toFixed(8)} BTC for ${total.toFixed(2)} CAD, rotation realized P&L ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} CAD. BTC returned to holdings.`);
  }
}

async function reconcileOpenOrder(inst: BotInstance, client: KrakenClient): Promise<boolean> {
  const order = inst.state.openOrder;
  if (!order) return false;
  const info = await client.getOrder(order.txid);
  if (info.status === 'closed' || info.status === 'canceled' || info.status === 'expired') {
    applyFill(inst, order, info.volExec, info.cost, info.fee);
    inst.state.openOrder = null;
    await saveState(inst);
    return false;
  }
  const ageMs = Date.now() - new Date(order.placedAt).getTime();
  if (ageMs > STALE_ORDER_MS) {
    // Cancel only the bot's own order id, then account any partial fill.
    try {
      await client.privateCall('/0/private/CancelOrder', { txid: order.txid });
      const after = await client.getOrder(order.txid);
      applyFill(inst, order, after.volExec, after.cost, after.fee);
      logLine(inst, `Cancelled stale bot ${order.side} order ${order.txid} after 60 min.`);
    } catch (err) {
      logLine(inst, `Stale bot order cancel failed: ${err instanceof Error ? err.message : 'unknown error'}`);
      return true; // still open; do not stack another order
    }
    inst.state.openOrder = null;
    await saveState(inst);
    return false;
  }
  return true; // one open bot order at a time
}

async function botTick(inst: BotInstance): Promise<void> {
  if (inst.ticking) return;
  inst.ticking = true;
  try {
    await loadState(inst);
    if (!inst.state.enabled || inst.state.killed) return;
    inst.state.lastTickAt = new Date().toISOString();
    const today = dayOf(inst.state);
    if (today.pnlCad <= -limitsOf(inst).dailyLossStopCad) {
      inst.state.enabled = false;
      logLine(inst, `Daily loss stop hit (${today.pnlCad.toFixed(2)} CAD). Bot auto-disabled for today.`);
      await saveState(inst);
      return;
    }
    if (inst.kind === 'operator' && !inst.state.gate3Enabled) {
      inst.state.enabled = false;
      logLine(inst, 'Your live switch (Gate 3) is OFF. Bot auto-disabled.');
      await saveState(inst);
      return;
    }
    const keys = await krakenKeysFor(inst);
    if (inst.kind === 'operator') inst.state.vaultConnected = Boolean(keys);
    if (!keys) {
      logLine(inst, inst.kind === 'travis'
        ? 'Tick skipped: Kraken keys not configured in Render env.'
        : 'Tick skipped: no Kraken connected in your vault. Connect your own Kraken first.');
      await saveState(inst);
      return;
    }
    const client = new KrakenClient(keys);

    if (await reconcileOpenOrder(inst, client)) { await saveState(inst); return; }
    if (today.trades >= limitsOf(inst).maxTradesPerDay) {
      inst.state.lastSignal = `Daily trade cap reached (${today.trades}/${limitsOf(inst).maxTradesPerDay}).`;
      await saveState(inst);
      return;
    }

    const candles = await fetchCandles(PAIR);
    const closes = candles.map((c) => c.close);
    const price = closes[closes.length - 1];
    const sma20 = sma(closes, 20);
    const rsi14 = rsi(closes, 14);
    if (!price || sma20 === null || rsi14 === null || candles.length < 60) {
      inst.state.lastSignal = 'Not enough hourly candles for the 7-algorithm orchestration yet.';
      await saveState(inst);
      return;
    }
    // Pairs algo input: BTC/ETH spread z-score (signal only). ETH fetch
    // failure degrades that one vote to 0, never blocks the tick.
    let pairZ: number | null = null;
    try {
      const ethCandles = await fetchCandles('XETHZCAD');
      pairZ = pairSpreadZScore(closes, ethCandles.map((c) => c.close));
    } catch { pairZ = null; }
    const orch = orchestrateSevenAlgos({ candles, pairSpreadZ: pairZ });
    inst.state.lastOrchestration = orch;
    inst.state.lastSignal =
      `BTC/CAD ${price.toFixed(1)} · SMA20 ${sma20.toFixed(1)} · RSI14 ${rsi14.toFixed(1)} · ` +
      `${orch.regime} net ${orch.netScore >= 0 ? '+' : ''}${orch.netScore.toFixed(2)} -> ${orch.decision}`;
    logLine(inst, `7-algo decision: ${orch.reason}`);

    const placeLimit = async (side: 'buy' | 'sell', purpose: BotOrderPurpose, volume: number, limitPrice: number): Promise<void> => {
      const vol = Math.floor(volume * 1e8) / 1e8;
      if (vol <= 0) throw new Error('volume rounds to zero');
      const result = await client.privateCall<{ txid?: string[] }>('/0/private/AddOrder', {
        pair: PAIR, type: side, ordertype: 'limit',
        price: limitPrice.toFixed(1), volume: vol.toFixed(8), oflags: 'post',
      });
      const txid = result.txid?.[0];
      if (!txid) throw new Error('Kraken did not return an order id');
      inst.state.openOrder = { txid, side, purpose, volume: vol, price: limitPrice, placedAt: new Date().toISOString(), day: winnipegDay() };
      dayOf(inst.state).trades += 1;
      logLine(inst, `Bot ${side.toUpperCase()} (${purpose}) limit placed: ${vol.toFixed(8)} BTC @ ${limitPrice.toFixed(1)} CAD (order ${txid}). Trade ${dayOf(inst.state).trades}/${limitsOf(inst).maxTradesPerDay} today.`);
    };

    // One rotation leg at a time, shared counters/limits across both sides.
    if (inst.state.botBtc >= DUST_BTC) {
      // Buy-low leg open: only its exit.
      const entry = inst.state.botCostCad / inst.state.botBtc;
      const shouldSell =
        orch.netScore <= -NET_EXIT_THRESHOLD || price >= entry * 1.02 || price <= entry * (1 - orch.stopPct);
      if (!shouldSell) { await saveState(inst); return; }
      const volume = Math.min(inst.state.botBtc, limitsOf(inst).perTradeCad / price);
      await placeLimit('sell', 'sellBotBought', volume, price * 1.001);
      await saveState(inst);
      return;
    }

    if (inst.state.soldBtc >= DUST_BTC) {
      // Sell-high leg open: only its buy-back.
      const avgSell = inst.state.soldGrossCad / inst.state.soldBtc;
      const shouldBuyBack =
        orch.netScore >= NET_EXIT_THRESHOLD || price <= avgSell * 0.98 || price >= avgSell * (1 + orch.stopPct);
      if (!shouldBuyBack) { await saveState(inst); return; }
      const balances = await client.getBalances();
      const cad = Number(balances.ZCAD ?? balances.CAD ?? 0);
      let volume = Math.min(inst.state.soldBtc, limitsOf(inst).perTradeCad / price);
      if (volume * price > cad * 0.99) volume = (cad * 0.99) / price;
      if (volume * price < 5) {
        logLine(inst, `Buy-back signal skipped: only ${cad.toFixed(2)} CAD available in Kraken (need about $5+).`);
        await saveState(inst);
        return;
      }
      await placeLimit('buy', 'buyBack', volume, price * 0.999);
      await saveState(inst);
      return;
    }

    if (orch.decision === 'SELL' && rsi14 > 30) {
      // Sell-high entry: allocate a slice of AVAILABLE BTC (total minus
      // open-order holds, incl. Travis's 76,544 order, minus bot-bought).
      const room = limitsOf(inst).bankrollCad - exposureCad(inst);
      if (room < 5) {
        logLine(inst, `Sell-high signal skipped: bankroll room ${room.toFixed(2)} CAD under the $${limitsOf(inst).bankrollCad} cap.`);
        await saveState(inst);
        return;
      }
      const balances = await client.getBalances();
      const totalBtc = Number(balances.XXBT ?? balances.XBT ?? 0);
      let heldBtc = 0;
      try {
        const open = await client.privateCall<{ open?: Record<string, any> }>('/0/private/OpenOrders');
        for (const o of Object.values(open?.open ?? {})) {
          const descr = (o as any)?.descr ?? {};
          if (descr.pair === PAIR && descr.type === 'sell') {
            heldBtc += Math.max(0, Number((o as any).vol ?? 0) - Number((o as any).vol_exec ?? 0));
          }
        }
      } catch {
        logLine(inst, 'Sell-high signal skipped: could not read open orders to confirm available BTC (manual order holds unverified).');
        await saveState(inst);
        return;
      }
      const availableBtc = totalBtc - heldBtc - inst.state.botBtc - inst.state.allocBtc;
      const notional = Math.min(limitsOf(inst).perTradeCad, room, availableBtc * price);
      if (notional < 5) {
        logLine(inst, `Sell-high signal skipped: available BTC ${availableBtc.toFixed(8)} (total ${totalBtc.toFixed(8)}, held by open orders ${heldBtc.toFixed(8)}) is under about $5 at current price.`);
        await saveState(inst);
        return;
      }
      const volume = Math.floor((notional / price) * 1e8) / 1e8;
      inst.state.allocBtc += volume;
      inst.state.allocCostCad += volume * price;
      try {
        await placeLimit('sell', 'sellHigh', volume, price * 1.001);
      } catch (err) {
        // Order never placed: release the allocation.
        inst.state.allocBtc = Math.max(0, inst.state.allocBtc - volume);
        inst.state.allocCostCad = Math.max(0, inst.state.allocCostCad - volume * price);
        throw err;
      }
      logLine(inst, `Allocated sell-high slice ${volume.toFixed(8)} BTC (~${(volume * price).toFixed(2)} CAD at allocation). Exposure now ${exposureCad(inst).toFixed(2)}/${limitsOf(inst).bankrollCad} CAD.`);
      await saveState(inst);
      return;
    }

    const shouldBuy = orch.decision === 'BUY' && rsi14 < 70;
    if (!shouldBuy) { await saveState(inst); return; }
    const bankrollRoom = limitsOf(inst).bankrollCad - exposureCad(inst);
    if (bankrollRoom < 5) {
      logLine(inst, `Buy-low signal skipped: bankroll room ${bankrollRoom.toFixed(2)} CAD under the $${limitsOf(inst).bankrollCad} cap.`);
      await saveState(inst);
      return;
    }
    const balances = await client.getBalances();
    const cad = Number(balances.ZCAD ?? balances.CAD ?? 0);
    const notional = Math.min(limitsOf(inst).perTradeCad, bankrollRoom, cad * 0.99);
    if (notional < 5) {
      logLine(inst, `Buy-low signal skipped: only ${cad.toFixed(2)} CAD available in Kraken (need about $5+). Deposit CAD or wait for sells.`);
      await saveState(inst);
      return;
    }
    await placeLimit('buy', 'buyLow', notional / price, price * 0.999);
    await saveState(inst);
  } catch (err) {
    logLine(inst, `Tick error: ${err instanceof Error ? err.message : 'unknown error'}`);
    await saveState(inst).catch(() => undefined);
  } finally {
    inst.ticking = false;
  }
}

function statusPayload(inst: BotInstance) {
  const today = dayOf(inst.state);
  return {
    ok: true,
    enabled: inst.state.enabled,
    killed: inst.state.killed,
    limits: limitsOf(inst),
    strategy:
      'All 7 algorithms orchestrated, both ways, hourly BTC/CAD, one rotation leg at a time. ' +
      'Trend, Mean Reversion, Momentum and Volatility Breakout vote directionally; Stat Arb/Pairs (BTC/ETH spread) and Grid vote signal-only and never place their own orders; VWAP/TWAP only sets the ATR stop size. ' +
      'Regime (TREND/MEAN_REVERT/HIGH_VOL_BREAKOUT/LOW_VOL_RANGE) weights the votes into one net score; inside +/-0.25 is NO TRADE. ' +
      `Net >= +0.25 buys up to $${limitsOf(inst).perTradeCad} (RSI<70 guard); net <= -0.25 sells up to $${limitsOf(inst).perTradeCad} of allocated available BTC (RSI>30 guard). Exits: opposite net flip, +2%/-2% target, or ATR stop clamped 1%-2.5%. ` +
      `Exposure capped at $${limitsOf(inst).bankrollCad}. Limit (post-only) orders only. No profit promise; strategy unproven live.`,
    orchestration: inst.state.lastOrchestration,
    regimeWeights: regimeWeightsTable(),
    netThreshold: 0.25,
    botBtc: inst.state.botBtc,
    botCostCad: inst.state.botCostCad,
    netSpentCad: inst.state.netSpentCad,
    allocBtc: inst.state.allocBtc,
    allocCostCad: inst.state.allocCostCad,
    soldBtc: inst.state.soldBtc,
    botCadProceeds: inst.state.soldProceedsCad,
    avgSellPrice: inst.state.soldBtc > 0 ? inst.state.soldGrossCad / inst.state.soldBtc : null,
    exposureCad: exposureCad(inst),
    bankrollRoomCad: limitsOf(inst).bankrollCad - exposureCad(inst),
    openLeg: inst.state.botBtc >= DUST_BTC ? 'buyLow' : inst.state.soldBtc >= DUST_BTC ? 'sellHigh' : inst.state.allocBtc >= DUST_BTC ? 'sellHighAllocating' : null,
    openOrder: inst.state.openOrder,
    today: { day: winnipegDay(), trades: today.trades, pnlCad: today.pnlCad },
    lastTickAt: inst.state.lastTickAt,
    lastSignal: inst.state.lastSignal,
    persisted: inst.state.persisted,
    kind: inst.kind,
    email: inst.email,
    gate3Enabled: inst.kind === 'operator' ? inst.state.gate3Enabled : null,
    vaultConnected: inst.kind === 'operator' ? inst.state.vaultConnected : null,
    limitCeilings: inst.kind === 'operator' ? OPERATOR_BOT_LIMIT_CEILINGS : null,
    krakenConfigured: inst.kind === 'travis' ? Boolean(travisKrakenKeys()) : inst.state.vaultConnected,
    log: inst.state.log.slice(0, 20),
  };
}

export function registerLiveBotRoutes(app: express.Express): void {
  void loadState(travisBot);
  void loadOperatorBots();
  const timer = setInterval(() => {
    void botTick(travisBot);
    for (const inst of operatorBots.values()) void botTick(inst);
  }, TICK_MS);
  timer.unref?.();

  const confirmLimitsMatch = (inst: BotInstance, raw: unknown): boolean => {
    const c = (raw ?? {}) as Record<string, unknown>;
    const limits = limitsOf(inst);
    return (
      Number(c.bankrollCad) === limits.bankrollCad &&
      Number(c.perTradeCad) === limits.perTradeCad &&
      Number(c.maxTradesPerDay) === limits.maxTradesPerDay &&
      Number(c.dailyLossStopCad) === limits.dailyLossStopCad
    );
  };

  const disableInstance = async (inst: BotInstance, kill: boolean): Promise<void> => {
    await loadState(inst);
    inst.state.enabled = false;
    if (kill) inst.state.killed = true;
    logLine(inst, kill ? 'KILL SWITCH hit. Bot off.' : 'Live bot disabled.');
    // Best-effort cancel of this bot's own open order only, on its own keys.
    if (inst.state.openOrder) {
      const keys = await krakenKeysFor(inst);
      if (keys) {
        try {
          const client = new KrakenClient(keys);
          const order = inst.state.openOrder;
          await client.privateCall('/0/private/CancelOrder', { txid: order.txid });
          const after = await client.getOrder(order.txid);
          applyFill(inst, order, after.volExec, after.cost, after.fee);
          inst.state.openOrder = null;
          logLine(inst, `Cancelled bot order ${order.txid} on ${kill ? 'kill' : 'disable'}.`);
        } catch (err) {
          logLine(inst, `Bot order cancel on ${kill ? 'kill' : 'disable'} failed: ${err instanceof Error ? err.message : 'unknown error'} (order ${inst.state.openOrder.txid} may still be open on Kraken).`);
        }
      }
    }
    await saveState(inst);
  };

  // --- Travis's bot (unchanged behavior/limits; owner session/token only) ---
  app.get('/api/kraken/live-bot/status', async (req, res) => {
    if (!isOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only: sign in as Travis (Owner) to see the live bot.' });
      return;
    }
    await loadState(travisBot);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(travisBot));
  });

  app.get('/api/kraken/live-bot/log', async (req, res) => {
    if (!isOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only.' });
      return;
    }
    await loadState(travisBot);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, log: travisBot.state.log });
  });

  app.post('/api/kraken/live-bot/enable', async (req, res) => {
    if (!isOwnerRequest(req)) {
      res.status(401).json({ ok: false, error: 'Owner only: sign in as Travis (Owner) to enable the live bot.' });
      return;
    }
    const body = (req.body ?? {}) as {
      liveEnabledByOwner?: unknown;
      confirmBothWays?: unknown;
      confirmSevenAlgo?: unknown;
      confirmLimits?: unknown;
    };
    if (body.liveEnabledByOwner !== true) {
      res.status(403).json({
        ok: false, gate3Off: true,
        error: 'Gate 3 is OFF. Turn ON the Owner Live-Trading Switch (Real-Money Gates panel, "Enable Live Kraken Cash-Out") first, then enable the bot.',
      });
      return;
    }
    if (body.confirmBothWays !== true || body.confirmSevenAlgo !== true) {
      res.status(400).json({
        ok: false,
        error: 'Confirm payload must restate: all 7 algorithms orchestrated into one net decision, both ways (buy-low and sell-high/buy-back), same $30/$10/10/$3 limits, 76,544 order never touched.',
      });
      return;
    }
    if (!confirmLimitsMatch(travisBot, body.confirmLimits)) {
      res.status(400).json({
        ok: false,
        error: 'Confirm payload must restate the exact hard-coded limits: $30 bankroll cap, $10 per trade, 10 trades/day, $3 daily loss stop.',
      });
      return;
    }
    await loadState(travisBot);
    const today = dayOf(travisBot.state);
    if (today.pnlCad <= -LIVE_BOT_LIMITS.dailyLossStopCad) {
      res.status(409).json({ ok: false, error: `Daily loss stop already hit today (${today.pnlCad.toFixed(2)} CAD). Bot stays off until tomorrow (Winnipeg).` });
      return;
    }
    travisBot.state.enabled = true;
    travisBot.state.killed = false;
    logLine(travisBot, 'Live bot ENABLED by owner, ALL 7 ALGORITHMS ORCHESTRATED, BOTH WAYS, limits $30 cap / $10 per trade / 10 per day / $3 daily stop.');
    await saveState(travisBot);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(travisBot));
    void botTick(travisBot);
  });

  app.post('/api/kraken/live-bot/disable', async (req, res) => {
    if (!isOwnerRequest(req)) { res.status(401).json({ ok: false, error: 'Owner only.' }); return; }
    await disableInstance(travisBot, false);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(travisBot));
  });
  app.post('/api/kraken/live-bot/kill', async (req, res) => {
    if (!isOwnerRequest(req)) { res.status(401).json({ ok: false, error: 'Owner only.' }); return; }
    await disableInstance(travisBot, true);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(travisBot));
  });

  // --- Per-operator bots -------------------------------------------------
  // Identity comes ONLY from the operator session header. There is no
  // email parameter to tamper with; a mismatched named target is refused.
  const operatorInstance = (
    req: express.Request,
    res: express.Response,
  ): BotInstance | null => {
    const op = operatorSessionFromRequest(req);
    const requested = (req.body as { email?: unknown } | undefined)?.email ?? req.query?.email;
    const decision = botAccessDecision(op?.email ?? null, requested);
    if (!op || !decision.allowed) {
      res.status(decision.status).json({
        ok: false,
        error: op
          ? decision.error
          : 'Root Operator sign-in required: sign in with your operator email and password first.',
      });
      return null;
    }
    return operatorBot(op.email);
  };

  const refreshVaultFlag = async (inst: BotInstance): Promise<boolean> => {
    const keys = await krakenKeysFor(inst);
    inst.state.vaultConnected = Boolean(keys);
    return Boolean(keys);
  };

  app.get('/api/operator/live-bot/status', async (req, res) => {
    const inst = operatorInstance(req, res);
    if (!inst) return;
    await loadState(inst);
    await refreshVaultFlag(inst);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(inst));
  });

  app.get('/api/operator/live-bot/log', async (req, res) => {
    const inst = operatorInstance(req, res);
    if (!inst) return;
    await loadState(inst);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, log: inst.state.log });
  });

  app.post('/api/operator/live-bot/limits', async (req, res) => {
    const inst = operatorInstance(req, res);
    if (!inst) return;
    await loadState(inst);
    const raw = (req.body?.limits ?? {}) as Record<string, unknown>;
    const limits: BotLimits = {
      bankrollCad: Number(raw.bankrollCad),
      perTradeCad: Number(raw.perTradeCad),
      maxTradesPerDay: Number(raw.maxTradesPerDay),
      dailyLossStopCad: Number(raw.dailyLossStopCad),
    };
    const err = validateOperatorLimits(limits);
    if (err) { res.status(400).json({ ok: false, error: err }); return; }
    if (inst.state.enabled && !inst.state.killed) {
      res.status(409).json({ ok: false, error: 'Stop your bot first, then change its limits.' });
      return;
    }
    inst.state.limits = limits;
    logLine(inst, `Limits set: $${limits.bankrollCad} bankroll cap / $${limits.perTradeCad} per trade / ${limits.maxTradesPerDay} trades per day / $${limits.dailyLossStopCad} daily loss stop.`);
    await saveState(inst);
    await refreshVaultFlag(inst);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(inst));
  });

  app.post('/api/operator/live-bot/gate3', async (req, res) => {
    const inst = operatorInstance(req, res);
    if (!inst) return;
    await loadState(inst);
    const on = req.body?.enabled === true;
    inst.state.gate3Enabled = on;
    if (!on && inst.state.enabled) {
      await disableInstance(inst, false);
      inst.state.gate3Enabled = false;
      logLine(inst, 'Your live switch (Gate 3) turned OFF; bot stopped.');
    } else {
      logLine(inst, `Your live switch (Gate 3) turned ${on ? 'ON' : 'OFF'}.`);
    }
    await saveState(inst);
    await refreshVaultFlag(inst);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(inst));
  });

  app.post('/api/operator/live-bot/enable', async (req, res) => {
    const inst = operatorInstance(req, res);
    if (!inst) return;
    await loadState(inst);
    const body = (req.body ?? {}) as {
      confirmBothWays?: unknown;
      confirmSevenAlgo?: unknown;
      confirmLimits?: unknown;
    };
    if (!inst.state.gate3Enabled) {
      res.status(403).json({
        ok: false, gate3Off: true,
        error: 'Your live switch (Gate 3) is OFF. Turn it ON in your bot panel first, then enable your bot. Travis\'s Gate 3 does not enable yours.',
      });
      return;
    }
    if (!(await refreshVaultFlag(inst))) {
      res.status(409).json({
        ok: false, vaultMissing: true,
        error: 'Connect your own Kraken first (Root Operator panel → Connect Kraken: Query Funds + Create/Modify Orders ON, Withdraw OFF). Your bot trades only your account.',
      });
      return;
    }
    if (body.confirmBothWays !== true || body.confirmSevenAlgo !== true) {
      res.status(400).json({
        ok: false,
        error: 'Confirm payload must restate: all 7 algorithms orchestrated into one net decision, both ways, your own Kraken and money, manual orders never touched.',
      });
      return;
    }
    if (!confirmLimitsMatch(inst, body.confirmLimits)) {
      const l = limitsOf(inst);
      res.status(400).json({
        ok: false,
        error: `Confirm payload must restate your exact limits: $${l.bankrollCad} bankroll cap, $${l.perTradeCad} per trade, ${l.maxTradesPerDay} trades/day, $${l.dailyLossStopCad} daily loss stop.`,
      });
      return;
    }
    const today = dayOf(inst.state);
    if (today.pnlCad <= -limitsOf(inst).dailyLossStopCad) {
      res.status(409).json({ ok: false, error: `Daily loss stop already hit today (${today.pnlCad.toFixed(2)} CAD). Your bot stays off until tomorrow (Winnipeg).` });
      return;
    }
    inst.state.enabled = true;
    inst.state.killed = false;
    const l = limitsOf(inst);
    logLine(inst, `Live bot ENABLED by operator on their own Kraken, ALL 7 ALGORITHMS ORCHESTRATED, BOTH WAYS, limits $${l.bankrollCad} cap / $${l.perTradeCad} per trade / ${l.maxTradesPerDay} per day / $${l.dailyLossStopCad} daily stop.`);
    await saveState(inst);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(inst));
    void botTick(inst);
  });

  app.post('/api/operator/live-bot/disable', async (req, res) => {
    const inst = operatorInstance(req, res);
    if (!inst) return;
    await disableInstance(inst, false);
    await refreshVaultFlag(inst);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(inst));
  });
  app.post('/api/operator/live-bot/kill', async (req, res) => {
    const inst = operatorInstance(req, res);
    if (!inst) return;
    await disableInstance(inst, true);
    await refreshVaultFlag(inst);
    res.setHeader('Cache-Control', 'no-store');
    res.json(statusPayload(inst));
  });
}
