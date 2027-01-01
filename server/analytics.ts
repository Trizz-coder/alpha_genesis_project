// Alpha Genesis owner analytics — aggregate-only reporting over the app's
// existing PostgreSQL tables. Owned by Travis Bartlett / Northwave Automation.
//
// Privacy rules baked in:
//  - Owner session only (Travis). No public endpoint, no tracking cookies,
//    no third-party analytics, no new data collection — this only counts
//    rows the app already stores for accounts/waitlist/leaderboard/plans/
//    AI allowance/API keys.
//  - Recent signups include email because the owner is looking at his own
//    user list; the UI masks them by default with a reveal toggle.
//  - Missing tables (feature never used yet) report as zeros, not errors.
//  - No database configured: clear 503 JSON, rest of app unaffected.

import type express from 'express';
import type { Pool } from 'pg';
import {
  ACCOUNTS_DB_NOT_CONFIGURED,
  accountsDatabaseConfigured,
  getAlphaDbPool,
  sessionFromRequest,
} from './alphaAuth.ts';
import { isOwnerEmail, ownerEmails, primaryOwnerEmail } from './owners.ts';

function isOwner(req: express.Request): boolean {
  const session = sessionFromRequest(req);
  return Boolean(session && isOwnerEmail(session.email));
}

async function tableExists(db: Pool, name: string): Promise<boolean> {
  const r = await db.query<{ reg: string | null }>('SELECT to_regclass($1) AS reg', [`public.${name}`]);
  return Boolean(r.rows[0]?.reg);
}

async function count(db: Pool, sql: string, params: unknown[] = []): Promise<number> {
  const r = await db.query<{ n: string }>(sql, params as never[]);
  return Number(r.rows[0]?.n || 0);
}

interface DayPoint {
  day: string;
  count: number;
}

/** Daily counts for the last `days` days, zero-filled, oldest first. */
async function dailySeries(
  db: Pool,
  table: string,
  dateColumn: string,
  days: number
): Promise<DayPoint[]> {
  const r = await db.query<{ day: string; n: string }>(
    `SELECT to_char(date_trunc('day', ${dateColumn}), 'YYYY-MM-DD') AS day, COUNT(*)::text AS n
       FROM ${table}
      WHERE ${dateColumn} >= CURRENT_DATE - ($1::int - 1)
      GROUP BY 1 ORDER BY 1`,
    [days]
  );
  const byDay = new Map(r.rows.map((row) => [row.day, Number(row.n)]));
  const out: DayPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const key = d.toISOString().slice(0, 10);
    out.push({ day: key, count: byDay.get(key) || 0 });
  }
  return out;
}

