import crypto from 'crypto';
import type express from 'express';
import type { Pool } from 'pg';
import { accountsDatabaseConfigured, getAlphaDbPool, sessionFromRequest } from './alphaAuth.ts';
import { isOwnerEmail, isPrimaryOwnerEmail } from './owners.ts';

// Alpha Genesis Kraken swing-rotation bot (owner's own account only).
//
// Strategy (approved by Travis, 2026-12-31): BTC/CAD spot, limit orders
// only (post-only), sell half the BTC at +4% above the cycle baseline,
// buy back at -4% below the sell price with the proceeds, repeat. The
// other half stays in BTC. Existing balance only; no leverage, no other
// pairs, and NO withdrawal/deposit/earn code paths at all.
//
// Keys: SWING_KRAKEN_API_KEY / SWING_KRAKEN_API_SECRET only (trade-only
// key, set in Render). The cash-out feature's KRAKEN_API_KEY /
// KRAKEN_API_SECRET rows are never read here.
//
// Safety defaults: SWING_BOT_ENABLED=false and SWING_BOT_DRY_RUN=true.
// Nothing trades until Travis merges, watches dry-run logs, and flips
// both switches himself. See docs/swing-bot.md.

export const SWING_PAIR = 'XXBTZCAD'; // Kraken pair key for BTC/CAD spot
const KRAKEN_API_BASE = 'https://api.kraken.com';

export interface SwingConfig {
  enabled: boolean;
  dryRun: boolean;
  keysConfigured: boolean;
  intervalMs: number;
  maxNotionalCad: number;
  swingPct: number;
  baselineCad: number;
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return fallback;
}
function envNum(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function swingConfig(): SwingConfig {
  return {
    enabled: envBool('SWING_BOT_ENABLED', false),
    dryRun: envBool('SWING_BOT_DRY_RUN', true),
    keysConfigured: Boolean(
      process.env.SWING_KRAKEN_API_KEY?.trim() && process.env.SWING_KRAKEN_API_SECRET?.trim(),
    ),
    intervalMs: Math.max(60_000, envNum('SWING_BOT_INTERVAL_MINUTES', 15) * 60_000),
    maxNotionalCad: envNum('SWING_BOT_MAX_NOTIONAL_CAD', 60),
    swingPct: envNum('SWING_BOT_SWING_PCT', 4) / 100,
    baselineCad: envNum('SWING_BOT_BASELINE_CAD', 73_600),
  };
}

// --- Kraken private REST signing -------------------------------------------
// API-Sign = base64( HMAC-SHA512( base64decode(secret),
//   path + SHA256(nonce + postdata) ) )
export function krakenSign(secretBase64: string, path: string, nonce: string, postData: string): string {
  const sha = crypto.createHash('sha256').update(nonce + postData).digest();
  const mac = crypto.createHmac('sha512', Buffer.from(secretBase64, 'base64'));
  mac.update(path);
  mac.update(sha);
  return mac.digest('base64');
}

let lastNonce = 0;
function nextNonce(): string {
  // Kraken requires a strictly increasing nonce per API key.
  const candidate = Date.now() * 1000;
  lastNonce = candidate > lastNonce ? candidate : lastNonce + 1;
  return String(lastNonce);
}

export interface KrakenOrder {
  txid: string;
  status: string;
  descr: { pair: string; type: string; ordertype: string; price: string; order: string };
  vol: string;
  vol_exec: string;
  cost: string;
  fee: string;
}

async function krakenPrivate<T>(method: string, params: Record<string, string> = {}): Promise<T> {
  const apiKey = process.env.SWING_KRAKEN_API_KEY?.trim() || '';
  const apiSecret = process.env.SWING_KRAKEN_API_SECRET?.trim() || '';
  if (!apiKey || !apiSecret) throw new Error('SWING_KRAKEN_* keys are not configured.');
  const path = `/0/private/${method}`;
  const nonce = nextNonce();
  const postData = new URLSearchParams({ nonce, ...params }).toString();
  const res = await fetch(`${KRAKEN_API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'API-Key': apiKey,
      'API-Sign': krakenSign(apiSecret, path, nonce, postData),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: postData,
  });
  const json = (await res.json()) as { error?: string[]; result?: T };
  if (!res.ok || (json.error && json.error.length > 0)) {
    // Kraken error strings only — never keys, signatures, or post data.
    throw new Error(`Kraken ${method} failed: ${(json.error || [`HTTP ${res.status}`]).join('; ')}`);
  }
  return json.result as T;
}

function isBtcCadPair(pair: string): boolean {
  const p = pair.replace(/[^A-Z]/gi, '').toUpperCase();
  return p === 'XXBTZCAD' || p === 'XBTCAD' || p === 'BTCCAD';
}

// --- Cycle state -------------------------------------------------------------
export type SwingStage = 'idle' | 'awaiting_sell_fill' | 'awaiting_buy_fill' | 'halted';

export interface SwingState {
  stage: SwingStage;
  baselineCad: number;
  sellPriceCad: number | null;
  buyPriceCad: number | null;
  orderTxid: string | null;
  halted: boolean;
  haltReason: string | null;
  lastCheckAt: string | null;
  lastAction: string | null;
  cyclesCompleted: number;
}

export function initialState(baselineCad: number): SwingState {
  return {
    stage: 'idle',
    baselineCad,
    sellPriceCad: null,
    buyPriceCad: null,
    orderTxid: null,
    halted: false,
    haltReason: null,
    lastCheckAt: null,
    lastAction: null,
    cyclesCompleted: 0,
  };
}

let memoryState: SwingState | null = null;
let tableReady = false;

async function loadState(cfg: SwingConfig): Promise<SwingState> {
  if (accountsDatabaseConfigured()) {
    const pool: Pool | null = getAlphaDbPool();
    if (pool) {
      try {
        if (!tableReady) {
          await pool.query(
            `CREATE TABLE IF NOT EXISTS alpha_swing_bot_state (
               id INT PRIMARY KEY, state JSONB NOT NULL,
               updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
          );
          tableReady = true;
        }
        const found = await pool.query<{ state: SwingState }>(
          'SELECT state FROM alpha_swing_bot_state WHERE id = 1',
        );
        if (found.rows[0]?.state) return { ...initialState(cfg.baselineCad), ...found.rows[0].state };
      } catch (err) {
        console.error('[swing-bot] state load failed, using memory:', (err as Error).message);
      }
    }
  }
  if (!memoryState) memoryState = initialState(cfg.baselineCad);
  return memoryState;
}

