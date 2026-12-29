// Alpha Genesis growth layer — waitlist/referrals, PAPER leaderboard, premium
// gating. Owned by Travis Bartlett / Northwave Automation.
//
// Honesty rules baked in:
//  - Leaderboard is PAPER/DEMO only. Past paper results are not profit and
//    guarantee nothing. No real money, no AGW sale, no profit promises.
//  - Premium sells tool access (more AI/agent runs), never returns.
//  - Stripe is a placeholder until Travis adds STRIPE_* keys in Render
//    Dashboard > alpha-genesis-env Environment Group. No fake payments.

import crypto from 'crypto';
import type express from 'express';
import type { Pool } from 'pg';
import {
  ACCOUNTS_DB_NOT_CONFIGURED,
  accountsDatabaseConfigured,
  getAlphaDbPool,
  sessionFromRequest,
} from './alphaAuth.ts';

export type AlphaPlan = 'free' | 'premium' | 'owner';
export type AlphaPlanTier = 'pro' | 'operator' | 'owner' | null;
export type OwnerPlanChoice = 'free' | 'pro' | 'operator' | 'owner';

export function normalizeOwnerPlanChoice(raw: unknown): {
  choice: OwnerPlanChoice;
  plan: AlphaPlan;
  tier: AlphaPlanTier;
  planLabel: string;
} | null {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'free') return { choice: 'free', plan: 'free', tier: null, planLabel: 'Free' };
  // Legacy manual grants used "premium"; that is the Alpha Pro tier.
  if (value === 'pro' || value === 'alpha-pro' || value === 'alpha pro' || value === 'premium') {
    return { choice: 'pro', plan: 'premium', tier: 'pro', planLabel: 'Alpha Pro' };
  }
  if (value === 'operator') {
    return { choice: 'operator', plan: 'premium', tier: 'operator', planLabel: 'Operator' };
  }
  if (value === 'owner') return { choice: 'owner', plan: 'owner', tier: 'owner', planLabel: 'Owner' };
  return null;
}

export function planLabelFor(plan: AlphaPlan, tier?: string | null): string {
  if (plan === 'owner') return 'Owner';
  if (plan === 'premium') return tier === 'operator' ? 'Operator' : 'Alpha Pro';
  return 'Free';
}

const SECRETS_LOCATION = 'Render Dashboard > alpha-genesis-env Environment Group';
const OWNER_EMAIL = (process.env.OWNER_EMAIL?.trim() || 'northwavemobile@gmail.com').toLowerCase();

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function planLimits() {
  return {
    freeAiDaily: envInt('FREE_AI_DAILY_LIMIT', 20),
    premiumAiDaily: envInt('PREMIUM_AI_DAILY_LIMIT', 500),
    freeAgentDaily: envInt('FREE_AGENT_DAILY_LIMIT', 5),
    premiumAgentDaily: envInt('PREMIUM_AGENT_DAILY_LIMIT', 100),
  };
}

export function stripeConfigured(): boolean {
  // Real tier checkout lives in server/premiumCheckout.ts
  // (GET /api/premium/checkout/status). This legacy boolean only reports
  // whether a secret + at least one tier price are present.
  const anyPrice = Boolean(
    process.env.STRIPE_PRICE_ALPHA_PRO?.trim() ||
      process.env.STRIPE_PRICE_OPERATOR?.trim() ||
      process.env.STRIPE_PREMIUM_PRICE_ID?.trim()
  );
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim() && anyPrice);
}

// --- small helpers (same patterns as alphaAuth) ---
const attempts = new Map<string, { count: number; resetAt: number }>();
function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}

function clientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}
function validEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

class GrowthError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendError(res: express.Response, err: unknown, fallback: string): void {
  const status = err instanceof GrowthError ? err.statusCode : 500;
  res.status(status).json({ ok: false, error: err instanceof Error ? err.message : fallback });
}

