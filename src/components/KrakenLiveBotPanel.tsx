import { useCallback, useEffect, useState } from 'react';
import type { AlphaUser } from '../lib/alphaAuth';
import { apiRequest } from '../services/apiRequest';

// Owner-only live-money Kraken trading bot panel. Server hard-codes Travis's
// confirmed limits ($30 bankroll cap / $10 per trade / 10 trades per day /
// $3 daily loss stop); this panel only displays state and sends the owner's
// enable (Gate 3 + exact-limits confirm) or kill/disable. Default OFF.

interface LiveBotStatus {
  ok: boolean;
  enabled: boolean;
  killed: boolean;
  limits: { bankrollCad: number; perTradeCad: number; maxTradesPerDay: number; dailyLossStopCad: number };
  strategy: string;
  botBtc: number;
  netSpentCad: number;
  allocBtc: number;
  soldBtc: number;
  botCadProceeds: number;
  avgSellPrice: number | null;
  exposureCad: number;
  openLeg: string | null;
  openOrder: { txid: string; side: string; volume: number; price: number } | null;
  today: { day: string; trades: number; pnlCad: number };
  lastTickAt: string | null;
  lastSignal: string | null;
  orchestration: {
    at: string;
    regime: string;
    netScore: number;
    decision: string;
    threshold: number;
    atrPct: number;
    stopPct: number;
    reason: string;
    votes: Array<{
      algoId: string; label: string; role: string; score: number;
      effectiveWeight: number; contribution: number; note: string;
    }>;
  } | null;
  persisted: boolean;
  krakenConfigured: boolean;
  log: Array<{ at: string; msg: string }>;
  error?: string;
}

const LIMITS = { bankrollCad: 30, perTradeCad: 10, maxTradesPerDay: 10, dailyLossStopCad: 3 };

