import { useCallback, useEffect, useRef, useState } from 'react';
import type { AlphaUser } from '../lib/alphaAuth';
import { apiRequest } from '../services/apiRequest';

// Owner-only Swing Bot panel — see and control the Kraken BTC/CAD
// swing-rotation bot (server/swingBot.ts) from inside Alpha Genesis.
// Renders nothing for non-owner accounts; the server enforces owner
// sign-in on every /api/swing-bot/* endpoint too. No secrets are ever
// returned by those endpoints or shown here.

interface SwingOpenOrder {
  txid: string;
  side: string;
  priceCad: string;
  volumeBtc: string;
}

interface SwingStatus {
  ok: boolean;
  enabled: boolean;
  dryRun: boolean;
  keysConfigured: boolean;
  pair: string;
  intervalMinutes: number;
  maxNotionalCad: number;
  swingPct: number;
  stage: 'idle' | 'awaiting_sell_fill' | 'awaiting_buy_fill' | 'halted';
  halted: boolean;
  haltReason: string | null;
  baselineCad: number;
  sellPriceCad: number | null;
  buyPriceCad: number | null;
  orderTxid: string | null;
  cyclesCompleted: number;
  openOrders: SwingOpenOrder[];
  lastCheckAt: string | null;
  lastAction: string | null;
  canControl?: boolean;
}

const card =
  'rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60';
const btn =
  'rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const btnNeutral =
  'rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200';
const btnDanger =
  'rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

