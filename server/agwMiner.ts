// Alpha Genesis AGW Miner — DEMO / TESTNET staking-mining simulation only.
//
// Honesty / safety rules baked in:
//  - Everything here is simulated. The starting balance is a one-time demo
//    test-stake grant, staking locks simulated AGW, "mining" accrues
//    simulated rewards over time, and claiming moves simulated AGW back to
//    the demo balance. No real AGW, no real reserves, no blockchain
//    transaction, and no real payout of any kind happens here.
//  - Hashrate and APY are SIMULATED / TESTNET display figures. They are not
//    backed by real reserves and promise no profit, income, or return.
//    Real rewards would only exist if/when Travis funds real reserves and
//    turns that on deliberately — Gate 3 (live money) stays OFF.
//  - Accrual is computed server-side from elapsed time, staked amount, and
//    the simulated APY. The client cannot set its own rewards: a claim can
//    never exceed what the server has accrued, claims are rate-limited with
//    a cooldown, and accrual per settle is capped so a long absence cannot
//    mint an absurd simulated balance.
//  - Miner state + rewards history persist in PostgreSQL via the existing
//    DATABASE_URL pool when available; otherwise they live in server memory
//    and every response says so plainly via storage:'memory', durable:false.
//  - Identity: a signed-in Alpha Genesis session when present, otherwise an
//    anonymous demo miner id the browser generates and keeps locally.
//    Emails are never returned in any response.

import type express from 'express';
import type { Pool, PoolClient } from 'pg';
import { accountsDatabaseConfigured, getAlphaDbPool, sessionFromRequest } from './alphaAuth.ts';

// --- simulated economy config (display/demo figures only) ---
export const MINER_STARTING_GRANT_AGW = 1000; // one-time demo test stake
export const MINER_SIMULATED_APY_PCT = 12; // SIMULATED — not backed by reserves
export const MINER_HASHRATE_PER_AGW = 10; // simulated H/s per staked AGW
export const MINER_MIN_STAKE_AGW = 1;
export const MINER_MAX_AMOUNT_AGW = 1_000_000;
export const MINER_CLAIM_COOLDOWN_SECONDS = 5;
const MAX_ACCRUAL_SECONDS_PER_SETTLE = 7 * 24 * 60 * 60; // cap: 7 days
const SECONDS_PER_YEAR = 365 * 24 * 60 * 60;
const MIN_CLAIM_AGW = 0.00000001;

interface MinerState {
  minerKey: string;
  balanceAgw: number;
  stakedAgw: number;
  mining: boolean;
  accruedAgw: number; // unclaimed simulated rewards, settled to lastAccrualAt
  totalClaimedAgw: number;
  lastAccrualAt: number; // ms epoch
  lastClaimAt: number | null; // ms epoch
  createdAt: string;
  updatedAt: string;
}

type HistoryType = 'grant' | 'stake' | 'unstake' | 'start' | 'stop' | 'claim';

interface HistoryEntry {
  id: number;
  type: HistoryType;
  amountAgw: number;
  balanceAfterAgw: number;
  stakedAfterAgw: number;
  note: string;
  createdAt: string;
}

const memoryStates = new Map<string, MinerState>();
const memoryHistory = new Map<string, HistoryEntry[]>();
let memoryNextHistoryId = 1;

function round8(n: number): number {
  return Math.round(n * 1e8) / 1e8;
}
function floor8(n: number): number {
  return Math.floor(n * 1e8) / 1e8;
}

/** Simulated reward rate in AGW/second for a staked amount (0 if not mining). */
export function rewardRatePerSecond(stakedAgw: number, mining: boolean): number {
  if (!mining || stakedAgw <= 0) return 0;
  return (stakedAgw * (MINER_SIMULATED_APY_PCT / 100)) / SECONDS_PER_YEAR;
}

/** Simulated hashrate in H/s for display only. */
export function simulatedHashrate(stakedAgw: number, mining: boolean): number {
  return mining ? stakedAgw * MINER_HASHRATE_PER_AGW : 0;
}