export function KrakenLiveBotPanel({
  alphaUser,
  liveEnabledByOwner,
}: {
  alphaUser?: AlphaUser | null;
  liveEnabledByOwner: boolean;
}) {
  const isOwner = alphaUser?.role === 'owner';
  const [status, setStatus] = useState<LiveBotStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data: any = await apiRequest('/api/kraken/live-bot/status', { credentials: 'same-origin' });
      if (data?.ok === false) throw new Error(data?.error || 'Live bot status failed.');
      setStatus(data as LiveBotStatus);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live bot status failed.');
    }
  }, []);

  useEffect(() => {
    if (isOwner) void refresh();
  }, [isOwner, refresh]);

  if (!isOwner) return null;

  const post = async (path: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const data: any = await apiRequest(path, {
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify(body),
      });
      if (data?.ok === false) throw new Error(data?.error || 'Live bot request failed.');
      setStatus(data as LiveBotStatus);
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live bot request failed.');
    } finally {
      setBusy(false);
    }
  };

  const on = Boolean(status?.enabled && !status?.killed);

  return (
    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Live Trading Bot · Kraken
          </p>
          <p className="mt-0.5 text-slate-600 dark:text-slate-300">
            Real money, BTC/CAD limit orders only. Hard limits: <strong>$30 bankroll cap</strong> ·{' '}
            <strong>$10 max per trade</strong> · <strong>10 trades max per day</strong> ·{' '}
            <strong>stops itself at $3 daily loss</strong>. No margin, no withdrawals. It trades
            both ways inside those limits and never touches your 76,544 sell order.
          </p>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
            on ? 'bg-rose-600 text-white' : 'bg-slate-600 text-white'
          }`}
        >
          {status ? (on ? 'BOT ON — LIVE' : status.killed ? 'KILLED / OFF' : 'OFF') : '…'}
        </span>
      </div>

      <p className="text-slate-600 dark:text-slate-300">
        Strategy: <strong>all 7 algorithms orchestrated</strong> into one net decision, both
        ways, hourly BTC/CAD, one rotation leg at a time. Trend, Mean Reversion, Momentum and
        Volatility Breakout vote directionally; Stat Arb/Pairs and Grid vote signal-only and
        never place their own orders; VWAP/TWAP only sets the ATR stop size. The market regime
        (TREND / MEAN_REVERT / HIGH_VOL_BREAKOUT / LOW_VOL_RANGE) weights each vote; net score
        inside ±0.25 means NO TRADE. Net ≥ +0.25 buys up to $10, net ≤ −0.25 sells up to $10
        of allocated available BTC. Exits on opposite net flip, +2%/−2% target, or ATR stop
        (clamped 1%–2.5%). Exposure capped at $30. Checks every 5 minutes while the app
        server is awake (free hosting sleeps when idle, so the bot pauses then). Strategy is
        unproven live — no profit promise.
      </p>

      {status?.orchestration && (
        <div className="space-y-1 rounded-lg border border-slate-400/40 p-3 text-slate-700 dark:text-slate-200">
          <p>
            <strong>7-algo decision:</strong> {status.orchestration.regime} regime · net{' '}
            {status.orchestration.netScore >= 0 ? '+' : ''}
            {status.orchestration.netScore.toFixed(2)} → {status.orchestration.decision}{' '}
            (threshold ±{status.orchestration.threshold}) · ATR stop{' '}
            {(status.orchestration.stopPct * 100).toFixed(2)}%
          </p>
          {status.orchestration.votes.map((v) => (
            <p key={v.algoId} className="break-words">
              {v.label} ({v.role}): vote {v.score >= 0 ? '+' : ''}{v.score.toFixed(2)} × weight{' '}
              {v.effectiveWeight.toFixed(2)} — {v.note}
            </p>
          ))}
          <p>{status.orchestration.reason}</p>
        </div>
      )}

      {status && (
        <div className="grid grid-cols-2 gap-2 text-slate-700 dark:text-slate-200 sm:grid-cols-4">
          <div>Today ({status.today.day})<br /><strong>{status.today.trades}/10 trades</strong></div>
          <div>Today P&amp;L<br /><strong>{status.today.pnlCad >= 0 ? '+' : ''}{status.today.pnlCad.toFixed(2)} CAD</strong></div>
          <div>Bot BTC (buy-low)<br /><strong>{status.botBtc.toFixed(8)}</strong></div>
          <div>Exposure of $30<br /><strong>{status.exposureCad.toFixed(2)} CAD</strong></div>
          <div>Allocated slice BTC<br /><strong>{status.allocBtc.toFixed(8)}</strong></div>
          <div>Sold, awaiting buy-back<br /><strong>{status.soldBtc.toFixed(8)} BTC</strong></div>
          <div>Bot CAD proceeds held<br /><strong>{status.botCadProceeds.toFixed(2)} CAD</strong></div>
          <div>Open leg<br /><strong>{status.openLeg ?? 'none'}</strong></div>
        </div>
      )}
      {status?.lastSignal && (
        <p className="text-slate-600 dark:text-slate-300">Last check: {status.lastSignal}</p>
      )}
      {status?.openOrder && (
        <p className="text-amber-700 dark:text-amber-300">
          Open bot order: {status.openOrder.side} {status.openOrder.volume.toFixed(8)} BTC @{' '}
          {status.openOrder.price.toFixed(1)} CAD ({status.openOrder.txid})
        </p>
      )}
      {status && !status.persisted && (
        <p className="text-amber-700 dark:text-amber-300">
          Note: bot state is in server memory only right now (database unavailable), so a restart
          resets counters. Limits still apply per run.
        </p>
      )}

      {error && <p className="font-medium text-rose-700 dark:text-rose-300">{error}</p>}

      {!on && !confirming && (
        <button
          type="button"
          disabled={busy || !liveEnabledByOwner}
          onClick={() => setConfirming(true)}
          className="rounded-md bg-rose-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          Enable live bot…
        </button>
      )}
      {!on && !liveEnabledByOwner && (
        <p className="text-slate-600 dark:text-slate-300">
          Gate 3 is OFF. In the <span className="font-semibold">Real-Money Gates</span> panel on
          this screen, tap <span className="font-semibold">Enable Live Kraken Cash-Out</span>{' '}
          (the Owner Live-Trading Switch) first, then enable the bot here.
        </p>
      )}
      {!on && confirming && (
        <div className="space-y-2 rounded-lg border border-rose-500/50 bg-rose-500/10 p-3">
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            Real money confirm: ALL 7 ALGORITHMS run orchestrated into one net decision (pairs
            and grid signal-only, VWAP/TWAP risk-only), bot trades BOTH ways (buy-low and
            sell-high/buy-back) up to $30 total exposure, $10 per trade, 10 trades a day total,
            and stops itself at $3 daily loss. Your 76,544 sell order is never touched. It
            starts checking immediately.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void post('/api/kraken/live-bot/enable', {
                  liveEnabledByOwner,
                  confirmBothWays: true,
                  confirmSevenAlgo: true,
                  confirmLimits: LIMITS,
                })
              }
              className="rounded-md bg-rose-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              Yes — enable live bot with those exact limits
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
          onClick={() => void post('/api/kraken/live-bot/kill', {})}
          className="rounded-md bg-red-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
        >
          ■ KILL SWITCH — stop bot now
        </button>
        {on && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void post('/api/kraken/live-bot/disable', {})}
            className="rounded-md border border-slate-400 px-3 py-2 text-xs font-semibold disabled:opacity-50"
          >
            Disable bot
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
          <p className="font-semibold">Bot log</p>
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
