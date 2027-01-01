import { useState } from 'react';
import type { AlphaUser } from '../lib/alphaAuth';
import { apiRequest } from '../services/apiRequest';

// Owner-only, read-only Kraken balance check. Calls GET /api/kraken/balance,
// which the server gates to the owner session / owner token and which only
// reads Kraken's private Balance endpoint. No order, withdraw, or Gate 3
// change is possible from here. Renders nothing for non-owner accounts.

interface KrakenBalanceRow {
  asset: string;
  krakenAsset: string;
  amount: string;
}

interface KrakenBalanceResult {
  ok: boolean;
  krakenConfigured: boolean;
  balances?: KrakenBalanceRow[];
  checkedAt?: string;
  error?: string;
}

export function KrakenBalancePanel({ alphaUser }: { alphaUser?: AlphaUser | null }) {
  const isOwner = alphaUser?.role === 'owner';
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<KrakenBalanceResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!isOwner) return null;

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      const data: any = await apiRequest('/api/kraken/balance', {
        credentials: 'same-origin',
      });
      if (data?.ok === false) throw new Error(data?.error || 'Kraken balance check failed.');
      setResult(data as KrakenBalanceResult);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Kraken balance check failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-4 text-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Kraken Balance Check · Read-Only
          </p>
          <p className="mt-0.5 text-slate-600 dark:text-slate-300">
            Owner only. Reads your Kraken balance to prove the app key works. No trade placed,
            no withdrawal, Gate 3 stays OFF.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void check()}
          disabled={busy}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 min-h-[44px]"
        >
          {busy ? 'Checking…' : 'Check Kraken Balance'}
        </button>
      </div>

      {error ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {error}
        </p>
      ) : null}

      {result?.balances ? (
        <div className="space-y-1">
          {result.balances.length === 0 ? (
            <p className="text-slate-600 dark:text-slate-300">
              Kraken answered: no balances on this account.
            </p>
          ) : (
            result.balances.map((row) => (
              <div
                key={row.krakenAsset}
                className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200/60 py-1.5 last:border-0 dark:border-slate-700/60"
              >
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                  {row.asset}
                </span>
                <span className="font-mono text-sm text-slate-900 dark:text-slate-100">
                  {row.amount} {row.asset}
                </span>
              </div>
            ))
          )}
          <p className="pt-1 text-slate-500 dark:text-slate-400">
            Read-only check{result.checkedAt ? ` · ${new Date(result.checkedAt).toLocaleString()}` : ''}.
            Kraken accepted the app key. No money moved.
          </p>
        </div>
      ) : null}
    </div>
  );
}
