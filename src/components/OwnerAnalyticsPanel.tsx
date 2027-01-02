import { useCallback, useEffect, useState } from 'react';
import type { AlphaUser } from '../lib/alphaAuth';
import { apiRequest } from '../services/apiRequest';

// Owner analytics — aggregate counts from the app's existing database tables.
// No tracking cookies, no third-party analytics. Owner sign-in only; the
// server enforces it too (GET /api/owner/analytics).

interface DayPoint {
  day: string;
  count: number;
}

interface Analytics {
  ok: boolean;
  generatedAt: string;
  users: { total: number; new7d: number; new30d: number; owners: number; active7d: number };
  waitlist: { total: number; new7d: number; new30d: number; referred: number };
  leaderboard: { entries: number; totalPaperTrades: number; avgPaperPnlPct: number | null };
  plans: { free: number; premium: number; owner: number };
  aiUsage: {
    today: Record<string, number>;
    last7d: Record<string, number>;
    todayTotal: number;
    last7dTotal: number;
    uniqueActors7d: number;
    series: Array<{ day: string; ai: number; agent: number }>;
  };
  apiKeys: {
    total: number;
    active: number;
    revoked: number;
    usedLast7d: number;
    byType: Record<string, number>;
  };
  recentSignups: Array<{
    email: string;
    displayName: string | null;
    role: string;
    createdAt: string;
    lastLoginAt: string | null;
  }>;
  signupSeries: DayPoint[];
  waitlistSeries: DayPoint[];
  notes: string[];
}

const card =
  'rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60';
const btn =
  'rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '•••';
  const head = local.slice(0, 2);
  return `${head}${'•'.repeat(Math.max(2, local.length - 2))}@${domain}`;
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <div className="text-xs uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold">{value}</div>
      {sub ? <div className="mt-1 text-xs text-slate-500">{sub}</div> : null}
    </div>
  );
}