async function saveState(state: SwingState): Promise<void> {
  memoryState = state;
  if (!accountsDatabaseConfigured()) return;
  const pool = getAlphaDbPool();
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO alpha_swing_bot_state (id, state) VALUES (1, $1)
       ON CONFLICT (id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
      [JSON.stringify(state)],
    );
  } catch (err) {
    console.error('[swing-bot] state save failed (memory copy kept):', (err as Error).message);
  }
}

// --- Pure decision logic (unit-tested) ---------------------------------------
export interface SwingAction {
  kind: 'none' | 'adopt_order' | 'place_sell' | 'place_buy' | 'halt';
  reason: string;
  priceCad?: number;
  volumeBtc?: number;
  txid?: string;
}

export function capVolume(volumeBtc: number, priceCad: number, maxNotionalCad: number): number {
  const capped = Math.min(volumeBtc, maxNotionalCad / priceCad);
  return Math.floor(capped * 1e8) / 1e8;
}

export function decideNextAction(args: {
  state: SwingState;
  cfg: SwingConfig;
  btcBalance: number;
  cadBalance: number;
  openOrders: KrakenOrder[];
  closedOrders: KrakenOrder[];
}): SwingAction {
  const { state, cfg, btcBalance, cadBalance, openOrders, closedOrders } = args;
  if (state.halted) return { kind: 'none', reason: `Halted: ${state.haltReason || 'kill switch'}` };

  const openBtcCad = openOrders.filter((o) => isBtcCadPair(o.descr.pair));
  const openSell = openBtcCad.find((o) => o.descr.type === 'sell');
  const openBuy = openBtcCad.find((o) => o.descr.type === 'buy');

  // Adopt an existing resting order (e.g. OJXOGR placed via the website)
  // instead of duplicating it.
  if (openSell && state.stage !== 'awaiting_sell_fill') {
    return {
      kind: 'adopt_order',
      txid: openSell.txid,
      priceCad: Number(openSell.descr.price),
      reason: `Adopted existing open sell ${openSell.txid} at ${openSell.descr.price} CAD; no duplicate placed.`,
    };
  }
  if (openBuy && state.stage !== 'awaiting_buy_fill') {
    return {
      kind: 'adopt_order',
      txid: openBuy.txid,
      priceCad: Number(openBuy.descr.price),
      reason: `Adopted existing open buy ${openBuy.txid} at ${openBuy.descr.price} CAD; no duplicate placed.`,
    };
  }

  const trackedClosed = state.orderTxid
    ? closedOrders.find((o) => o.txid === state.orderTxid)
    : undefined;

  if (state.stage === 'awaiting_sell_fill') {
    if (openSell) return { kind: 'none', reason: `Sell ${openSell.txid} still resting at ${openSell.descr.price} CAD.` };
    if (trackedClosed?.status === 'closed' && Number(trackedClosed.vol_exec) > 0) {
      const sellPrice = state.sellPriceCad ?? Number(trackedClosed.descr.price);
      const buyPrice = Math.round(sellPrice * (1 - cfg.swingPct));
      const proceeds = Math.min(cadBalance, Number(trackedClosed.cost) || cadBalance);
      const volume = capVolume(proceeds / buyPrice, buyPrice, cfg.maxNotionalCad);
      if (volume <= 0) return { kind: 'halt', reason: 'Sell filled but no CAD proceeds available for buy-back.' };
      return {
        kind: 'place_buy',
        priceCad: buyPrice,
        volumeBtc: volume,
        reason: `Sell filled at ${sellPrice} CAD; buy back ~${volume} BTC at ${buyPrice} CAD (-${cfg.swingPct * 100}%).`,
      };
    }
    return { kind: 'halt', reason: 'Tracked sell order is neither open nor filled (cancelled/expired?). Manual review needed.' };
  }

  if (state.stage === 'awaiting_buy_fill') {
    if (openBuy) return { kind: 'none', reason: `Buy ${openBuy.txid} still resting at ${openBuy.descr.price} CAD.` };
    if (trackedClosed?.status === 'closed' && Number(trackedClosed.vol_exec) > 0) {
      const buyPrice = state.buyPriceCad ?? Number(trackedClosed.descr.price);
      const sellPrice = Math.round(buyPrice * (1 + cfg.swingPct));
      const volume = capVolume(btcBalance / 2, sellPrice, cfg.maxNotionalCad);
      if (volume <= 0) return { kind: 'halt', reason: 'Buy filled but BTC balance is zero.' };
      return {
        kind: 'place_sell',
        priceCad: sellPrice,
        volumeBtc: volume,
        reason: `Buy-back filled at ${buyPrice} CAD; next cycle: sell half (${volume} BTC) at ${sellPrice} CAD (+${cfg.swingPct * 100}%).`,
      };
    }
    return { kind: 'halt', reason: 'Tracked buy order is neither open nor filled (cancelled/expired?). Manual review needed.' };
  }

  // Idle with no resting order: start a cycle by selling half at +swing%.
  if (btcBalance <= 0) return { kind: 'none', reason: 'Idle; no BTC balance to rotate.' };
  const sellPrice = Math.round(state.baselineCad * (1 + cfg.swingPct));
  const volume = capVolume(btcBalance / 2, sellPrice, cfg.maxNotionalCad);
  if (volume <= 0) return { kind: 'none', reason: 'Idle; half-balance volume rounds to zero.' };
  return {
    kind: 'place_sell',
    priceCad: sellPrice,
    volumeBtc: volume,
    reason: `Starting cycle: sell half (${volume} BTC) at ${sellPrice} CAD (+${cfg.swingPct * 100}% over baseline ${state.baselineCad}).`,
  };
}

