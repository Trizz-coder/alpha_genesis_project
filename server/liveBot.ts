import crypto from 'crypto';
import type express from 'express';
import { accountsDatabaseConfigured, getAlphaDbPool, sessionFromRequest } from './alphaAuth.ts';
import { KrakenClient } from './alphaGenesisCashOutConverter.ts';
import {
  NET_EXIT_THRESHOLD,
  orchestrateSevenAlgos,
  pairSpreadZScore,
  regimeWeightsTable,
  type Orchestration,
} from './sevenAlgoOrchestrator.ts';
import type { Candle } from '../src/engine/unifiedSevenAlgoEngine.ts';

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

const freshState = (): BotState => ({
  enabled: false,
  killed: false,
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
// Total bankroll exposure across BOTH sides; capped at $30. See header.
function exposureCad(): number {
  return state.netSpentCad + state.allocCostCad + state.soldBasisCad;
}
function orderPurpose(order: BotOpenOrder): BotOrderPurpose {
  return order.purpose ?? (order.side === 'buy' ? 'buyLow' : 'sellBotBought');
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
function applyFill(order: BotOpenOrder, volExec: number, cost: number, fee: number): void {
  if (volExec <= 0) { logLine(`Bot ${order.side} order ${order.txid} closed with no fill.`); return; }
  const purpose = orderPurpose(order);
  if (purpose === 'buyLow') {
    const total = cost + fee;
    state.botBtc += volExec;
    state.botCostCad += total;
    state.netSpentCad += total;
    logLine(`Bot BUY-LOW filled: ${volExec.toFixed(8)} BTC for ${total.toFixed(2)} CAD (incl. ${fee.toFixed(4)} fee). Bot BTC now ${state.botBtc.toFixed(8)}.`);
  } else if (purpose === 'sellBotBought') {
    const proceeds = cost - fee;
    const basis = state.botBtc > 0 ? state.botCostCad * Math.min(1, volExec / state.botBtc) : 0;
    const pnl = proceeds - basis;
    dayOf(state).pnlCad += pnl;
    state.botCostCad = Math.max(0, state.botCostCad - basis);
    state.botBtc = Math.max(0, state.botBtc - volExec);
    if (state.botBtc < DUST_BTC) { state.botBtc = 0; state.botCostCad = 0; }
    state.netSpentCad -= proceeds;
    logLine(`Bot SELL (bot-bought) filled: ${volExec.toFixed(8)} BTC for ${proceeds.toFixed(2)} CAD net, realized P&L ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} CAD.`);
  } else if (purpose === 'sellHigh') {
    const proceeds = cost - fee;
    const frac = state.allocBtc > 0 ? Math.min(1, volExec / state.allocBtc) : 0;
    const basis = state.allocCostCad * frac;
    state.allocCostCad = Math.max(0, state.allocCostCad - basis);
    state.allocBtc = Math.max(0, state.allocBtc - volExec);
    if (state.allocBtc < DUST_BTC) { state.allocBtc = 0; state.allocCostCad = 0; }
    state.soldBtc += volExec;
    state.soldProceedsCad += proceeds;
    state.soldGrossCad += cost;
    state.soldBasisCad += basis;
    logLine(`Bot SELL-HIGH filled: ${volExec.toFixed(8)} BTC for ${proceeds.toFixed(2)} CAD net (avg sell ${(cost / volExec).toFixed(1)}). Awaiting buy-back; bot CAD proceeds held ${state.soldProceedsCad.toFixed(2)}.`);
  } else {
    // buyBack: BTC returns to Travis's holdings (not botBtc); CAD
    // difference vs the sell proceeds is the rotation's realized P&L.
    const total = cost + fee;
    const frac = state.soldBtc > 0 ? Math.min(1, volExec / state.soldBtc) : 0;
    const proceedsShare = state.soldProceedsCad * frac;
    const pnl = proceedsShare - total;
    dayOf(state).pnlCad += pnl;
    state.soldProceedsCad = Math.max(0, state.soldProceedsCad - proceedsShare);
    state.soldGrossCad = Math.max(0, state.soldGrossCad - state.soldGrossCad * frac);
    state.soldBasisCad = Math.max(0, state.soldBasisCad - state.soldBasisCad * frac);
    state.soldBtc = Math.max(0, state.soldBtc - volExec);
    if (state.soldBtc < DUST_BTC) {
      state.soldBtc = 0; state.soldProceedsCad = 0; state.soldGrossCad = 0; state.soldBasisCad = 0;
    }
    logLine(`Bot BUY-BACK filled: ${volExec.toFixed(8)} BTC for ${total.toFixed(2)} CAD, rotation realized P&L ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} CAD. BTC returned to holdings.`);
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

    const candles = await fetchCandles(PAIR);
    const closes = candles.map((c) => c.close);
    const price = closes[closes.length - 1];
    const sma20 = sma(closes, 20);
    const rsi14 = rsi(closes, 14);
    if (!price || sma20 === null || rsi14 === null || candles.length < 60) {
      state.lastSignal = 'Not enough hourly candles for the 7-algorithm orchestration yet.';
      await saveState();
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
    state.lastOrchestration = orch;
    state.lastSignal =
      `BTC/CAD ${price.toFixed(1)} · SMA20 ${sma20.toFixed(1)} · RSI14 ${rsi14.toFixed(1)} · ` +
      `${orch.regime} net ${orch.netScore >= 0 ? '+' : ''}${orch.netScore.toFixed(2)} -> ${orch.decision}`;
    logLine(`7-algo decision: ${orch.reason}`);

    const placeLimit = async (side: 'buy' | 'sell', purpose: BotOrderPurpose, volume: number, limitPrice: number): Promise<void> => {
      const vol = Math.floor(volume * 1e8) / 1e8;
      if (vol <= 0) throw new Error('volume rounds to zero');
      const result = await client.privateCall<{ txid?: string[] }>('/0/private/AddOrder', {
        pair: PAIR, type: side, ordertype: 'limit',
        price: limitPrice.toFixed(1), volume: vol.toFixed(8), oflags: 'post',
      });
      const txid = result.txid?.[0];
      if (!txid) throw new Error('Kraken did not return an order id');
      state.openOrder = { txid, side, purpose, volume: vol, price: limitPrice, placedAt: new Date().toISOString(), day: winnipegDay() };
      dayOf(state).trades += 1;
      logLine(`Bot ${side.toUpperCase()} (${purpose}) limit placed: ${vol.toFixed(8)} BTC @ ${limitPrice.toFixed(1)} CAD (order ${txid}). Trade ${dayOf(state).trades}/${LIVE_BOT_LIMITS.maxTradesPerDay} today.`);
    };

    // One rotation leg at a time, shared counters/limits across both sides.
    if (state.botBtc >= DUST_BTC) {
      // Buy-low leg open: only its exit.
      const entry = state.botCostCad / state.botBtc;
      const shouldSell =
        orch.netScore <= -NET_EXIT_THRESHOLD || price >= entry * 1.02 || price <= entry * (1 - orch.stopPct);
      if (!shouldSell) { await saveState(); return; }
      const volume = Math.min(state.botBtc, LIVE_BOT_LIMITS.perTradeCad / price);
      await placeLimit('sell', 'sellBotBought', volume, price * 1.001);
      await saveState();
      return;
    }

    if (state.soldBtc >= DUST_BTC) {
      // Sell-high leg open: only its buy-back.
      const avgSell = state.soldGrossCad / state.soldBtc;
      const shouldBuyBack =
        orch.netScore >= NET_EXIT_THRESHOLD || price <= avgSell * 0.98 || price >= avgSell * (1 + orch.stopPct);
      if (!shouldBuyBack) { await saveState(); return; }
      const balances = await client.getBalances();
      const cad = Number(balances.ZCAD ?? balances.CAD ?? 0);
      let volume = Math.min(state.soldBtc, LIVE_BOT_LIMITS.perTradeCad / price);
      if (volume * price > cad * 0.99) volume = (cad * 0.99) / price;
      if (volume * price < 5) {
        logLine(`Buy-back signal skipped: only ${cad.toFixed(2)} CAD available in Kraken (need about $5+).`);
        await saveState();
        return;
      }
      await placeLimit('buy', 'buyBack', volume, price * 0.999);
      await saveState();
      return;
    }

    if (orch.decision === 'SELL' && rsi14 > 30) {
      // Sell-high entry: allocate a slice of AVAILABLE BTC (total minus
      // open-order holds, incl. Travis's 76,544 order, minus bot-bought).
      const room = LIVE_BOT_LIMITS.bankrollCad - exposureCad();
      if (room < 5) {
        logLine(`Sell-high signal skipped: bankroll room ${room.toFixed(2)} CAD under the $30 cap.`);
        await saveState();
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
        logLine('Sell-high signal skipped: could not read open orders to confirm available BTC (76,544 order hold unverified).');
        await saveState();
        return;
      }
      const availableBtc = totalBtc - heldBtc - state.botBtc - state.allocBtc;
      const notional = Math.min(LIVE_BOT_LIMITS.perTradeCad, room, availableBtc * price);
      if (notional < 5) {
        logLine(`Sell-high signal skipped: available BTC ${availableBtc.toFixed(8)} (total ${totalBtc.toFixed(8)}, held by open orders ${heldBtc.toFixed(8)}) is under about $5 at current price.`);
        await saveState();
        return;
      }
      const volume = Math.floor((notional / price) * 1e8) / 1e8;
      state.allocBtc += volume;
      state.allocCostCad += volume * price;
      try {
        await placeLimit('sell', 'sellHigh', volume, price * 1.001);
      } catch (err) {
        // Order never placed: release the allocation.
        state.allocBtc = Math.max(0, state.allocBtc - volume);
        state.allocCostCad = Math.max(0, state.allocCostCad - volume * price);
        throw err;
      }
      logLine(`Allocated sell-high slice ${volume.toFixed(8)} BTC (~${(volume * price).toFixed(2)} CAD at allocation). Exposure now ${exposureCad().toFixed(2)}/30 CAD.`);
      await saveState();
      return;
    }

    const shouldBuy = orch.decision === 'BUY' && rsi14 < 70;
    if (!shouldBuy) { await saveState(); return; }
    const bankrollRoom = LIVE_BOT_LIMITS.bankrollCad - exposureCad();
    if (bankrollRoom < 5) {
      logLine(`Buy-low signal skipped: bankroll room ${bankrollRoom.toFixed(2)} CAD under the $30 cap.`);
      await saveState();
      return;
    }
    const balances = await client.getBalances();
    const cad = Number(balances.ZCAD ?? balances.CAD ?? 0);
    const notional = Math.min(LIVE_BOT_LIMITS.perTradeCad, bankrollRoom, cad * 0.99);
    if (notional < 5) {
      logLine(`Buy-low signal skipped: only ${cad.toFixed(2)} CAD available in Kraken (need about $5+). Deposit CAD or wait for sells.`);
      await saveState();
      return;
    }
    await placeLimit('buy', 'buyLow', notional / price, price * 0.999);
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
      'All 7 algorithms orchestrated, both ways, hourly BTC/CAD, one rotation leg at a time. ' +
      'Trend, Mean Reversion, Momentum and Volatility Breakout vote directionally; Stat Arb/Pairs (BTC/ETH spread) and Grid vote signal-only and never place their own orders; VWAP/TWAP only sets the ATR stop size. ' +
      'Regime (TREND/MEAN_REVERT/HIGH_VOL_BREAKOUT/LOW_VOL_RANGE) weights the votes into one net score; inside +/-0.25 is NO TRADE. ' +
      'Net >= +0.25 buys up to $10 (RSI<70 guard); net <= -0.25 sells up to $10 of allocated available BTC (RSI>30 guard). Exits: opposite net flip, +2%/-2% target, or ATR stop clamped 1%-2.5%. ' +
      'Exposure capped at $30. Limit (post-only) orders only. No profit promise; strategy unproven live.',
    orchestration: state.lastOrchestration,
    regimeWeights: regimeWeightsTable(),
    netThreshold: 0.25,
    botBtc: state.botBtc,
    botCostCad: state.botCostCad,
    netSpentCad: state.netSpentCad,
    allocBtc: state.allocBtc,
    allocCostCad: state.allocCostCad,
    soldBtc: state.soldBtc,
    botCadProceeds: state.soldProceedsCad,
    avgSellPrice: state.soldBtc > 0 ? state.soldGrossCad / state.soldBtc : null,
    exposureCad: exposureCad(),
    bankrollRoomCad: LIVE_BOT_LIMITS.bankrollCad - exposureCad(),
    openLeg: state.botBtc >= DUST_BTC ? 'buyLow' : state.soldBtc >= DUST_BTC ? 'sellHigh' : state.allocBtc >= DUST_BTC ? 'sellHighAllocating' : null,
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
      confirmBothWays?: unknown;
      confirmSevenAlgo?: unknown;
      confirmLimits?: { bankrollCad?: unknown; perTradeCad?: unknown; maxTradesPerDay?: unknown; dailyLossStopCad?: unknown };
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
    logLine('Live bot ENABLED by owner, ALL 7 ALGORITHMS ORCHESTRATED, BOTH WAYS, limits $30 cap / $10 per trade / 10 per day / $3 daily stop.');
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
