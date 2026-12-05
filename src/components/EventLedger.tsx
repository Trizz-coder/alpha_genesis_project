import React, { useMemo, useState } from 'react';
import { CheckCircle2, Search, XCircle } from 'lucide-react';
import { EvmState, TxRecord, formatUnits, shortAddr } from '../engine/evmSimulator';

interface EventLedgerProps {
  state: EvmState;
}

type LogFilter = 'All' | 'Wrapped' | 'Unwrapped' | 'AssetSupportUpdated' | 'Transfer' | 'Reverted';

export const EventLedger: React.FC<EventLedgerProps> = ({ state }) => {
  const [filter, setFilter] = useState<LogFilter>('All');
  const [query, setQuery] = useState('');

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.txLog.filter((tx) => {
      if (filter === 'Reverted' && tx.status !== 'Reverted') return false;
      if (
        filter !== 'All' &&
        filter !== 'Reverted' &&
        !tx.events.some((e) => e.name === filter)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        tx.fnName.toLowerCase().includes(q) ||
        tx.caller.toLowerCase().includes(q) ||
        (tx.revertReason && tx.revertReason.toLowerCase().includes(q)) ||
        tx.events.some((e) => e.name.toLowerCase().includes(q))
      );
    });
  }, [state.txLog, filter, query]);

  const filters: LogFilter[] = [
    'All',
    'Wrapped',
    'Unwrapped',
    'AssetSupportUpdated',
    'Transfer',
    'Reverted',
  ];

  const accountLabel = (addr: string) =>
    state.accounts.find((a) => a.address.toLowerCase() === addr.toLowerCase())?.label ||
    shortAddr(addr);

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
          {filters.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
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
            placeholder="Filter by function, revert, caller..."
            className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </div>
      </div>

      {/* Transaction & Event Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        {filteredLogs.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No transactions match your current filter
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Clear the search query or switch event filters to inspect recorded contract calls.
            </p>
            <button
              type="button"
              onClick={() => {
                setFilter('All');
                setQuery('');
              }}
              className="mt-4 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Show All Transactions
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredLogs.map((tx: TxRecord) => (
              <div key={tx.id} className="p-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-semibold ${
                        tx.status === 'Success'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {tx.status === 'Success' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      {tx.status}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tx.fnName}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span>Block #{tx.blockNumber.toLocaleString('en-US')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{tx.timestamp}</span>
                    <span aria-hidden="true">·</span>
                    <span>{tx.gasUsed.toLocaleString('en-US')} gas</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                  <span>
                    From: <span className="font-medium text-slate-800 dark:text-slate-200">{accountLabel(tx.caller)}</span>
                  </span>
                  {BigInt(tx.valueWei || '0') > 0n && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        msg.value: {formatUnits(tx.valueWei, 18, 6)} ETH
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-[11px] text-slate-500 truncate max-w-md">
                    calldata: {tx.calldata}
                  </span>
                </div>

                {tx.revertReason && (
                  <div className="rounded bg-red-50 px-3 py-2 font-mono text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
                    Revert: {tx.revertReason}
                  </div>
                )}

                {tx.note && (
                  <div className="rounded bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                    {tx.note}
                  </div>
                )}

                {tx.events.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {tx.events.map((ev, i) => (
                      <div
                        key={i}
                        className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
                      >
                        <span className="font-semibold text-sky-700 dark:text-sky-400">{ev.name}</span>{' '}
                        <span>
                          ({Object.entries(ev.args)
                            .map(([k, v]) => `${k}=${v.startsWith('0x') ? shortAddr(v) : v}`)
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