function cad(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${Math.round(value).toLocaleString('en-CA')} CAD`;
}

function stageLabel(status: SwingStatus): string {
  if (status.halted || status.stage === 'halted') {
    return `Stopped${status.haltReason ? ` — ${status.haltReason}` : ''}`;
  }
  switch (status.stage) {
    case 'awaiting_sell_fill':
      return `Waiting for sell to fill at ${cad(status.sellPriceCad)}`;
    case 'awaiting_buy_fill':
      return `Sold. Waiting to buy back at ${cad(status.buyPriceCad)}`;
    case 'idle':
    default:
      return status.enabled
        ? 'Ready — will check Kraken and start or adopt the cycle'
        : 'Bot is turned off';
  }
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 py-2 last:border-0 dark:border-slate-800">
      <span className="text-xs uppercase tracking-wide text-slate-500">{label}</span>
      <span className="text-sm font-semibold">{value}</span>
    </div>
  );
}

export function SwingBotPanel({ alphaUser }: { alphaUser: AlphaUser | null }) {
  const isOwner = alphaUser?.role === 'owner';
  const [status, setStatus] = useState<SwingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!isOwner) return;
    try {
      const result: any = await apiRequest('/api/swing-bot/status', {
        credentials: 'same-origin',
      });
      if (result?.ok === false) throw new Error(result?.error || 'Bot status unavailable');
      if (mounted.current) {
        setStatus(result as SwingStatus);
        setError(null);
      }
    } catch (err) {
      if (mounted.current) {
        setError(err instanceof Error ? err.message : 'Bot status unavailable');
      }
    }
  }, [isOwner]);

  useEffect(() => {
    if (!isOwner) return;
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [isOwner, refresh]);

  const act = useCallback(
    async (name: string, path: string, confirmText?: string) => {
      if (confirmText && !window.confirm(confirmText)) return;
      setBusy(name);
      setNotice(null);
      setError(null);
      try {
        const result: any = await apiRequest(path, {
          method: 'POST',
          credentials: 'same-origin',
        });
        if (result?.status) setStatus(result.status as SwingStatus);
        if (result?.ok === false) {
          setError(result?.action || result?.error || 'That did not work.');
        } else {
          setNotice(result?.action || 'Done.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'That did not work.');
      } finally {
        if (mounted.current) setBusy(null);
        void refresh();
      }
    },
    [refresh],
  );

  // Invisible to free/premium/signed-out users.
  if (!isOwner) return null;

  const dryRun = status?.dryRun ?? true;

  return (
    <div className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Swing Bot — Kraken BTC/CAD</h2>
          <p className="mt-1 text-sm text-slate-500">
            Buy low, sell high, wait for the dip, buy low again. Sells half at +4%, buys back
            4% lower. Owners can view; only the primary owner controls it — this bot trades
            the primary owner&apos;s Kraken account. Per-owner bots are a later phase.
          </p>
        </div>
        <span
          className={
            dryRun
              ? 'rounded-full bg-amber-100 px-3 py-1 text-sm font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-200'
              : 'rounded-full bg-red-100 px-3 py-1 text-sm font-bold text-red-800 dark:bg-red-950 dark:text-red-200'
          }
        >
          {status ? (dryRun ? 'DRY-RUN — practice, no real orders' : 'LIVE — real orders') : '…'}
        </span>
      </div>

      {error ? (
        <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mt-4 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          {notice}
        </p>
      ) : null}
      {!status && !error ? (
        <p className="mt-4 text-sm text-slate-500">Loading bot status…</p>
      ) : null}

      {status ? (
        <>
          <p className="mt-4 text-base font-semibold">{stageLabel(status)}</p>
          <div className="mt-2">
            <Row label="Bot" value={status.enabled ? 'On' : 'Off'} />
            <Row
              label="Mode"
              value={status.dryRun ? 'Dry-run (practice only)' : 'Live (real orders)'}
            />
            <Row
              label="Kraken keys"
              value={status.keysConfigured ? 'Connected' : 'Not set up in Render'}
            />
            <Row label="Sell half at" value={cad(status.sellPriceCad)} />
            <Row label="Buy back at" value={cad(status.buyPriceCad)} />
            <Row label="Cycle baseline" value={cad(status.baselineCad)} />
            <Row label="Rotations finished" value={String(status.cyclesCompleted)} />
            <Row
              label="Checks Kraken"
              value={`Every ${status.intervalMinutes} min while the app is awake`}
            />
            <Row
              label="Last check"
              value={
                status.lastCheckAt
                  ? new Date(status.lastCheckAt).toLocaleString()
                  : 'Not yet'
              }
            />
          </div>

          {status.openOrders.length > 0 ? (
            <div className="mt-4">
              <h3 className="mb-2 text-sm font-semibold">Open order on Kraken</h3>
              {status.openOrders.map((order) => (
                <p key={order.txid} className="text-sm text-slate-600 dark:text-slate-300">
                  {order.side === 'sell' ? 'Sell' : 'Buy'} {order.volumeBtc} BTC at{' '}
                  {cad(Number(order.priceCad))} ({order.txid})
                </p>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">
              No open BTC/CAD order seen at last check.
            </p>
          )}

          {status.lastAction ? (
            <p className="mt-4 rounded-lg bg-slate-100 p-3 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              Last bot note: {status.lastAction}
            </p>
          ) : null}
        </>
      ) : null}

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          className={btnNeutral}
          disabled={busy !== null}
          onClick={() => void refresh()}
        >
          Refresh
        </button>
        {status?.canControl ? (
          <>
        <button
          type="button"
          className={btn}
          disabled={busy !== null}
          onClick={() => void act('run', '/api/swing-bot/run-once')}
        >
          {busy === 'run' ? 'Checking…' : 'Run check now'}
        </button>
        {status?.halted ? (
          <button
            type="button"
            className={btn}
            disabled={busy !== null}
            onClick={() =>
              void act(
                'resume',
                '/api/swing-bot/resume',
                'Resume the swing bot? It will re-check Kraken before placing any order, so it cannot duplicate an existing order.',
              )
            }
          >
            {busy === 'resume' ? 'Resuming…' : 'Resume bot'}
          </button>
        ) : (
          <button
            type="button"
            className={btnDanger}
            disabled={busy !== null}
            onClick={() =>
              void act(
                'kill',
                '/api/swing-bot/kill',
                'Stop the swing bot? It will not place new orders. Any order already resting on Kraken stays there until it fills or you cancel it on Kraken.',
              )
            }
          >
            {busy === 'kill' ? 'Stopping…' : 'Kill switch — stop bot'}
          </button>
        )}
          </>
        ) : (
          <p className="text-sm text-slate-500">View only — primary owner controls this bot.</p>
        )}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Going live is a Render setting (SWING_BOT_DRY_RUN=false), not a button here, so it
        can&apos;t happen by accident. The Kraken key can trade but cannot withdraw funds.
      </p>
    </div>
  );
}