/**
 * Settle time-based accrual up to `now`. This is the only place rewards are
 * created, and it is purely a function of server time + staked amount.
 */
function settle(state: MinerState, now: number): number {
  const elapsedSeconds = Math.min(
    Math.max(0, (now - state.lastAccrualAt) / 1000),
    MAX_ACCRUAL_SECONDS_PER_SETTLE
  );
  const gained = rewardRatePerSecond(state.stakedAgw, state.mining) * elapsedSeconds;
  if (gained > 0) state.accruedAgw = round8(state.accruedAgw + gained);
  state.lastAccrualAt = now;
  return gained;
}

function newMinerState(minerKey: string, now: number): MinerState {
  const iso = new Date(now).toISOString();
  return {
    minerKey,
    balanceAgw: MINER_STARTING_GRANT_AGW,
    stakedAgw: 0,
    mining: false,
    accruedAgw: 0,
    totalClaimedAgw: 0,
    lastAccrualAt: now,
    lastClaimAt: null,
    createdAt: iso,
    updatedAt: iso,
  };
}

function grantHistory(state: MinerState): Omit<HistoryEntry, 'id'> {
  return {
    type: 'grant',
    amountAgw: MINER_STARTING_GRANT_AGW,
    balanceAfterAgw: state.balanceAgw,
    stakedAfterAgw: state.stakedAgw,
    note: `One-time demo test-stake grant of ${MINER_STARTING_GRANT_AGW.toLocaleString()} simulated AGW. Not real money.`,
    createdAt: state.createdAt,
  };
}

// --- durable store (PostgreSQL via existing DATABASE_URL) ---
let durableReady = false;
let durableRetryAt = 0;
let lastDurableErrorCode: string | null = null;

function markDurableFailure(err: unknown): void {
  durableReady = false;
  durableRetryAt = Date.now() + 30_000;
  const code = (err as { code?: unknown } | null)?.code;
  lastDurableErrorCode = typeof code === 'string' && code ? code : 'unavailable';
  // Error code only — never connection strings or secret values.
  console.error('AGW Miner durable store unavailable, using memory fallback. Code:', lastDurableErrorCode);
}

