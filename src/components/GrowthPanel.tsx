import { useCallback, useEffect, useRef, useState } from 'react';
import type { AlphaUser } from '../lib/alphaAuth';
import { apiRequest } from '../services/apiRequest';

// Waitlist/referrals + PAPER leaderboard + Premium gating.
// Honest labels: leaderboard is paper/demo only, past paper results are not
// profit and guarantee nothing. Premium is tool access, never returns.

interface LeaderboardEntry {
  rank: number;
  displayName: string;
  paperEquity: number;
  paperPnlPct: number;
  trades: number;
  updatedAt: string;
}

interface CheckoutTier {
  id: 'pro' | 'operator';
  name: string;
  priceCadMonthly: number;
  checkoutReady: boolean;
}

interface CheckoutStatus {
  checkoutReady: boolean;
  tiers: CheckoutTier[];
  missingEnvNames: string[];
  disclaimer: string;
}

interface PremiumStatus {
  plan: 'free' | 'premium' | 'owner';
  tier?: 'pro' | 'operator' | 'owner' | null;
  planLabel?: string;
  signedIn: boolean;
  limits: {
    freeAiDaily: number;
    premiumAiDaily: number;
    freeAgentDaily: number;
    premiumAgentDaily: number;
  };
  stripeConfigured: boolean;
}

async function growthFetch(path: string, init?: RequestInit): Promise<any> {
  const data: any = await apiRequest(path, { credentials: 'same-origin', ...init });
  if (data?.ok === false) {
    throw new Error(data?.error || 'Request failed');
  }
  return data;
}

const card =
  'rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60';
const input =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800';
const btn =
  'rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

// Turn raw API errors into plain words shown right under the premium
// buttons. The panel-wide error banner sits at the very top of this
// page, far above the Premium card, so a failed checkout click used to
// look like the button did nothing.
function plainCheckoutError(err: unknown): string {
  const raw = err instanceof Error ? err.message : '';
  if (/\(401\)|sign in|unauthor/i.test(raw)) {
    return 'Your sign-in expired. Sign in again, then tap Alpha Pro. No payment was taken.';
  }
  if (/timed out|network|waking|wake-up|gateway/i.test(raw)) {
    return 'Alpha is waking up and Stripe did not answer yet. Wait a few seconds and tap again. No payment was taken.';
  }
  const cleaned = raw
    .replace(/^Request to \S+ failed \(\d+\):\s*/i, '')
    .trim();
  return cleaned
    ? `Stripe checkout could not open: ${cleaned} No payment was taken.`
    : 'Stripe checkout could not open. No payment was taken. Try again in a few seconds.';
}