// --- tables ---
let tablesReady: Promise<void> | null = null;
async function requireDb(): Promise<Pool> {
  const db = getAlphaDbPool();
  if (!db || !accountsDatabaseConfigured()) throw new GrowthError(503, ACCOUNTS_DB_NOT_CONFIGURED);
  if (!tablesReady) {
    tablesReady = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS alpha_waitlist (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT,
          referral_code TEXT NOT NULL UNIQUE,
          referred_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
      await db.query(`
        CREATE TABLE IF NOT EXISTS alpha_paper_leaderboard (
          user_id TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          display_name TEXT NOT NULL,
          paper_equity NUMERIC NOT NULL,
          paper_pnl_pct NUMERIC NOT NULL,
          trades INTEGER NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
      await db.query(`
        CREATE TABLE IF NOT EXISTS alpha_user_plans (
          user_id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','premium','owner')),
          updated_by TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
      await db.query(
        `ALTER TABLE alpha_user_plans
           ADD COLUMN IF NOT EXISTS plan_tier TEXT,
           ADD COLUMN IF NOT EXISTS stripe_tier TEXT`
      );
      await db.query(`
        CREATE TABLE IF NOT EXISTS alpha_ai_usage (
          actor TEXT NOT NULL,
          day DATE NOT NULL DEFAULT CURRENT_DATE,
          kind TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (actor, day, kind)
        )`);
    })().catch((err) => {
      tablesReady = null;
      throw err;
    });
  }
  try {
    await tablesReady;
  } catch (err) {
    console.error('Alpha growth DB unavailable:', err instanceof Error ? err.message : err);
    throw new GrowthError(
      503,
      `Database is configured but unreachable. Check DATABASE_URL in ${SECRETS_LOCATION}.`
    );
  }
  return db;
}

// --- plan resolution + daily AI/agent allowance ---
export async function resolvePlan(req: express.Request): Promise<{ plan: AlphaPlan; tier: AlphaPlanTier; planLabel: string; actor: string; email: string | null }> {
  const session = sessionFromRequest(req);
  if (!session) return { plan: 'free', tier: null, planLabel: 'Free', actor: `ip:${clientIp(req)}`, email: null };
  if (session.role === 'owner' || session.email.toLowerCase() === OWNER_EMAIL) {
    return { plan: 'owner', tier: 'owner', planLabel: 'Owner', actor: `user:${session.sub}`, email: session.email };
  }
  let plan: AlphaPlan = 'free';
  let tier: AlphaPlanTier = null;
  try {
    const db = await requireDb();
    const found = await db.query<{ plan: AlphaPlan; plan_tier: string | null; stripe_tier: string | null }>(
      'SELECT plan, plan_tier, stripe_tier FROM alpha_user_plans WHERE user_id = $1 OR lower(email) = $2 LIMIT 1',
      [session.sub, session.email.toLowerCase()]
    );
    if (found.rows[0]?.plan === 'premium' || found.rows[0]?.plan === 'owner') {
      plan = found.rows[0].plan;
      const rawTier = found.rows[0].plan_tier || found.rows[0].stripe_tier;
      tier = plan === 'owner' ? 'owner' : rawTier === 'operator' ? 'operator' : 'pro';
    }
  } catch {
    // No DB / unreachable: stay free, limits still apply in-memory.
  }
  return { plan, tier, planLabel: planLabelFor(plan, tier), actor: `user:${session.sub}`, email: session.email };
}

const memoryUsage = new Map<string, number>();

export interface AllowanceResult {
  ok: boolean;
  plan: AlphaPlan;
  kind: 'ai' | 'agent';
  used: number;
  limit: number | null; // null = unlimited (owner)
  error?: string;
}

/** Count one AI chat/analyze or agent run against the daily plan limit. */
export async function consumeAiAllowance(
  req: express.Request,
  kind: 'ai' | 'agent',
  override?: { actor: string; plan: AlphaPlan }
): Promise<AllowanceResult> {
  const { plan, actor } = override ?? (await resolvePlan(req));
  if (plan === 'owner') return { ok: true, plan, kind, used: 0, limit: null };
  const limits = planLimits();
  const limit =
    kind === 'ai'
      ? plan === 'premium'
        ? limits.premiumAiDaily
        : limits.freeAiDaily
      : plan === 'premium'
        ? limits.premiumAgentDaily
        : limits.freeAgentDaily;

  let used: number;
  try {
    const db = await requireDb();
    const upserted = await db.query<{ count: number }>(
      `INSERT INTO alpha_ai_usage (actor, day, kind, count) VALUES ($1, CURRENT_DATE, $2, 1)
       ON CONFLICT (actor, day, kind) DO UPDATE SET count = alpha_ai_usage.count + 1
       RETURNING count`,
      [actor, kind]
    );
    used = upserted.rows[0].count;
  } catch {
    const day = new Date().toISOString().slice(0, 10);
    const key = `${actor}:${day}:${kind}`;
    used = (memoryUsage.get(key) || 0) + 1;
    memoryUsage.set(key, used);
  }

  if (used > limit) {
    return {
      ok: false,
      plan,
      kind,
      used,
      limit,
      error:
        plan === 'premium'
          ? `Daily ${kind === 'ai' ? 'AI' : 'agent'} limit reached (${limit}/day on Premium). It resets tomorrow.`
          : `Free daily ${kind === 'ai' ? 'AI' : 'agent'} limit reached (${limit}/day). Premium raises it — see the Premium panel. No profit is promised either way; Premium is tool access only.`,
    };
  }
  return { ok: true, plan, kind, used, limit };
}

function requireOwner(req: express.Request): { email: string } {
  const session = sessionFromRequest(req);
  if (!session || (session.role !== 'owner' && session.email.toLowerCase() !== OWNER_EMAIL)) {
    throw new GrowthError(401, 'Owner sign-in required.');
  }
  return { email: session.email };
}

function referralCode(): string {
  return crypto.randomBytes(5).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase();
}

export function registerGrowthRoutes(app: express.Express): void {
  // ---------- Waitlist / referrals ----------
  app.post('/api/waitlist', async (req, res) => {
    try {
      if (rateLimited(`waitlist:${clientIp(req)}`, 10, 60 * 60 * 1000)) {
        throw new GrowthError(429, 'Too many waitlist attempts. Try again later.');
      }
      const email = normalizeEmail(req.body?.email);
      const nameRaw = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
      const refRaw =
        typeof req.body?.referralCode === 'string'
          ? req.body.referralCode.trim().toUpperCase().slice(0, 16)
          : '';
      if (!validEmail(email)) throw new GrowthError(400, 'Enter a valid email address.');
      const db = await requireDb();

      const existing = await db.query<{ referral_code: string; created_at: string }>(
        'SELECT referral_code, created_at FROM alpha_waitlist WHERE lower(email) = $1',
        [email]
      );
      const total = await db.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM alpha_waitlist');
      const count = Number(total.rows[0].n);

      if (existing.rows[0]) {
        const pos = await db.query<{ n: string }>(
          'SELECT COUNT(*)::text AS n FROM alpha_waitlist WHERE created_at <= $1',
          [existing.rows[0].created_at]
        );
        res.json({
          ok: true,
          alreadyJoined: true,
          position: Number(pos.rows[0].n),
          count,
          referralCode: existing.rows[0].referral_code,
        });
        return;
      }

      let referredBy: string | null = null;
      if (refRaw) {
        const ref = await db.query('SELECT referral_code FROM alpha_waitlist WHERE referral_code = $1', [refRaw]);
        if (ref.rowCount) referredBy = refRaw;
      }
      const code = referralCode();
      await db.query(
        'INSERT INTO alpha_waitlist (id, email, name, referral_code, referred_by) VALUES ($1,$2,$3,$4,$5)',
        [crypto.randomUUID(), email, nameRaw || null, code, referredBy]
      );
      res.status(201).json({ ok: true, alreadyJoined: false, position: count + 1, count: count + 1, referralCode: code });
    } catch (err) {
      sendError(res, err, 'Waitlist signup failed.');
    }
  });

  app.get('/api/waitlist/stats', async (_req, res) => {
    try {
      const db = await requireDb();
      const total = await db.query<{ n: string; referrals: string }>(
        `SELECT COUNT(*)::text AS n,
                COUNT(*) FILTER (WHERE referred_by IS NOT NULL)::text AS referrals
         FROM alpha_waitlist`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, count: Number(total.rows[0].n), referrals: Number(total.rows[0].referrals) });
    } catch (err) {
      sendError(res, err, 'Waitlist stats unavailable.');
    }
  });

  app.get('/api/waitlist/list', async (req, res) => {
    try {
      requireOwner(req);
      const db = await requireDb();
      const rows = await db.query(
        `SELECT email, name, referral_code AS "referralCode", referred_by AS "referredBy", created_at AS "createdAt"
         FROM alpha_waitlist ORDER BY created_at ASC LIMIT 1000`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, count: rows.rowCount, entries: rows.rows });
    } catch (err) {
      sendError(res, err, 'Waitlist list unavailable.');
    }
  });

  // ---------- Paper leaderboard (PAPER/DEMO only) ----------
  app.post('/api/leaderboard/paper', async (req, res) => {
    try {
      const session = sessionFromRequest(req);
      if (!session) throw new GrowthError(401, 'Sign in to submit your paper score.');
      if (rateLimited(`leaderboard:${session.sub}`, 30, 60 * 60 * 1000)) {
        throw new GrowthError(429, 'Too many score submissions. Try again later.');
      }
      const displayNameRaw =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 40) : '';
      const displayName = displayNameRaw || session.name || session.email.split('@')[0];
      const paperEquity = Number(req.body?.paperEquity);
      const paperPnlPct = Number(req.body?.paperPnlPct);
      const trades = Math.floor(Number(req.body?.trades));
      // Sanity caps: paper account starts at $50,000 demo. Anything wild is
      // rejected rather than ranked — this is a demo board, not real money.
      if (!Number.isFinite(paperEquity) || paperEquity < 0 || paperEquity > 10_000_000) {
        throw new GrowthError(400, 'Paper equity out of range ($0–$10,000,000 demo).');
      }
      if (!Number.isFinite(paperPnlPct) || paperPnlPct < -100 || paperPnlPct > 10_000) {
        throw new GrowthError(400, 'Paper P&L % out of range (-100% to +10,000% demo).');
      }
      if (!Number.isFinite(trades) || trades < 0 || trades > 1_000_000) {
        throw new GrowthError(400, 'Trade count out of range.');
      }
      const db = await requireDb();
      await db.query(
        `INSERT INTO alpha_paper_leaderboard (user_id, email, display_name, paper_equity, paper_pnl_pct, trades, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6, now())
         ON CONFLICT (user_id) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           paper_equity = EXCLUDED.paper_equity,
           paper_pnl_pct = EXCLUDED.paper_pnl_pct,
           trades = EXCLUDED.trades,
           updated_at = now()`,
        [session.sub, session.email, displayName, paperEquity, paperPnlPct, trades]
      );
      res.json({
        ok: true,
        mode: 'PAPER / DEMO — no real money',
        entry: { displayName, paperEquity, paperPnlPct, trades },
      });
    } catch (err) {
      sendError(res, err, 'Paper score submission failed.');
    }
  });

  app.get('/api/leaderboard', async (_req, res) => {
    try {
      const db = await requireDb();
      const rows = await db.query(
        `SELECT display_name AS "displayName",
                paper_equity::float AS "paperEquity",
                paper_pnl_pct::float AS "paperPnlPct",
                trades,
                updated_at AS "updatedAt"
         FROM alpha_paper_leaderboard
         ORDER BY paper_pnl_pct DESC, paper_equity DESC
         LIMIT 100`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        mode: 'PAPER / DEMO — no real money',
        disclaimer:
          'Paper trading results only. Past paper performance is not profit and does not guarantee future results.',
        entries: rows.rows.map((r: any, i: number) => ({ rank: i + 1, ...r })),
      });
    } catch (err) {
      sendError(res, err, 'Leaderboard unavailable.');
    }
  });

  // ---------- Premium plans / gating ----------
  app.get('/api/premium/status', async (req, res) => {
    const { plan, tier, planLabel, email } = await resolvePlan(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      plan,
      tier,
      planLabel,
      signedIn: Boolean(sessionFromRequest(req)),
      email,
      limits: planLimits(),
      stripeConfigured: stripeConfigured(),
      note: 'Premium is tool access (more AI/agent runs). It never promises profit or returns.',
    });
  });

  app.post('/api/premium/checkout', async (req, res) => {
    if (!sessionFromRequest(req)) {
      res.status(401).json({ ok: false, error: 'Sign in before upgrading.' });
      return;
    }
    if (!stripeConfigured()) {
      res.status(503).json({
        ok: false,
        error: `Checkout not wired / Stripe not configured yet — Travis adds STRIPE_SECRET_KEY, STRIPE_PRICE_ALPHA_PRO and STRIPE_PRICE_OPERATOR in ${SECRETS_LOCATION}. No payment was taken.`,
      });
      return;
    }
    // Tier checkout (Alpha Pro / Operator) is POST /api/premium/checkout/session;
    // this legacy route never takes a payment itself.
    res.status(503).json({
      ok: false,
      error: 'Use the Premium tab tier checkout. No payment was taken here.',
    });
  });

  // Owner sets a user's plan (manual premium grants until Stripe is live).
  app.post('/api/premium/plan', async (req, res) => {
    try {
      const owner = requireOwner(req);
      const email = normalizeEmail(req.body?.email);
      if (!validEmail(email)) throw new GrowthError(400, 'Enter a valid email address.');
      let selected = normalizeOwnerPlanChoice(req.body?.plan ?? req.body?.tier);
      if (!selected) {
        throw new GrowthError(400, 'Plan must be Free, Alpha Pro, Operator, or Owner.');
      }
      // Travis is always Owner; a manual grant can never downgrade him.
      if (email === OWNER_EMAIL) selected = normalizeOwnerPlanChoice('owner')!;
      const db = await requireDb();
      const user = await db.query<{ id: string }>(
        'SELECT id FROM alpha_users WHERE lower(email) = $1',
        [email]
      ).catch(() => ({ rows: [] as { id: string }[] }));
      const existing = await db.query<{ user_id: string }>(
        'SELECT user_id FROM alpha_user_plans WHERE lower(email) = $1 LIMIT 1',
        [email]
      ).catch(() => ({ rows: [] as { user_id: string }[] }));
      const userId = existing.rows[0]?.user_id || user.rows[0]?.id || `email:${email}`;
      await db.query(
        `INSERT INTO alpha_user_plans (user_id, email, plan, plan_tier, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5, now())
         ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, plan_tier = EXCLUDED.plan_tier,
           email = EXCLUDED.email, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [userId, email, selected.plan, selected.tier, owner.email]
      );
      res.json({
        ok: true,
        email,
        plan: selected.plan,
        tier: selected.tier,
        planChoice: selected.choice,
        planLabel: selected.planLabel,
      });
    } catch (err) {
      sendError(res, err, 'Plan update failed.');
    }
  });

  app.get('/api/premium/plans', async (req, res) => {
    try {
      requireOwner(req);
      const db = await requireDb();
      const rows = await db.query(
        `SELECT email, plan, plan_tier AS tier, updated_by AS "updatedBy", updated_at AS "updatedAt"
         FROM alpha_user_plans ORDER BY updated_at DESC LIMIT 500`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, plans: rows.rows });
    } catch (err) {
      sendError(res, err, 'Plan list unavailable.');
    }
  });
}