async function durablePool(): Promise<Pool | null> {
  if (!accountsDatabaseConfigured()) return null;
  const pool = getAlphaDbPool();
  if (!pool) return null;
  if (durableReady) return pool;
  if (Date.now() < durableRetryAt) return null;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS alpha_agw_miner_state (
        miner_key TEXT PRIMARY KEY,
        balance_agw NUMERIC NOT NULL,
        staked_agw NUMERIC NOT NULL,
        mining BOOLEAN NOT NULL DEFAULT false,
        accrued_agw NUMERIC NOT NULL DEFAULT 0,
        total_claimed_agw NUMERIC NOT NULL DEFAULT 0,
        last_accrual_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_claim_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS alpha_agw_miner_history (
        id BIGSERIAL PRIMARY KEY,
        miner_key TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        amount_agw NUMERIC NOT NULL,
        balance_after_agw NUMERIC NOT NULL,
        staked_after_agw NUMERIC NOT NULL,
        note TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS alpha_agw_miner_history_key_idx
        ON alpha_agw_miner_history (miner_key, id DESC);
    `);
    durableReady = true;
    lastDurableErrorCode = null;
    return pool;
  } catch (err) {
    markDurableFailure(err);
    return null;
  }
}

interface StorageInfo {
  storage: 'postgres' | 'memory';
  durable: boolean;
  storageErrorCode?: string;
}

async function storageInfo(): Promise<{ info: StorageInfo; pool: Pool | null }> {
  const pool = await durablePool();
  if (pool) return { info: { storage: 'postgres', durable: true }, pool };
  return {
    info: {
      storage: 'memory',
      durable: false,
      ...(accountsDatabaseConfigured() && lastDurableErrorCode
        ? { storageErrorCode: lastDurableErrorCode }
        : {}),
    },
    pool: null,
  };
}

function storageNote(info: StorageInfo): string {
  return info.durable
    ? 'Demo miner state is saved in the database and survives server restarts. It is still simulated/testnet — not real AGW and not on any blockchain.'
    : 'Memory only right now — demo miner state resets if the server restarts. It is simulated/testnet — not real AGW.';
}

interface StateRow {
  miner_key: string;
  balance_agw: string | number;
  staked_agw: string | number;
  mining: boolean;
  accrued_agw: string | number;
  total_claimed_agw: string | number;
  last_accrual_at: string | Date;
  last_claim_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
}

function rowToState(row: StateRow): MinerState {
  return {
    minerKey: row.miner_key,
    balanceAgw: Number(row.balance_agw),
    stakedAgw: Number(row.staked_agw),
    mining: Boolean(row.mining),
    accruedAgw: Number(row.accrued_agw),
    totalClaimedAgw: Number(row.total_claimed_agw),
    lastAccrualAt: new Date(row.last_accrual_at).getTime(),
    lastClaimAt: row.last_claim_at ? new Date(row.last_claim_at).getTime() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

async function saveStatePg(client: PoolClient, state: MinerState): Promise<void> {
  state.updatedAt = new Date().toISOString();
  await client.query(
    `INSERT INTO alpha_agw_miner_state
       (miner_key, balance_agw, staked_agw, mining, accrued_agw, total_claimed_agw,
        last_accrual_at, last_claim_at, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (miner_key) DO UPDATE SET
       balance_agw = EXCLUDED.balance_agw,
       staked_agw = EXCLUDED.staked_agw,
       mining = EXCLUDED.mining,
       accrued_agw = EXCLUDED.accrued_agw,
       total_claimed_agw = EXCLUDED.total_claimed_agw,
       last_accrual_at = EXCLUDED.last_accrual_at,
       last_claim_at = EXCLUDED.last_claim_at,
       updated_at = EXCLUDED.updated_at`,
    [
      state.minerKey,
      state.balanceAgw,
      state.stakedAgw,
      state.mining,
      state.accruedAgw,
      state.totalClaimedAgw,
      new Date(state.lastAccrualAt).toISOString(),
      state.lastClaimAt ? new Date(state.lastClaimAt).toISOString() : null,
      state.createdAt,
      state.updatedAt,
    ]
  );
}

async function addHistoryPg(
  client: PoolClient,
  minerKey: string,
  entries: Omit<HistoryEntry, 'id'>[]
): Promise<void> {
  for (const e of entries) {
    await client.query(
      `INSERT INTO alpha_agw_miner_history
         (miner_key, entry_type, amount_agw, balance_after_agw, staked_after_agw, note, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [minerKey, e.type, e.amountAgw, e.balanceAfterAgw, e.stakedAfterAgw, e.note, e.createdAt]
    );
  }
}

function addHistoryMemory(minerKey: string, entries: Omit<HistoryEntry, 'id'>[]): void {
  const list = memoryHistory.get(minerKey) || [];
  for (const e of entries) {
    list.push({ ...e, id: memoryNextHistoryId });
    memoryNextHistoryId += 1;
  }
  memoryHistory.set(minerKey, list.slice(-500));
}

// --- identity ---
const MINER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

function minerKeyFromRequest(req: express.Request): string | null {
  const session = sessionFromRequest(req);
  if (session?.email) return `user:${session.email.toLowerCase()}`;
  const raw = String(
    req.body?.minerId || req.query?.minerId || req.headers['x-miner-id'] || ''
  ).trim();
  return MINER_ID_RE.test(raw) ? `anon:${raw}` : null;
}

// Simple per-IP action rate limit so the demo cannot be hammered.
const actionHits = new Map<string, number[]>();
function actionRateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (actionHits.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (hits.length >= 600) {
    actionHits.set(ip, hits);
    return true;
  }
  hits.push(now);
  actionHits.set(ip, hits);
  return false;
}

// --- action runner: settle -> apply -> persist (transactional on Postgres) ---
interface ActionOutcome {
  error?: string;
  status?: number;
  note: string;
  history?: Omit<HistoryEntry, 'id'>[];
}

interface RunResult {
  info: StorageInfo;
  state: MinerState | null;
  outcome: ActionOutcome;
  created: boolean;
}

async function runMinerAction(
  minerKey: string,
  createIfMissing: boolean,
  action: (state: MinerState, now: number) => ActionOutcome
): Promise<RunResult> {
  const now = Date.now();
  const { info, pool } = await storageInfo();

  if (pool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query(
        'SELECT * FROM alpha_agw_miner_state WHERE miner_key = $1 FOR UPDATE',
        [minerKey]
      );
      let state: MinerState;
      let created = false;
      const pendingHistory: Omit<HistoryEntry, 'id'>[] = [];
      if (found.rows.length > 0) {
        state = rowToState(found.rows[0] as StateRow);
      } else if (createIfMissing) {
        state = newMinerState(minerKey, now);
        created = true;
        pendingHistory.push(grantHistory(state));
      } else {
        await client.query('ROLLBACK');
        return {
          info,
          state: null,
          created: false,
          outcome: { error: 'No demo miner yet — open the AGW Miner panel to start one.', status: 404, note: '' },
        };
      }
      settle(state, now);
      const outcome = action(state, now);
      if (outcome.error) {
        // Roll back: accrual is not lost, it recomputes from last_accrual_at.
        await client.query('ROLLBACK');
        return { info, state, outcome, created: false };
      }
      await saveStatePg(client, state);
      await addHistoryPg(client, minerKey, [...pendingHistory, ...(outcome.history || [])]);
      await client.query('COMMIT');
      return { info, state, outcome, created };
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        /* connection already broken */
      }
      throw err;
    } finally {
      client.release();
    }
  }

  // Memory fallback (honestly labelled in every response).
  let state = memoryStates.get(minerKey) || null;
  let created = false;
  const pendingHistory: Omit<HistoryEntry, 'id'>[] = [];
  if (!state) {
    if (!createIfMissing) {
      return {
        info,
        state: null,
        created: false,
        outcome: { error: 'No demo miner yet — open the AGW Miner panel to start one.', status: 404, note: '' },
      };
    }
    state = newMinerState(minerKey, now);
    created = true;
    pendingHistory.push(grantHistory(state));
    memoryStates.set(minerKey, state);
  }
  settle(state, now);
  const outcome = action(state, now);
  if (!outcome.error) {
    state.updatedAt = new Date(now).toISOString();
    addHistoryMemory(minerKey, [...pendingHistory, ...(outcome.history || [])]);
  }
  return { info, state, outcome, created };
}