export function GrowthPanel({
  alphaUser,
  onOpenAccount,
  paperSnapshot,
}: {
  alphaUser: AlphaUser | null;
  onOpenAccount: () => void;
  paperSnapshot: { paperEquity: number; paperPnlPct: number; trades: number };
}) {
  const isOwner = alphaUser?.role === 'owner';
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Waitlist
  const [waitlistCount, setWaitlistCount] = useState<number | null>(null);
  const [wlEmail, setWlEmail] = useState('');
  const [wlName, setWlName] = useState('');
  const [referralLink, setReferralLink] = useState<string | null>(null);
  const [wlPosition, setWlPosition] = useState<number | null>(null);
  const [ownerWaitlist, setOwnerWaitlist] = useState<any[] | null>(null);

  // Leaderboard
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);

  // Premium
  const [premium, setPremium] = useState<PremiumStatus | null>(null);
  const [checkout, setCheckout] = useState<CheckoutStatus | null>(null);
  const [payingTier, setPayingTier] = useState<string | null>(null);
  const [checkoutMsg, setCheckoutMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const checkoutBusyRef = useRef(false);
  const [planEmail, setPlanEmail] = useState('');
  const [planChoice, setPlanChoice] = useState<'free' | 'pro' | 'operator' | 'owner'>('pro');

  const refresh = useCallback(async () => {
    try {
      const [stats, board, prem, checkoutStatus] = await Promise.all([
        growthFetch('/api/waitlist/stats').catch(() => null),
        growthFetch('/api/leaderboard').catch(() => null),
        growthFetch('/api/premium/status').catch(() => null),
        growthFetch('/api/premium/checkout/status').catch(() => null),
      ]);
      if (stats) setWaitlistCount(stats.count);
      if (board) setEntries(board.entries || []);
      if (prem) setPremium(prem);
      if (checkoutStatus) setCheckout(checkoutStatus);
    } catch {
      // Panels show their own empty states.
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Prefill referral code from ?ref=CODE links.
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    if (ref) setNotice(`Referral code ${ref.toUpperCase()} will be credited when you join.`);
    const checkoutResult = params.get('checkout');
    if (checkoutResult === 'success') {
      setNotice(
        'Payment received by Stripe — premium turns on as soon as Stripe confirms it here. ' +
          'Premium payment — not a trading deposit. Paper/demo trading stays paper/demo.'
      );
    } else if (checkoutResult === 'cancelled') {
      setNotice('Checkout cancelled — no payment was taken.');
    }
    if (checkoutResult) {
      params.delete('checkout');
      params.delete('tier');
      const query = params.toString();
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
      );
    }
  }, [refresh]);

  const joinWaitlist = async () => {
    setError(null);
    try {
      const ref = new URLSearchParams(window.location.search).get('ref') || undefined;
      const data = await growthFetch('/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({ email: wlEmail, name: wlName || undefined, referralCode: ref }),
      });
      setWlPosition(data.position);
      setWaitlistCount(data.count);
      setReferralLink(`${window.location.origin}${window.location.pathname}?ref=${data.referralCode}`);
      setNotice(
        data.alreadyJoined
          ? `You're already on the list at position #${data.position}.`
          : `You're in — position #${data.position}. Share your referral link below.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Waitlist signup failed.');
    }
  };

  const submitScore = async () => {
    setError(null);
    try {
      await growthFetch('/api/leaderboard/paper', {
        method: 'POST',
        body: JSON.stringify({
          displayName: alphaUser?.displayName || undefined,
          ...paperSnapshot,
        }),
      });
      setNotice('Paper score submitted to the PAPER / DEMO leaderboard.');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Score submission failed.');
    }
  };

  const upgrade = async (tier: 'pro' | 'operator') => {
    if (checkoutBusyRef.current) return;
    checkoutBusyRef.current = true;
    setError(null);
    setPayingTier(tier);
    setCheckoutMsg({ kind: 'info', text: 'Opening Stripe checkout in this tab…' });
    try {
      const data = await growthFetch('/api/premium/checkout/session', {
        method: 'POST',
        body: JSON.stringify({ tier }),
      });
      const url = data.checkoutUrl || data.url;
      if (typeof url === 'string' && /^https:\/\//i.test(url)) {
        // Same-tab redirect: popup windows opened after an async fetch
        // get blocked and look like the button did nothing.
        window.location.assign(url);
        return;
      }
      throw new Error('Stripe did not return a checkout page.');
    } catch (err) {
      setCheckoutMsg({ kind: 'error', text: plainCheckoutError(err) });
      setPayingTier(null);
      checkoutBusyRef.current = false;
    }
  };

  const openPortal = async () => {
    if (checkoutBusyRef.current) return;
    checkoutBusyRef.current = true;
    setError(null);
    setPayingTier('portal');
    setCheckoutMsg({ kind: 'info', text: 'Opening Stripe manage / cancel in this tab…' });
    try {
      const data = await growthFetch('/api/premium/portal', {
        method: 'POST',
        body: '{}',
      });
      if (typeof data.portalUrl === 'string' && /^https:\/\//i.test(data.portalUrl)) {
        window.location.assign(data.portalUrl);
        return;
      }
      throw new Error('Stripe did not return a portal page.');
    } catch (err) {
      setCheckoutMsg({ kind: 'error', text: plainCheckoutError(err) });
      setPayingTier(null);
      checkoutBusyRef.current = false;
    }
  };

  const setPlan = async () => {
    setError(null);
    try {
      const data = await growthFetch('/api/premium/plan', {
        method: 'POST',
        body: JSON.stringify({ email: planEmail, plan: planChoice }),
      });
      setNotice(`Plan for ${data.email} set to ${data.planLabel || data.plan}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Plan update failed.');
    }
  };

  const loadOwnerWaitlist = async () => {
    setError(null);
    try {
      const data = await growthFetch('/api/waitlist/list');
      setOwnerWaitlist(data.entries || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Waitlist list unavailable.');
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          {notice}
        </p>
      )}

      {/* Waitlist */}
      <div className={card}>
        <h2 className="text-lg font-bold">Waitlist &amp; Referrals</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          Join the Alpha Genesis waitlist
          {waitlistCount !== null ? ` — ${waitlistCount} ${waitlistCount === 1 ? 'person' : 'people'} in so far` : ''}.
          Share your referral link and friends who join through it are credited to you.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <input className={input} placeholder="Email" type="email" value={wlEmail} onChange={(e) => setWlEmail(e.target.value)} />
          <input className={input} placeholder="Name (optional)" value={wlName} onChange={(e) => setWlName(e.target.value)} />
          <button className={btn} onClick={() => void joinWaitlist()}>Join waitlist</button>
        </div>
        {referralLink && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <code className="rounded bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">{referralLink}</code>
            <button
              className={btn}
              onClick={() => void navigator.clipboard?.writeText(referralLink).then(() => setNotice('Referral link copied.'))}
            >
              Copy referral link
            </button>
            {wlPosition !== null && <span className="text-sm">Position #{wlPosition}</span>}
          </div>
        )}
        {isOwner && (
          <div className="mt-4">
            <button className={btn} onClick={() => void loadOwnerWaitlist()}>Owner: view waitlist</button>
            {ownerWaitlist && (
              <ul className="mt-3 space-y-1 text-sm">
                {ownerWaitlist.map((e: any) => (
                  <li key={e.email}>
                    {e.email}
                    {e.name ? ` (${e.name})` : ''} · code {e.referralCode}
                    {e.referredBy ? ` · via ${e.referredBy}` : ''}
                  </li>
                ))}
                {ownerWaitlist.length === 0 && <li>No signups yet.</li>}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Paper leaderboard */}
      <div className={card}>
        <h2 className="text-lg font-bold">Paper Trading Leaderboard — PAPER / DEMO</h2>
        <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
          Demo money only, no real funds. Past paper performance is not profit and does not
          guarantee future results.
        </p>
        {entries.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">No paper scores yet — be the first.</p>
        ) : (
          <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-700">
                <th className="py-1">#</th>
                <th>Trader (paper)</th>
                <th>Paper equity</th>
                <th>Paper P&amp;L</th>
                <th>Trades</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.rank} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-1">{e.rank}</td>
                  <td>{e.displayName}</td>
                  <td>${e.paperEquity.toLocaleString('en-US', { maximumFractionDigits: 2 })}</td>
                  <td>{e.paperPnlPct >= 0 ? '+' : ''}{e.paperPnlPct.toFixed(2)}%</td>
                  <td>{e.trades}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <span className="text-sm">
            Your paper account: ${paperSnapshot.paperEquity.toLocaleString('en-US', { maximumFractionDigits: 2 })} (
            {paperSnapshot.paperPnlPct >= 0 ? '+' : ''}
            {paperSnapshot.paperPnlPct.toFixed(2)}% demo, {paperSnapshot.trades} trades)
          </span>
          {alphaUser ? (
            <button className={btn} onClick={() => void submitScore()}>Submit my paper score</button>
          ) : (
            <button className={btn} onClick={onOpenAccount}>Sign in to submit your paper score</button>
          )}
        </div>
      </div>

      {/* Premium */}
      <div className={card}>
        <h2 className="text-lg font-bold">Premium — more tool access</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          Premium raises your daily AI and agent limits. It is tool access only — it never
          promises profit, returns, or winning trades.
        </p>
        {premium && (
          <ul className="mt-3 space-y-1 text-sm">
            <li>Your plan: <strong>{premium.planLabel || premium.plan}</strong>{premium.plan === 'owner' ? ' (unlimited)' : ''}</li>
            <li>Free: {premium.limits.freeAiDaily} AI chats/day, {premium.limits.freeAgentDaily} agent runs/day</li>
            <li>Alpha Pro / Operator: {premium.limits.premiumAiDaily} AI chats/day, {premium.limits.premiumAgentDaily} agent runs/day</li>
          </ul>
        )}
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Premium payment — not a trading deposit. Paper/demo trading stays paper/demo.
        </p>
        {checkout && !checkout.checkoutReady && (
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">
            Stripe payments are not turned on yet — no payment is taken in the app.
            {isOwner && checkout.missingEnvNames.length > 0
              ? ` Owner setup still needs in Render alpha-genesis-env: ${checkout.missingEnvNames.join(', ')}.`
              : ''}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-3">
          {alphaUser ? (
            <>
              <button
                className={btn}
                disabled={payingTier !== null}
                type="button" onClick={() => void upgrade('pro')}
              >
                {payingTier === 'pro'
                  ? 'Opening Stripe…'
                  : 'Alpha Pro — $19 CAD/month'}
              </button>
              <button
                className={btn}
                disabled={payingTier !== null}
                type="button" onClick={() => void upgrade('operator')}
              >
                {payingTier === 'operator'
                  ? 'Opening Stripe…'
                  : 'Operator — $49 CAD/month'}
              </button>
              <button
                className={btn}
                disabled={payingTier !== null}
                type="button" onClick={() => void openPortal()}
              >
                {payingTier === 'portal'
                  ? 'Opening Stripe…'
                  : 'Manage / cancel subscription'}
              </button>
            </>
          ) : (
            <button className={btn} onClick={onOpenAccount}>Sign in to upgrade</button>
          )}
        </div>
        {checkoutMsg && (
          <p
            aria-live="polite"
            className={
              checkoutMsg.kind === 'error'
                ? 'mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200'
                : 'mt-3 rounded-lg bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-900 dark:bg-sky-950/40 dark:text-sky-200'
            }
          >
            {checkoutMsg.text}
          </p>
        )}
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          You pay on Stripe's hosted checkout page — card details never touch Alpha Genesis.
          Cancel anytime in the Stripe customer portal.
        </p>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          <a className="underline" href="/terms.html">Terms</a>
          {' · '}
          <a className="underline" href="/privacy.html">Privacy</a>
          {' · '}
          <a className="underline" href="/refunds.html">Refunds</a>
        </p>
        {isOwner && (
          <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-700">
            <h3 className="text-sm font-bold">Owner: set a user's plan</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <input className={input} placeholder="User email" type="email" value={planEmail} onChange={(e) => setPlanEmail(e.target.value)} />
              <select className={input} value={planChoice} onChange={(e) => setPlanChoice(e.target.value as any)}>
                <option value="free">Free</option>
                <option value="pro">Alpha Pro</option>
                <option value="operator">Operator</option>
                <option value="owner">Owner</option>
              </select>
              <button className={btn} onClick={() => void setPlan()}>Set plan</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
