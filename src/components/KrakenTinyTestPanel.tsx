import { useEffect, useState } from 'react';
import type { AlphaUser } from '../lib/alphaAuth';
import { apiRequest } from '../services/apiRequest';

// Owner-only tiny live Kraken test. Travis confirmed Jan 1, 2027: ONE market
// sell of exactly 0.00007 BTC -> CAD, CAD stays in Kraken, no withdrawal,
// open 0.00067 BTC limit sell at 76,544 CAD untouched. Two-step confirm:
// Review (server issues a one-time confirm token + estimate) then final tap.
// Server enforces owner + Gate 3 (Owner Live-Trading Switch) ON, fixed
// volume, one-time token, and a persistent one-shot claim.

interface PrepareResult {
  ok: boolean;
  volumeBtc: number;
  bidCad: number;
  estimatedCad: number;
  estimatedFeeCad: number;
  estimatedNetCad: number;
  confirmToken: string;
}

interface SellResult {
  ok: boolean;
  orderId: string;
  order?: { status: string; volExec: number; cost: number; fee: number; price: number } | null;
  balancesAfter?: { btc: string | null; cad: string | null } | null;
  note?: string;
}

export function KrakenTinyTestPanel({
  alphaUser,
  liveEnabledByOwner,
}: {
  alphaUser?: AlphaUser | null;
  liveEnabledByOwner: boolean;
}) {
  const isOwner = alphaUser?.role === 'owner';
  const [busy, setBusy] = useState(false);
  const [prepared, setPrepared] = useState<PrepareResult | null>(null);
  const [result, setResult] = useState<SellResult | null>(null);
  const [doneOrderId, setDoneOrderId] = useState<string | null>(null);
  const [alreadyDone, setAlreadyDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOwner) return;
    let cancelled = false;
    apiRequest<{ ok: boolean; done: boolean; orderId: string | null }>(
      '/api/kraken/tiny-test/status',
      { credentials: 'same-origin' },
    )
      .then((data) => {
        if (cancelled) return;
        if (data?.done) {
          setAlreadyDone(true);
          setDoneOrderId(data.orderId);
        }
      })
      .catch(() => {
        // status check is best-effort; server still enforces one-shot
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner]);

  if (!isOwner) return null;

  const review = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const data: any = await apiRequest('/api/kraken/tiny-test/prepare', {
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ liveEnabledByOwner }),
      });
      if (data?.ok === false) throw new Error(data?.error || 'Could not prepare the tiny test.');
      setPrepared(data as PrepareResult);
    } catch (err) {
      setPrepared(null);
      setError(err instanceof Error ? err.message : 'Could not prepare the tiny test.');
    } finally {
      setBusy(false);
    }
  };

  const sell = async () => {
    if (!prepared) return;
    setBusy(true);
    setError(null);
    try {
      const data: any = await apiRequest('/api/kraken/tiny-test/sell', {
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({
          liveEnabledByOwner,
          volume: 0.00007,
          confirmToken: prepared.confirmToken,
        }),
      });
      if (data?.ok === false) throw new Error(data?.error || 'Tiny live test sell failed.');
      setResult(data as SellResult);
      setAlreadyDone(true);
      setDoneOrderId((data as SellResult).orderId);
      setPrepared(null);
    } catch (err) {
      setPrepared(null);
      setError(err instanceof Error ? err.message : 'Tiny live test sell failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-xs space-y-3">
      <div>
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Tiny Live Test · Sell Only
        </p>
        <p className="mt-0.5 text-slate-600 dark:text-slate-300">
          Real money, one trade only: market sell exactly{' '}
          <span className="font-mono font-bold">0.00007 BTC</span> (about $5 CAD) to CAD on
          Kraken. The CAD stays in your Kraken account — no bank withdrawal, no cash-out fee.
          Your open 0.00067 BTC sell at 76,544 CAD is not touched. Gate 3 (Owner Live-Trading
          Switch) must be ON.
        </p>
      </div>

      {alreadyDone && !result ? (
        <p className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          Tiny live test already ran once{doneOrderId ? ` (order ${doneOrderId})` : ''}. One
          trade only — it will not run again. Turn Gate 3 back OFF if it is still on.
        </p>
      ) : null}

      {!liveEnabledByOwner && !alreadyDone ? (
        <p className="rounded-lg border border-slate-300 bg-slate-50 p-3 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          Gate 3 is OFF, so this test is locked. To unlock: in the{' '}
          <span className="font-semibold">Real-Money Gates</span> panel on this screen, tap{' '}
          <span className="font-semibold">Enable Live Kraken Cash-Out</span> (that is the Owner
          Live-Trading Switch). Then come back here. Turn it back OFF right after the test.
        </p>
      ) : null}

      {error ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {error}
        </p>
      ) : null}

      {result ? (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200 space-y-1">
          <p className="font-semibold">Tiny live test placed. Order {result.orderId}</p>
          {result.order ? (
            <p>
              Status {result.order.status} · filled {result.order.volExec} BTC · cost{' '}
              {result.order.cost} CAD · fee {result.order.fee} CAD · price {result.order.price}{' '}
              CAD
            </p>
          ) : null}
          {result.balancesAfter ? (
            <p>
              Kraken now: BTC {result.balancesAfter.btc ?? '—'} · CAD{' '}
              {result.balancesAfter.cad ?? '—'}
            </p>
          ) : null}
          <p>{result.note || 'CAD stays in Kraken. Turn Gate 3 back OFF now.'}</p>
        </div>
      ) : null}

      {!alreadyDone && !prepared ? (
        <button
          type="button"
          onClick={() => void review()}
          disabled={busy || !liveEnabledByOwner}
          className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 min-h-[44px]"
        >
          {busy ? 'Preparing…' : 'Review tiny sell (0.00007 BTC)'}
        </button>
      ) : null}

      {prepared ? (
        <div className="space-y-2">
          <p className="text-slate-700 dark:text-slate-200">
            Confirm exact trade: sell <span className="font-mono font-bold">0.00007 BTC</span>{' '}
            at market (bid about {prepared.bidCad.toLocaleString()} CAD). Estimated{' '}
            {prepared.estimatedCad.toFixed(2)} CAD, estimated fee{' '}
            {prepared.estimatedFeeCad.toFixed(2)} CAD, about{' '}
            {prepared.estimatedNetCad.toFixed(2)} CAD stays in Kraken. This confirm expires in
            2 minutes and works once.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void sell()}
              disabled={busy || !liveEnabledByOwner}
              className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 min-h-[44px]"
            >
              {busy ? 'Selling…' : 'Sell 0.00007 BTC now — real money'}
            </button>
            <button
              type="button"
              onClick={() => setPrepared(null)}
              disabled={busy}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50 min-h-[44px] dark:border-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