function publicState(state: MinerState) {
  return {
    balanceAgw: round8(state.balanceAgw),
    stakedAgw: round8(state.stakedAgw),
    mining: state.mining,
    accruedAgw: round8(state.accruedAgw),
    totalClaimedAgw: round8(state.totalClaimedAgw),
    totalEarnedAgw: round8(state.totalClaimedAgw + state.accruedAgw),
    simulatedHashrateHps: simulatedHashrate(state.stakedAgw, state.mining),
    simulatedApyPct: MINER_SIMULATED_APY_PCT,
    rewardRatePerSecondAgw: rewardRatePerSecond(state.stakedAgw, state.mining),
    rewardRatePerDayAgw: round8(rewardRatePerSecond(state.stakedAgw, state.mining) * 86400),
    lastClaimAt: state.lastClaimAt ? new Date(state.lastClaimAt).toISOString() : null,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
  };
}

function publicConfig(info: StorageInfo) {
  return {
    ok: true,
    demo: true,
    simulated: true,
    network: 'testnet-simulation',
    gate3LiveMoney: 'OFF',
    realPayouts: false,
    config: {
      startingGrantAgw: MINER_STARTING_GRANT_AGW,
      simulatedApyPct: MINER_SIMULATED_APY_PCT,
      simulatedHashratePerAgwHps: MINER_HASHRATE_PER_AGW,
      minStakeAgw: MINER_MIN_STAKE_AGW,
      maxAmountAgw: MINER_MAX_AMOUNT_AGW,
      claimCooldownSeconds: MINER_CLAIM_COOLDOWN_SECONDS,
      maxAccrualDaysPerSettle: MAX_ACCRUAL_SECONDS_PER_SETTLE / 86400,
    },
    storage: info.storage,
    durable: info.durable,
    ...(info.storageErrorCode ? { storageErrorCode: info.storageErrorCode } : {}),
    storageNote: storageNote(info),
    note: 'DEMO / TESTNET / SIMULATED: AGW Miner staking, hashrate, APY and rewards are a simulation with demo test stake. No real AGW, no real reserves funding rewards, no real payouts, and no profit or return is promised. Gate 3 (live money) is OFF.',
  };
}

