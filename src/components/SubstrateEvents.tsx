import React, { useMemo, useState } from 'react';
import { CheckCircle2, Search, XCircle } from 'lucide-react';
import { ExtrinsicRecord, SubstrateState, shortSs58 } from '../engine/substrateSimulator';

interface SubstrateEventsProps {
  state: SubstrateState;
}

type FrameFilter =
  | 'All'
  | 'ReservesAttested'
  | 'WrappedMinted'
  | 'ClaimCreated'
  | 'ClaimSettled'
  | 'ClaimReclaimed'
  | 'RouteUpdated'
  | 'PauseStateChanged'
  | 'DispatchError';

export const SubstrateEvents: React.FC<SubstrateEventsProps> = ({ state }) => {
  const [filter, setFilter] = useState<FrameFilter>('All');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.extrinsicLog.filter((rec) => {
      if (filter === 'DispatchError' && rec.outcome !== 'Err') return false;
      if (
        filter !== 'All' &&
        filter !== 'DispatchError' &&
        !rec.events.some((e) => e.variant === filter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        rec.callName.toLowerCase().includes(q) ||
        rec.caller.toLowerCase().includes(q) ||
        (rec.dispatchError && rec.dispatchError.toLowerCase().includes(q)) ||
        rec.events.some((e) => e.variant.toLowerCase().includes(q))
      );
    });
  }, [state.extrinsicLog, filter, query]);

  const filters: FrameFilter[] = [
    'All',
    'ReservesAttested',
    'WrappedMinted',
    'ClaimCreated',
    'ClaimSettled',
    'ClaimReclaimed',
    'RouteUpdated',
    'PauseStateChanged',
    'DispatchError',
  ];

  const accountLabel = (ss58: string) =>
    state.accounts.find((a) => a.ss58 === ss58)?.label || shortSs58(ss58);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
          {filters.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                filter === f
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {f}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter extrinsic, error, origin..."
            className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No extrinsics match your filter
            </p>
            <button
              type="button"
              onClick={() => {
                setFilter('All');
                setQuery('');
              }}
              className="mt-4 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Reset Filter
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((rec: ExtrinsicRecord) => (
              <div key={rec.id} className="p-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-semibold ${
                        rec.outcome === 'Ok'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {rec.outcome === 'Ok' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      {rec.outcome === 'Ok' ? 'Ok(())' : 'Err'}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {rec.callName}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span>Block #{rec.blockNumber.toLocaleString('en-US')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{rec.timestamp}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                  <span>
                    Signer:{' '}
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {accountLabel(rec.caller)} ({shortSs58(rec.caller)})
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[11px] text-slate-500 truncate max-w-md">
                    call_hex: {rec.encodedHex}
                  </span>
                </div>

                {rec.dispatchError && (
                  <div className="rounded bg-red-50 px-3 py-2 font-mono text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
                    DispatchError: {rec.dispatchError}
                  </div>
                )}

                {rec.note && (
                  <div className="rounded bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                    {rec.note}
                  </div>
                )}

                {rec.events.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {rec.events.map((ev, i) => (
                      <div
                        key={i}
                        className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
                      >
                        <span className="font-semibold text-sky-700 dark:text-sky-400">
                          {ev.pallet}.{ev.variant}
                        </span>{' '}
                        <span>
                          ({Object.entries(ev.fields)
                            .map(([k, v]) => `${k}: ${v}`)
                            .join(', ')})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