// --- Engine tick ---------------------------------------------------------------
let tickRunning = false;
let lastOpenOrders: Array<{ txid: string; side: string; priceCad: string; volumeBtc: string }> = [];

export async function runSwingTick(source: 'interval' | 'manual'): Promise<{ ok: boolean; action: string }> {
  const cfg = swingConfig();
  const state = await loadState(cfg);
  if (!cfg.keysConfigured) return { ok: false, action: 'SWING_KRAKEN_* keys not configured.' };
  if (tickRunning) return { ok: false, action: 'Tick already running.' };
  tickRunning = true;
  try {
    const balances = await krakenPrivate<Record<string, string>>('Balance');
    const open = await krakenPrivate<{ open: Record<string, Omit<KrakenOrder, 'txid'>> }>('OpenOrders');
    const closed = await krakenPrivate<{ closed: Record<string, Omit<KrakenOrder, 'txid'>> }>('ClosedOrders');
    const openOrders: KrakenOrder[] = Object.entries(open.open || {}).map(([txid, o]) => ({ txid, ...o }));
    const closedOrders: KrakenOrder[] = Object.entries(closed.closed || {}).map(([txid, o]) => ({ txid, ...o }));
    lastOpenOrders = openOrders
      .filter((o) => isBtcCadPair(o.descr.pair))
      .map((o) => ({ txid: o.txid, side: o.descr.type, priceCad: o.descr.price, volumeBtc: o.vol }));

    const btcBalance = Number(balances.XXBT || balances.XBT || 0);
    const cadBalance = Number(balances.ZCAD || balances.CAD || 0);
    const action = decideNextAction({ state, cfg, btcBalance, cadBalance, openOrders, closedOrders });
    state.lastCheckAt = new Date().toISOString();

    const mayTrade = cfg.enabled && !cfg.dryRun && source !== undefined;
    let summary = action.reason;

    if (action.kind === 'adopt_order' && action.txid) {
      const isSell = openOrders.find((o) => o.txid === action.txid)?.descr.type === 'sell';
      state.stage = isSell ? 'awaiting_sell_fill' : 'awaiting_buy_fill';
      state.orderTxid = action.txid;
      if (isSell) {
        state.sellPriceCad = action.priceCad ?? null;
        state.buyPriceCad = action.priceCad ? Math.round(action.priceCad * (1 - cfg.swingPct)) : null;
        if (action.priceCad) state.baselineCad = Math.round(action.priceCad / (1 + cfg.swingPct));
      } else {
        state.buyPriceCad = action.priceCad ?? null;
      }
    } else if (action.kind === 'halt') {
      state.halted = true;
      state.haltReason = action.reason;
      state.stage = 'halted';
    } else if ((action.kind === 'place_sell' || action.kind === 'place_buy') && action.priceCad && action.volumeBtc) {
      const side = action.kind === 'place_sell' ? 'sell' : 'buy';
      if (!mayTrade) {
        summary = `[dry-run${cfg.enabled ? '' : ', bot disabled'}] Would place post-only limit ${side} ${action.volumeBtc} BTC at ${action.priceCad} CAD. ${action.reason}`;
      } else {
        const result = await krakenPrivate<{ txid: string[] }>('AddOrder', {
          pair: SWING_PAIR,
          type: side,
          ordertype: 'limit',
          price: String(action.priceCad),
          volume: action.volumeBtc.toFixed(8),
          oflags: 'post',
        });
        const txid = result.txid?.[0] || null;
        state.orderTxid = txid;
        if (side === 'sell') {
          if (state.stage === 'awaiting_buy_fill') state.cyclesCompleted += 1;
          state.stage = 'awaiting_sell_fill';
          state.sellPriceCad = action.priceCad;
          state.buyPriceCad = Math.round(action.priceCad * (1 - cfg.swingPct));
        } else {
          state.stage = 'awaiting_buy_fill';
          state.buyPriceCad = action.priceCad;
        }
        summary = `Placed post-only limit ${side} ${action.volumeBtc} BTC at ${action.priceCad} CAD (txid ${txid}). ${action.reason}`;
      }
    }

    state.lastAction = summary;
    await saveState(state);
    console.log(`[swing-bot] ${summary}`);
    return { ok: true, action: summary };
  } catch (err) {
    const message = (err as Error).message;
    state.lastCheckAt = new Date().toISOString();
    state.lastAction = `Error: ${message}`;
    await saveState(state).catch(() => undefined);
    console.error('[swing-bot] tick error:', message);
    return { ok: false, action: message };
  } finally {
    tickRunning = false;
  }
}