function historyEntry(
  state: MinerState,
  type: HistoryType,
  amountAgw: number,
  note: string,
  now: number
): Omit<HistoryEntry, 'id'> {
  return {
    type,
    amountAgw: round8(amountAgw),
    balanceAfterAgw: round8(state.balanceAgw),
    stakedAfterAgw: round8(state.stakedAgw),
    note,
    createdAt: new Date(now).toISOString(),
  };
}

function parseAmount(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > MINER_MAX_AMOUNT_AGW) return null;
  return round8(n);
}

export function registerAgwMinerRoutes(app: express.Express): void {
  // Public config + (when a miner id / session is supplied) that miner's
  // settled state. Reading status never creates a miner or grants stake.
  app.get('/api/miner/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const key = minerKeyFromRequest(req);
      if (!key) {
        const { info } = await storageInfo();
        res.json({ ...publicConfig(info), state: null, serverTime: new Date().toISOString() });
        return;
      }
      const { info, state, outcome } = await runMinerAction(key, false, () => ({
        note: 'Status check — accrual settled server-side.',
      }));
      res.json({
        ...publicConfig(info),
        state: state && !outcome.error ? publicState(state) : null,
        serverTime: new Date().toISOString(),
      });
    } catch (err) {
      markDurableFailure(err);
      res.status(503).json({
        ok: false,
        error: 'Demo miner status is unavailable right now. No simulated funds moved — try again in a minute.',
      });
    }
  });

  // Create the demo miner (one-time simulated test-stake grant) or return the
  // existing one. Idempotent: the grant is only ever given once per miner.
  app.post('/api/miner/init', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const key = minerKeyFromRequest(req);
    if (!key) {
      res.status(400).json({ ok: false, error: 'Missing demo miner id. Nothing was created.' });
      return;
    }
    const ip = String(req.ip || req.headers['x-forwarded-for'] || 'unknown');
    if (actionRateLimited(ip)) {
      res.status(429).json({ ok: false, error: 'Demo miner action limit reached for this hour. Nothing changed.' });
      return;
    }
    try {
      const { info, state, created } = await runMinerAction(key, true, () => ({
        note: 'Demo miner ready.',
      }));
      res.json({
        ...publicConfig(info),
        created,
        state: state ? publicState(state) : null,
        serverTime: new Date().toISOString(),
        note: created
          ? `Demo miner created with a one-time grant of ${MINER_STARTING_GRANT_AGW.toLocaleString()} simulated AGW test stake. Not real money — stake it, start mining, and claim simulated rewards. No profit is promised.`
          : 'Demo miner loaded. All amounts are simulated/testnet — no real money, no profit promised.',
      });
    } catch (err) {
      markDurableFailure(err);
      res.status(503).json({ ok: false, error: 'Demo miner could not be saved right now. Nothing changed — try again in a minute.' });
    }
  });

  async function handleAction(
    req: express.Request,
    res: express.Response,
    action: (state: MinerState, now: number) => ActionOutcome
  ): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const key = minerKeyFromRequest(req);
    if (!key) {
      res.status(400).json({ ok: false, error: 'Missing demo miner id. Nothing changed.' });
      return;
    }
    const ip = String(req.ip || req.headers['x-forwarded-for'] || 'unknown');
    if (actionRateLimited(ip)) {
      res.status(429).json({ ok: false, error: 'Demo miner action limit reached for this hour. Nothing changed.' });
      return;
    }
    try {
      const { info, state, outcome } = await runMinerAction(key, false, action);
      if (outcome.error || !state) {
        res.status(outcome.status || 400).json({
          ok: false,
          demo: true,
          simulated: true,
          error: outcome.error || 'Demo miner action failed. Nothing changed.',
          state: state ? publicState(state) : null,
        });
        return;
      }
      res.json({
        ...publicConfig(info),
        state: publicState(state),
        serverTime: new Date().toISOString(),
        note: outcome.note,
      });
    } catch (err) {
      markDurableFailure(err);
      res.status(503).json({ ok: false, error: 'Demo miner action could not be saved right now. Nothing changed — try again in a minute.' });
    }
  }

  // Lock simulated AGW from demo balance into stake.
  app.post('/api/miner/stake', (req, res) =>
    handleAction(req, res, (state, now) => {
      const amount = parseAmount(req.body?.amountAgw);
      if (amount === null || amount < MINER_MIN_STAKE_AGW) {
        return {
          error: `Stake at least ${MINER_MIN_STAKE_AGW} simulated AGW (max ${MINER_MAX_AMOUNT_AGW.toLocaleString()}). Nothing changed.`,
          note: '',
        };
      }
      if (amount > state.balanceAgw) {
        return {
          error: `Not enough simulated AGW in your demo balance (${round8(state.balanceAgw)} AGW available). Nothing changed and no real money moved.`,
          note: '',
        };
      }
      state.balanceAgw = round8(state.balanceAgw - amount);
      state.stakedAgw = round8(state.stakedAgw + amount);
      const note = `Staked ${amount} simulated AGW (demo/testnet). ${state.mining ? 'Mining continues on the new total.' : 'Press Start Mining to begin simulated accrual.'} No real money moved and no profit is promised.`;
      return { note, history: [historyEntry(state, 'stake', amount, note, now)] };
    })
  );

  // Unlock simulated AGW from stake back to demo balance. Accrued rewards
  // are settled first and stay claimable.
  app.post('/api/miner/unstake', (req, res) =>
    handleAction(req, res, (state, now) => {
      const amount = parseAmount(req.body?.amountAgw);
      if (amount === null) {
        return { error: 'Enter a simulated AGW amount to unstake. Nothing changed.', note: '' };
      }
      if (amount > state.stakedAgw) {
        return {
          error: `You only have ${round8(state.stakedAgw)} simulated AGW staked. Nothing changed.`,
          note: '',
        };
      }
      state.stakedAgw = round8(state.stakedAgw - amount);
      state.balanceAgw = round8(state.balanceAgw + amount);
      let note = `Unstaked ${amount} simulated AGW back to your demo balance. Accrued simulated rewards stay claimable. No real money moved.`;
      if (state.stakedAgw <= 0 && state.mining) {
        state.mining = false;
        note += ' Mining stopped because nothing is staked.';
      }
      return { note, history: [historyEntry(state, 'unstake', amount, note, now)] };
    })
  );

  app.post('/api/miner/start', (req, res) =>
    handleAction(req, res, (state, now) => {
      if (state.stakedAgw < MINER_MIN_STAKE_AGW) {
        return {
          error: `Stake at least ${MINER_MIN_STAKE_AGW} simulated AGW before mining. Nothing changed.`,
          note: '',
        };
      }
      if (state.mining) {
        return { note: 'Already mining (simulated). Rewards accrue server-side over time — no real money, no profit promised.' };
      }
      state.mining = true;
      const note = `Mining started (SIMULATED / TESTNET): ${simulatedHashrate(state.stakedAgw, true).toLocaleString()} H/s simulated hashrate at ${MINER_SIMULATED_APY_PCT}% simulated APY on ${round8(state.stakedAgw)} staked demo AGW. Not backed by real reserves — no profit is promised.`;
      return { note, history: [historyEntry(state, 'start', state.stakedAgw, note, now)] };
    })
  );

  app.post('/api/miner/stop', (req, res) =>
    handleAction(req, res, (state, now) => {
      if (!state.mining) {
        return { note: 'Mining is already stopped. Accrued simulated rewards stay claimable.' };
      }
      state.mining = false;
      const note = `Mining stopped (simulated). ${round8(state.accruedAgw)} simulated AGW of rewards accrued and stays claimable. No real money moved.`;
      return { note, history: [historyEntry(state, 'stop', state.accruedAgw, note, now)] };
    })
  );

  // Claim simulated rewards into the demo balance. Server-capped at the
  // accrued amount — a claim can never exceed what time + stake produced.
  app.post('/api/miner/claim', (req, res) =>
    handleAction(req, res, (state, now) => {
      if (state.lastClaimAt && now - state.lastClaimAt < MINER_CLAIM_COOLDOWN_SECONDS * 1000) {
        const wait = Math.ceil(
          (MINER_CLAIM_COOLDOWN_SECONDS * 1000 - (now - state.lastClaimAt)) / 1000
        );
        return {
          error: `Claim cooldown — wait ${wait}s between simulated reward claims. Nothing changed.`,
          status: 429,
          note: '',
        };
      }
      const available = floor8(state.accruedAgw);
      if (available < MIN_CLAIM_AGW) {
        return {
          error: state.mining
            ? 'No simulated rewards have accrued yet — give it a few seconds of mining, then claim. Nothing changed.'
            : 'No simulated rewards to claim. Stake demo AGW and start mining first. Nothing changed.',
          note: '',
        };
      }
      let amount = available;
      if (req.body?.amountAgw !== undefined && req.body?.amountAgw !== null && req.body?.amountAgw !== '') {
        const requested = parseAmount(req.body.amountAgw);
        if (requested === null) {
          return { error: 'Enter a valid simulated AGW amount to claim, or leave it blank to claim all accrued. Nothing changed.', note: '' };
        }
        if (requested > available) {
          return {
            error: `You cannot claim more than accrued: ${available} simulated AGW is available right now. Nothing changed.`,
            note: '',
          };
        }
        amount = floor8(requested);
      }
      if (amount < MIN_CLAIM_AGW) {
        return { error: 'Claim amount is too small. Nothing changed.', note: '' };
      }
      state.accruedAgw = round8(state.accruedAgw - amount);
      state.balanceAgw = round8(state.balanceAgw + amount);
      state.totalClaimedAgw = round8(state.totalClaimedAgw + amount);
      state.lastClaimAt = now;
      const note = `Claimed ${amount} simulated AGW into your demo balance (testnet simulation — not a real payout, no real reserves, no profit promised).`;
      return { note, history: [historyEntry(state, 'claim', amount, note, now)] };
    })
  );

  // Rewards / activity history for this miner (latest first).
  app.get('/api/miner/history', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const key = minerKeyFromRequest(req);
    if (!key) {
      res.status(400).json({ ok: false, error: 'Missing demo miner id.' });
      return;
    }
    try {
      const { info, pool } = await storageInfo();
      let entries: HistoryEntry[];
      if (pool) {
        const result = await pool.query(
          `SELECT id, entry_type, amount_agw, balance_after_agw, staked_after_agw, note, created_at
             FROM alpha_agw_miner_history WHERE miner_key = $1 ORDER BY id DESC LIMIT 50`,
          [key]
        );
        entries = (
          result.rows as {
            id: string | number;
            entry_type: string;
            amount_agw: string | number;
            balance_after_agw: string | number;
            staked_after_agw: string | number;
            note: string;
            created_at: string | Date;
          }[]
        ).map((row) => ({
          id: Number(row.id),
          type: row.entry_type as HistoryType,
          amountAgw: Number(row.amount_agw),
          balanceAfterAgw: Number(row.balance_after_agw),
          stakedAfterAgw: Number(row.staked_after_agw),
          note: row.note,
          createdAt: new Date(row.created_at).toISOString(),
        }));
      } else {
        entries = [...(memoryHistory.get(key) || [])].reverse().slice(0, 50);
      }
      res.json({
        ...publicConfig(info),
        history: entries,
        note: 'DEMO / TESTNET history — every entry is simulated AGW activity, not real money or on-chain transactions.',
      });
    } catch (err) {
      markDurableFailure(err);
      res.status(503).json({ ok: false, error: 'Demo miner history is unavailable right now. Try again in a minute.' });
    }
  });
}
