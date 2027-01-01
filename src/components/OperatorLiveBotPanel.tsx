import { useCallback, useEffect, useState } from 'react';

// Per-operator live-money Kraken trading bot panel. Each Root Operator runs
// the 7-algo both-ways bot on their OWN Kraken account (vault keys), with
// their own limits under hard ceilings, their own persisted live switch
// (Gate 3), and their own kill switch. Travis's bot, money, and keys are
// completely separate. Default OFF; nothing trades until the operator
// connects Kraken, turns their live switch ON, and confirms exact limits.

interface OperatorBotStatus {
  ok: boolean;
  enabled: boolean;
  killed: boolean;
  email: string | null;
  gate3Enabled: boolean | null;
  vaultConnected: boolean | null;
  limits: { bankrollCad: number; perTradeCad: number; maxTradesPerDay: number; dailyLossStopCad: number };
  limitCeilings: { bankrollCad: number; perTradeCad: number; maxTradesPerDay: number; dailyLossStopCad: number } | null;
  botBtc: number;
  allocBtc: number;
  soldBtc: number;
  botCadProceeds: number;
  exposureCad: number;
  openLeg: string | null;
  openOrder: { txid: string; side: string; volume: number; price: number } | null;
  today: { day: string; trades: number; pnlCad: number };
  lastSignal: string | null;
  orchestration: {
    regime: string;
    netScore: number;
    decision: string;
    threshold: number;
    stopPct: number;
    reason: string;
    votes: Array<{ algoId: string; label: string; role: string; score: number; effectiveWeight: number; note: string }>;
  } | null;
  persisted: boolean;
  log: Array<{ at: string; msg: string }>;
  error?: string;
}

const operatorToken = () => sessionStorage.getItem('alpha_operator_session') || '';