export function registerAnalyticsRoutes(app: express.Express): void {
  app.get('/api/owner/analytics', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isOwner(req)) {
      return res.status(401).json({ ok: false, error: 'Owner sign-in required.' });
    }
    const db = getAlphaDbPool();
    if (!db || !accountsDatabaseConfigured()) {
      return res.status(503).json({
        ok: false,
        databaseConfigured: false,
        error: ACCOUNTS_DB_NOT_CONFIGURED,
      });
    }

    try {
      const [hasUsers, hasWaitlist, hasBoard, hasPlans, hasUsage, hasKeys] = await Promise.all([
        tableExists(db, 'alpha_users'),
        tableExists(db, 'alpha_waitlist'),
        tableExists(db, 'alpha_paper_leaderboard'),
        tableExists(db, 'alpha_user_plans'),
        tableExists(db, 'alpha_ai_usage'),
        tableExists(db, 'alpha_api_keys'),
      ]);

      // --- Users ---
      const users = { total: 0, new7d: 0, new30d: 0, owners: 0, active7d: 0 };
      let recentSignups: Array<{
        email: string;
        displayName: string | null;
        role: string;
        createdAt: string;
        lastLoginAt: string | null;
      }> = [];
      let signupSeries: DayPoint[] = [];
      if (hasUsers) {
        [users.total, users.new7d, users.new30d, users.owners, users.active7d] = await Promise.all([
          count(db, 'SELECT COUNT(*)::text AS n FROM alpha_users'),
          count(db, "SELECT COUNT(*)::text AS n FROM alpha_users WHERE created_at >= now() - interval '7 days'"),
          count(db, "SELECT COUNT(*)::text AS n FROM alpha_users WHERE created_at >= now() - interval '30 days'"),
          count(db, "SELECT COUNT(*)::text AS n FROM alpha_users WHERE role = 'owner'"),
          count(db, "SELECT COUNT(*)::text AS n FROM alpha_users WHERE last_login_at >= now() - interval '7 days'"),
        ]);
        const recent = await db.query<{
          email: string;
          display_name: string | null;
          role: string;
          created_at: string;
          last_login_at: string | null;
        }>(
          `SELECT email, display_name, role, created_at, last_login_at
             FROM alpha_users ORDER BY created_at DESC LIMIT 10`
        );
        recentSignups = recent.rows.map((r) => ({
          email: r.email,
          displayName: r.display_name,
          role: isOwnerEmail(r.email) ? 'owner' : 'user',
          createdAt: new Date(r.created_at).toISOString(),
          lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
        }));
        signupSeries = await dailySeries(db, 'alpha_users', 'created_at', 30);
      }

      // --- Waitlist / referrals ---
      const waitlist = { total: 0, new7d: 0, new30d: 0, referred: 0 };
      let waitlistSeries: DayPoint[] = [];
      if (hasWaitlist) {
        [waitlist.total, waitlist.new7d, waitlist.new30d, waitlist.referred] = await Promise.all([
          count(db, 'SELECT COUNT(*)::text AS n FROM alpha_waitlist'),
          count(db, "SELECT COUNT(*)::text AS n FROM alpha_waitlist WHERE created_at >= now() - interval '7 days'"),
          count(db, "SELECT COUNT(*)::text AS n FROM alpha_waitlist WHERE created_at >= now() - interval '30 days'"),
          count(db, 'SELECT COUNT(*)::text AS n FROM alpha_waitlist WHERE referred_by IS NOT NULL'),
        ]);
        waitlistSeries = await dailySeries(db, 'alpha_waitlist', 'created_at', 30);
      }

      // --- Paper leaderboard ---
      const leaderboard = { entries: 0, totalPaperTrades: 0, avgPaperPnlPct: null as number | null };
      if (hasBoard) {
        const r = await db.query<{ entries: string; trades: string; avg_pnl: string | null }>(
          `SELECT COUNT(*)::text AS entries,
                  COALESCE(SUM(trades), 0)::text AS trades,
                  AVG(paper_pnl_pct)::text AS avg_pnl
             FROM alpha_paper_leaderboard`
        );
        leaderboard.entries = Number(r.rows[0]?.entries || 0);
        leaderboard.totalPaperTrades = Number(r.rows[0]?.trades || 0);
        leaderboard.avgPaperPnlPct =
          r.rows[0]?.avg_pnl == null ? null : Number(Number(r.rows[0].avg_pnl).toFixed(2));
      }

      // --- Plans (free derived: registered users without a premium/owner plan row) ---
      const plans = { free: users.total, premium: 0, owner: users.owners };
      if (hasPlans) {
        const r = await db.query<{ plan: string; n: string }>(
          'SELECT plan, COUNT(*)::text AS n FROM alpha_user_plans GROUP BY plan'
        );
        for (const row of r.rows) {
          if (row.plan === 'premium') plans.premium = Number(row.n);
          if (row.plan === 'owner') plans.owner = Math.max(plans.owner, Number(row.n));
        }
        plans.free = Math.max(0, users.total - plans.premium - plans.owner);
      }

      // --- AI usage (allowance counters; owner runs are unlimited/uncounted) ---
      const aiUsage = {
        today: {} as Record<string, number>,
        last7d: {} as Record<string, number>,
        todayTotal: 0,
        last7dTotal: 0,
        uniqueActors7d: 0,
        series: [] as Array<{ day: string; ai: number; agent: number }>,
      };
      if (hasUsage) {
        const today = await db.query<{ kind: string; n: string }>(
          'SELECT kind, COALESCE(SUM(count),0)::text AS n FROM alpha_ai_usage WHERE day = CURRENT_DATE GROUP BY kind'
        );
        for (const row of today.rows) {
          aiUsage.today[row.kind] = Number(row.n);
          aiUsage.todayTotal += Number(row.n);
        }
        const week = await db.query<{ kind: string; n: string }>(
          `SELECT kind, COALESCE(SUM(count),0)::text AS n FROM alpha_ai_usage
            WHERE day >= CURRENT_DATE - 6 GROUP BY kind`
        );
        for (const row of week.rows) {
          aiUsage.last7d[row.kind] = Number(row.n);
          aiUsage.last7dTotal += Number(row.n);
        }
        aiUsage.uniqueActors7d = await count(
          db,
          `SELECT COUNT(DISTINCT actor)::text AS n FROM alpha_ai_usage WHERE day >= CURRENT_DATE - 6`
        );
        const series = await db.query<{ day: string; kind: string; n: string }>(
          `SELECT to_char(day, 'YYYY-MM-DD') AS day, kind, COALESCE(SUM(count),0)::text AS n
             FROM alpha_ai_usage WHERE day >= CURRENT_DATE - 13 GROUP BY day, kind ORDER BY day`
        );
        const byDay = new Map<string, { day: string; ai: number; agent: number }>();
        for (let i = 13; i >= 0; i--) {
          const d = new Date();
          d.setUTCDate(d.getUTCDate() - i);
          const key = d.toISOString().slice(0, 10);
          byDay.set(key, { day: key, ai: 0, agent: 0 });
        }
        for (const row of series.rows) {
          const point = byDay.get(row.day);
          if (!point) continue;
          if (row.kind === 'agent') point.agent += Number(row.n);
          else point.ai += Number(row.n);
        }
        aiUsage.series = [...byDay.values()];
      }

      // --- Generated API keys (metadata only, never values/hashes) ---
      const apiKeys = {
        total: 0,
        active: 0,
        revoked: 0,
        usedLast7d: 0,
        byType: {} as Record<string, number>,
      };
      if (hasKeys) {
        [apiKeys.total, apiKeys.active, apiKeys.revoked, apiKeys.usedLast7d] = await Promise.all([
          count(db, 'SELECT COUNT(*)::text AS n FROM alpha_api_keys'),
          count(db, 'SELECT COUNT(*)::text AS n FROM alpha_api_keys WHERE revoked_at IS NULL'),
          count(db, 'SELECT COUNT(*)::text AS n FROM alpha_api_keys WHERE revoked_at IS NOT NULL'),
          count(db, "SELECT COUNT(*)::text AS n FROM alpha_api_keys WHERE last_used_at >= now() - interval '7 days'"),
        ]);
        const byType = await db.query<{ type: string; n: string }>(
          'SELECT type, COUNT(*)::text AS n FROM alpha_api_keys GROUP BY type ORDER BY n DESC'
        );
        for (const row of byType.rows) apiKeys.byType[row.type] = Number(row.n);
      }

      return res.json({
        ok: true,
        generatedAt: new Date().toISOString(),
        databaseConfigured: true,
        tables: {
          users: hasUsers,
          waitlist: hasWaitlist,
          leaderboard: hasBoard,
          plans: hasPlans,
          aiUsage: hasUsage,
          apiKeys: hasKeys,
        },
        users,
        waitlist,
        leaderboard,
        plans,
        aiUsage,
        apiKeys,
        recentSignups,
        signupSeries,
        waitlistSeries,
        notes: [
          'Aggregate counts from existing app tables only. No tracking cookies, no third-party analytics.',
          'AI usage counts free/premium allowance runs; owner runs are unlimited and not counted.',
          'Leaderboard figures are PAPER/demo only.',
        ],
      });
    } catch (err) {
      console.error('Owner analytics DB unavailable:', err instanceof Error ? err.message : err);
      return res.status(503).json({
        ok: false,
        databaseConfigured: true,
        error:
          'Database is configured but unreachable. Check DATABASE_URL in Render Dashboard > alpha-genesis-env Environment Group.',
      });
    }
  });

  // Read-only owners list. Env config (OWNER_EMAIL / OWNER_EMAILS in Render)
  // is the source of truth; there is deliberately no DB editor that could
  // lock the primary owner out. See docs/multi-owner.md.
  app.get('/api/owner/owners', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isOwner(req)) {
      return res.status(401).json({ ok: false, error: 'Owner sign-in required.' });
    }
    const configured = ownerEmails();
    const primary = primaryOwnerEmail();
    let registered: Array<{ email: string; displayName: string | null; lastLoginAt: string | null }> = [];
    const db = getAlphaDbPool();
    if (db && accountsDatabaseConfigured()) {
      try {
        if (await tableExists(db, 'alpha_users')) {
          const r = await db.query<{ email: string; display_name: string | null; last_login_at: string | null }>(
            'SELECT email, display_name, last_login_at FROM alpha_users WHERE lower(email) = ANY($1::text[])',
            [configured],
          );
          registered = r.rows.map((row) => ({
            email: row.email.toLowerCase(),
            displayName: row.display_name,
            lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : null,
          }));
        }
      } catch (err) {
        console.error('Owners list DB unavailable:', err instanceof Error ? err.message : err);
      }
    }
    const byEmail = new Map(registered.map((r) => [r.email, r]));
    return res.json({
      ok: true,
      primaryOwnerEmail: primary,
      owners: configured.map((email) => ({
        email,
        primary: email === primary,
        registered: byEmail.has(email),
        displayName: byEmail.get(email)?.displayName ?? null,
        lastLoginAt: byEmail.get(email)?.lastLoginAt ?? null,
      })),
      note: 'Add owners via OWNER_EMAILS in Render (comma-separated), then redeploy. See docs/multi-owner.md.',
    });
  });
}