// --- Owner-only routes ---------------------------------------------------------
// Any owner may view status; only the primary owner (OWNER_EMAIL, Travis)
// may run/kill/resume, since the bot trades his Kraken account. Per-owner
// bots are a later phase. OWNER_API_TOKEN remains a primary-level control.
function requireOwner(req: express.Request): boolean {
  const session = sessionFromRequest(req);
  if (session && isOwnerEmail(session.email)) return true;
  return hasOwnerApiToken(req);
}

function requirePrimaryOwner(req: express.Request): boolean {
  const session = sessionFromRequest(req);
  if (session && isPrimaryOwnerEmail(session.email)) return true;
  return hasOwnerApiToken(req);
}

function hasOwnerApiToken(req: express.Request): boolean {
  const expected = process.env.OWNER_API_TOKEN?.trim() || '';
  const given = String(req.headers['x-owner-api-token'] || '');
  return Boolean(expected && given && given.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected)));
}

export async function swingBotStatus() {
  const cfg = swingConfig();
  const state = await loadState(cfg);
  return {
    ok: true,
    enabled: cfg.enabled,
    dryRun: cfg.dryRun,
    keysConfigured: cfg.keysConfigured,
    pair: 'BTC/CAD',
    intervalMinutes: Math.round(cfg.intervalMs / 60_000),
    maxNotionalCad: cfg.maxNotionalCad,
    swingPct: cfg.swingPct * 100,
    stage: state.stage,
    halted: state.halted,
    haltReason: state.haltReason,
    baselineCad: state.baselineCad,
    sellPriceCad: state.sellPriceCad,
    buyPriceCad: state.buyPriceCad,
    orderTxid: state.orderTxid,
    cyclesCompleted: state.cyclesCompleted,
    openOrders: lastOpenOrders,
    lastCheckAt: state.lastCheckAt,
    lastAction: state.lastAction,
  };
}