export function OperatorLiveBotPanel() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [status, setStatus] = useState<OperatorBotStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [limitDraft, setLimitDraft] = useState({ bankrollCad: '30', perTradeCad: '10', maxTradesPerDay: '10', dailyLossStopCad: '3' });

  const call = useCallback(async (path: string, body?: Record<string, unknown>) => {
    const r = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'X-Operator-Session': operatorToken() },
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
    });
    const data: any = await r.json().catch(() => null);
    if (!data?.ok) throw new Error(data?.error || 'Operator bot request failed.');
    return data as OperatorBotStatus;
  }, []);

  const refresh = useCallback(async () => {
    if (!operatorToken()) { setSignedIn(false); return; }
    try {
      const data = await call('/api/operator/live-bot/status');
      setSignedIn(true);
      setStatus(data);
      setLimitDraft({
        bankrollCad: String(data.limits.bankrollCad),
        perTradeCad: String(data.limits.perTradeCad),
        maxTradesPerDay: String(data.limits.maxTradesPerDay),
        dailyLossStopCad: String(data.limits.dailyLossStopCad),
      });
      setError(null);
    } catch {
      setSignedIn(false);
      setStatus(null);
    }
  }, [call]);

  useEffect(() => { void refresh(); }, [refresh]);

  if (!signedIn) return null;

  const post = async (path: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await call(path, body));
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operator bot request failed.');
    } finally {
      setBusy(false);
    }
  };

  const on = Boolean(status?.enabled && !status?.killed);
  const limits = status?.limits;
  const ceilings = status?.limitCeilings;

  return (
    <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Your Live Trading Bot · Your Kraken
          </p>
          <p className="mt-0.5 text-slate-600 dark:text-slate-300">
            Real money on <strong>your own Kraken account</strong>, BTC/CAD limit orders only,
            all 7 algorithms orchestrated into one net decision, both ways. Your limits, your
            live switch, your kill switch — Travis&apos;s bot and money are completely separate.
            No margin, no withdrawals. Your manual Kraken orders are never touched. Strategy is
            unproven live — no profit promise. Checks every 5 minutes while the app server is
            awake (free hosting sleeps when idle, so the bot pauses then).
          </p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${on ? 'bg-rose-600 text-white' : 'bg-slate-600 text-white'}`}>
          {status ? (on ? 'BOT ON — LIVE' : status.killed ? 'KILLED / OFF' : 'OFF') : '…'}
        </span>
      </div>

      {status && !status.vaultConnected && (
        <p className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200">
          <strong>Connect your own Kraken first.</strong> Use the green{' '}
          <strong>Root Operator Simulator login</strong> button → <strong>Connect Kraken</strong>{' '}
          tab: create a Kraken API key with Query Funds + Create/Modify Orders ON and Withdraw
          OFF, paste it there, and add your Interac email. Your bot cannot enable until your
          Kraken is connected, and it only ever trades your account.
        </p>
      )}

      {status?.orchestration && (
        <div className="space-y-1 rounded-lg border border-slate-400/40 p-3 text-slate-700 dark:text-slate-200">
          <p>
            <strong>7-algo decision:</strong> {status.orchestration.regime} regime · net{' '}
            {status.orchestration.netScore >= 0 ? '+' : ''}{status.orchestration.netScore.toFixed(2)}{' '}
            → {status.orchestration.decision} (threshold ±{status.orchestration.threshold})
          </p>
          {status.orchestration.votes.map((v) => (
            <p key={v.algoId} className="break-words">
              {v.label} ({v.role}): vote {v.score >= 0 ? '+' : ''}{v.score.toFixed(2)} × weight{' '}
              {v.effectiveWeight.toFixed(2)} — {v.note}
            </p>
          ))}
        </div>
      )}

      {status && limits && (
        <div className="grid grid-cols-2 gap-2 text-slate-700 dark:text-slate-200 sm:grid-cols-4">
          <div>Today ({status.today.day})<br /><strong>{status.today.trades}/{limits.maxTradesPerDay} trades</strong></div>
          <div>Today P&amp;L<br /><strong>{status.today.pnlCad >= 0 ? '+' : ''}{status.today.pnlCad.toFixed(2)} CAD</strong></div>
          <div>Exposure of ${limits.bankrollCad}<br /><strong>{status.exposureCad.toFixed(2)} CAD</strong></div>
          <div>Open leg<br /><strong>{status.openLeg ?? 'none'}</strong></div>
          <div>Bot BTC (buy-low)<br /><strong>{status.botBtc.toFixed(8)}</strong></div>
          <div>Sold, awaiting buy-back<br /><strong>{status.soldBtc.toFixed(8)} BTC</strong></div>
          <div>Bot CAD proceeds<br /><strong>{status.botCadProceeds.toFixed(2)} CAD</strong></div>
          <div>Your live switch (Gate 3)<br /><strong>{status.gate3Enabled ? 'ON' : 'OFF'}</strong></div>
        </div>
      )}
      {status?.lastSignal && <p className="text-slate-600 dark:text-slate-300">Last check: {status.lastSignal}</p>}
      {status?.openOrder && (
        <p className="text-amber-700 dark:text-amber-300">
          Open bot order: {status.openOrder.side} {status.openOrder.volume.toFixed(8)} BTC @{' '}
          {status.openOrder.price.toFixed(1)} CAD ({status.openOrder.txid})
        </p>
      )}
      {error && <p className="font-medium text-rose-700 dark:text-rose-300">{error}</p>}

      {status && limits && ceilings && (
        <div className="space-y-2 rounded-lg border border-slate-400/40 p-3">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            Your limits (hard ceilings: bankroll ≤ ${ceilings.bankrollCad}, per trade ≤ $
            {ceilings.perTradeCad}, ≤ {ceilings.maxTradesPerDay} trades/day, daily stop ≤ $
            {ceilings.dailyLossStopCad})
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {([
              ['bankrollCad', 'Bankroll cap $'],
              ['perTradeCad', 'Per trade $'],
              ['maxTradesPerDay', 'Trades / day'],
              ['dailyLossStopCad', 'Daily loss stop $'],
            ] as const).map(([key, label]) => (
              <label key={key} className="text-slate-600 dark:text-slate-300">
                {label}
                <input
                  type="number"
                  min="0"
                  step="any"
                  disabled={on || busy}
                  value={limitDraft[key]}
                  onChange={(e) => setLimitDraft({ ...limitDraft, [key]: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-400 bg-transparent px-2 py-1"
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            disabled={busy || on}
            onClick={() => void post('/api/operator/live-bot/limits', {
              limits: {
                bankrollCad: Number(limitDraft.bankrollCad),
                perTradeCad: Number(limitDraft.perTradeCad),
                maxTradesPerDay: Number(limitDraft.maxTradesPerDay),
                dailyLossStopCad: Number(limitDraft.dailyLossStopCad),
              },
            })}
            className="rounded-md border border-slate-400 px-3 py-2 text-xs font-semibold disabled:opacity-50"
          >
            Save my limits
          </button>
          {on && <p className="text-slate-600 dark:text-slate-300">Stop your bot first to change limits.</p>}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void post('/api/operator/live-bot/gate3', { enabled: !status?.gate3Enabled })}
          className="rounded-md border border-slate-400 px-3 py-2 text-xs font-semibold disabled:opacity-50"
        >
          {status?.gate3Enabled ? 'Turn my live switch (Gate 3) OFF' : 'Turn my live switch (Gate 3) ON'}
        </button>
        {!on && !confirming && (
          <button
            type="button"
            disabled={busy || !status?.gate3Enabled || !status?.vaultConnected}
            onClick={() => setConfirming(true)}
            className="rounded-md bg-rose-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
          >
            Enable my live bot…
          </button>
        )}
      </div>
      {!on && status && (!status.gate3Enabled || !status.vaultConnected) && (
        <p className="text-slate-600 dark:text-slate-300">
          To enable: connect your Kraken, turn your live switch ON, then enable your bot here.
          Travis&apos;s Gate 3 does not enable yours, and yours does not enable his.
        </p>
      )}
      {!on && confirming && limits && (
        <div className="space-y-2 rounded-lg border border-rose-500/50 bg-rose-500/10 p-3">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            Real money confirm: ALL 7 ALGORITHMS run orchestrated into one net decision (pairs
            and grid signal-only, VWAP/TWAP risk-only), bot trades BOTH ways on YOUR Kraken up
            to ${limits.bankrollCad} total exposure, ${limits.perTradeCad} per trade,{' '}
            {limits.maxTradesPerDay} trades a day total, and stops itself at $
            {limits.dailyLossStopCad} daily loss. Your manual orders are never touched. It starts
            checking immediately.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void post('/api/operator/live-bot/enable', {
                confirmBothWays: true,
                confirmSevenAlgo: true,
                confirmLimits: limits,
              })}
              className="rounded-md bg-rose-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              Yes — enable my live bot with those exact limits
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className="rounded-md border border-slate-400 px-3 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void post('/api/operator/live-bot/kill', {})}
          className="rounded-md bg-red-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          ■ KILL SWITCH — stop my bot now
        </button>
        {on && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void post('/api/operator/live-bot/disable', {})}
            className="rounded-md border border-slate-400 px-3 py-2 text-xs font-semibold disabled:opacity-50"
          >
            Disable my bot
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void refresh()}
          className="rounded-md border border-slate-400 px-3 py-2 text-xs font-semibold disabled:opacity-50"
        >
          Refresh status
        </button>
      </div>

      {status && status.log.length > 0 && (
        <div className="space-y-1 text-slate-600 dark:text-slate-300">
          <p className="font-semibold">Your bot log</p>
          {status.log.slice(0, 8).map((line, i) => (
            <p key={i} className="break-words">
              {new Date(line.at).toLocaleString()} — {line.msg}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