function BarChart({ title, points }: { title: string; points: DayPoint[] }) {
  const max = Math.max(1, ...points.map((p) => p.count));
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <div className="flex h-28 items-end gap-[2px]" role="img" aria-label={title}>
        {points.map((p) => (
          <div
            key={p.day}
            title={`${p.day}: ${p.count}`}
            className="min-w-[3px] flex-1 rounded-t bg-sky-500/80"
            style={{ height: `${Math.max(3, (p.count / max) * 100)}%` }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-slate-500">
        <span>{points[0]?.day}</span>
        <span>peak {max === 1 && points.every((p) => p.count === 0) ? 0 : max}/day</span>
        <span>{points[points.length - 1]?.day}</span>
      </div>
    </div>
  );
}

export function OwnerAnalyticsPanel({
  alphaUser,
  onOpenAccount,
}: {
  alphaUser: AlphaUser | null;
  onOpenAccount: () => void;
}) {
  const isOwner = alphaUser?.role === 'owner';
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showEmails, setShowEmails] = useState(false);
  const [owners, setOwners] = useState<Array<{ email: string; primary: boolean; registered: boolean; displayName: string | null }> | null>(null);

  const refresh = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    setError(null);
    try {
      const result: any = await apiRequest('/api/owner/analytics', {
        credentials: 'same-origin',
      });
      if (result?.ok === false) throw new Error(result?.error || 'Analytics unavailable');
      setData(result as Analytics);
      try {
        const ownersResult: any = await apiRequest('/api/owner/owners', { credentials: 'same-origin' });
        if (ownersResult?.ok) setOwners(ownersResult.owners);
      } catch { /* owners list is optional */ }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analytics unavailable');
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!isOwner) {
    return (
      <div className={card}>
        <h2 className="text-xl font-bold">Owner Analytics</h2>
        <p className="mt-2 text-sm text-slate-500">
          Owner only. Sign in with the owner account to see sign-ups, waitlist, AI usage, plans,
          and API key counts.
        </p>
        <button type="button" className={`${btn} mt-4`} onClick={onOpenAccount}>
          Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">Owner Analytics</h2>
            <p className="mt-1 text-sm text-slate-500">
              Aggregate counts from your existing database. No tracking cookies, no third-party
              analytics.
              {data ? ` Updated ${new Date(data.generatedAt).toLocaleTimeString()}.` : ''}
            </p>
          </div>
          <button type="button" className={btn} onClick={() => void refresh()} disabled={loading}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
        {error ? (
          <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            {error}
          </p>
        ) : null}
        {!data && !error ? <p className="mt-4 text-sm text-slate-500">Loading analytics…</p> : null}
      </div>

      {data ? (
        <>
          <div className={card}>
            <h3 className="mb-4 font-semibold">Users &amp; waitlist</h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Registered users" value={data.users.total} sub={`${data.users.owners} owner`} />
              <Stat label="New users 7d / 30d" value={`${data.users.new7d} / ${data.users.new30d}`} />
              <Stat label="Active logins 7d" value={data.users.active7d} />
              <Stat
                label="Waitlist"
                value={data.waitlist.total}
                sub={`+${data.waitlist.new7d} in 7d · ${data.waitlist.referred} referred`}
              />
              <Stat label="Plans free / premium" value={`${data.plans.free} / ${data.plans.premium}`} sub={`${data.plans.owner} owner`} />
              <Stat
                label="Leaderboard entries"
                value={data.leaderboard.entries}
                sub={`${data.leaderboard.totalPaperTrades} paper trades · PAPER only`}
              />
              <Stat
                label="Avg paper P&L"
                value={data.leaderboard.avgPaperPnlPct == null ? '—' : `${data.leaderboard.avgPaperPnlPct}%`}
                sub="Demo results, not profit"
              />
              <Stat label="Waitlist new 30d" value={data.waitlist.new30d} />
            </div>
            <div className="mt-6 grid gap-6 md:grid-cols-2">
              <BarChart title="Sign-ups — last 30 days" points={data.signupSeries} />
              <BarChart title="Waitlist joins — last 30 days" points={data.waitlistSeries} />
            </div>
          </div>

          <div className={card}>
            <h3 className="mb-4 font-semibold">AI usage &amp; API keys</h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat
                label="AI runs today"
                value={data.aiUsage.todayTotal}
                sub={`chat/analyze ${data.aiUsage.today.ai || 0} · agents ${data.aiUsage.today.agent || 0}`}
              />
              <Stat
                label="AI runs 7d"
                value={data.aiUsage.last7dTotal}
                sub={`chat/analyze ${data.aiUsage.last7d.ai || 0} · agents ${data.aiUsage.last7d.agent || 0}`}
              />
              <Stat label="Unique AI actors 7d" value={data.aiUsage.uniqueActors7d} sub="Users + anonymous IPs" />
              <Stat
                label="API keys active"
                value={data.apiKeys.active}
                sub={`${data.apiKeys.total} created · ${data.apiKeys.revoked} revoked · ${data.apiKeys.usedLast7d} used 7d`}
              />
            </div>
            <div className="mt-6">
              <BarChart
                title="AI runs per day — last 14 days (chat/analyze + agents)"
                points={data.aiUsage.series.map((p) => ({ day: p.day, count: p.ai + p.agent }))}
              />
            </div>
            {Object.keys(data.apiKeys.byType).length ? (
              <p className="mt-4 text-sm text-slate-500">
                Keys by type:{' '}
                {Object.entries(data.apiKeys.byType)
                  .map(([type, n]) => `${type} ${n}`)
                  .join(' · ')}
              </p>
            ) : null}
            <p className="mt-2 text-xs text-slate-500">
              Owner AI runs are unlimited and not counted in usage.
            </p>
          </div>

          {owners ? (
            <div className={card}>
              <h3 className="mb-2 font-semibold">Owners</h3>
              <ul className="space-y-1 text-sm">
                {owners.map((o) => (
                  <li key={o.email}>
                    {showEmails ? o.email : maskEmail(o.email)}
                    {o.primary ? ' — primary owner' : ' — owner'}
                    {o.registered ? '' : ' (not signed up yet)'}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-slate-500">
                Add owners with OWNER_EMAILS in Render (comma-separated), then redeploy.
                They become owner on next sign-in. See docs/multi-owner.md.
              </p>
            </div>
          ) : null}

          <div className={card}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-semibold">Recent sign-ups</h3>
              <button
                type="button"
                className="rounded-lg border border-slate-300 px-3 py-1 text-sm dark:border-slate-700"
                onClick={() => setShowEmails((v) => !v)}
              >
                {showEmails ? 'Mask emails' : 'Show emails'}
              </button>
            </div>
            {data.recentSignups.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                      <th className="py-2 pr-3">Email</th>
                      <th className="py-2 pr-3">Name</th>
                      <th className="py-2 pr-3">Role</th>
                      <th className="py-2 pr-3">Joined</th>
                      <th className="py-2">Last login</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentSignups.map((u) => (
                      <tr key={`${u.email}-${u.createdAt}`} className="border-b border-slate-100 dark:border-slate-800/60">
                        <td className="py-2 pr-3">{showEmails ? u.email : maskEmail(u.email)}</td>
                        <td className="py-2 pr-3">{u.displayName || '—'}</td>
                        <td className="py-2 pr-3">{u.role}</td>
                        <td className="py-2 pr-3">{new Date(u.createdAt).toLocaleDateString()}</td>
                        <td className="py-2">
                          {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">No sign-ups yet.</p>
            )}
            <ul className="mt-4 list-disc space-y-1 pl-5 text-xs text-slate-500">
              {data.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}