export function registerSwingBotRoutes(app: express.Express): void {
  app.get('/api/swing-bot/status', async (req, res) => {
    if (!requireOwner(req)) return res.status(401).json({ ok: false, error: 'Owner sign-in required.' });
    res.json({ ...(await swingBotStatus()), canControl: requirePrimaryOwner(req) });
  });

  app.post('/api/swing-bot/run-once', async (req, res) => {
    if (!requirePrimaryOwner(req)) return res.status(403).json({ ok: false, error: 'Primary owner sign-in required to control the swing bot.' });
    const result = await runSwingTick('manual');
    res.json({ ...result, status: await swingBotStatus() });
  });

  // Kill switch: halts the cycle immediately. Does not cancel resting
  // Kraken orders (they remain governed by their limit prices); cancel
  // those manually on Kraken if desired.
  app.post('/api/swing-bot/kill', async (req, res) => {
    if (!requirePrimaryOwner(req)) return res.status(403).json({ ok: false, error: 'Primary owner sign-in required to control the swing bot.' });
    const cfg = swingConfig();
    const state = await loadState(cfg);
    state.halted = true;
    state.haltReason = 'Kill switch pressed by owner.';
    state.stage = 'halted';
    state.lastAction = 'Kill switch pressed; bot halted.';
    await saveState(state);
    console.log('[swing-bot] Kill switch pressed; bot halted.');
    res.json({ ok: true, status: await swingBotStatus() });
  });

  app.post('/api/swing-bot/resume', async (req, res) => {
    if (!requirePrimaryOwner(req)) return res.status(403).json({ ok: false, error: 'Primary owner sign-in required to control the swing bot.' });
    const cfg = swingConfig();
    const state = await loadState(cfg);
    state.halted = false;
    state.haltReason = null;
    // Back to idle: the next tick re-reads Kraken and adopts any resting
    // order, so resume can never duplicate an order.
    state.stage = 'idle';
    state.lastAction = 'Resumed by owner; next tick will re-check Kraken before any order.';
    await saveState(state);
    res.json({ ok: true, status: await swingBotStatus() });
  });

  const cfg = swingConfig();
  if (cfg.enabled) {
    console.log(
      `[swing-bot] Enabled (${cfg.dryRun ? 'DRY-RUN' : 'LIVE'}), checking every ${Math.round(cfg.intervalMs / 60_000)} min while app is awake.`,
    );
    const timer = setInterval(() => void runSwingTick('interval'), cfg.intervalMs);
    timer.unref?.();
    setTimeout(() => void runSwingTick('interval'), 30_000).unref?.();
  } else {
    console.log('[swing-bot] Disabled (SWING_BOT_ENABLED is not true). Status endpoint available to owner.');
  }
}
