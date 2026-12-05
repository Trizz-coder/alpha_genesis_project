import React, { useState } from 'react';
import { Check, CheckCircle2, Copy, History, XCircle } from 'lucide-react';
import {
  SimAccount,
  TxRecord,
  formatUnits,
  getEvmTxHash,
  shortAddr,
} from '../engine/evmSimulator';

interface EvmTransactionHistoryProps {
  txLog: TxRecord[];
  accounts: SimAccount[];
}

export const EvmTransactionHistory: React.FC<EvmTransactionHistoryProps> = ({
  txLog,
  accounts,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const recentTransactions = txLog.slice(0, 10);

  const accountLabel = (addr: string) =>
    accounts.find((a) => a.address.toLowerCase() === addr.toLowerCase())?.label.split(' ')[0] ||
    shortAddr(addr);

  const handleCopyHash = async (txId: string, hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedId(txId);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === txId ? null : prev));
      }, 1500);
    } catch {
      // ignore clipboard unavailability
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-sky-700 dark:text-sky-400" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Transaction History
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Scrollable log of the last {recentTransactions.length} EVM vault transaction
              {recentTransactions.length === 1 ? '' : 's'} (max 10)
            </p>
          </div>
        </div>
        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          {txLog.length} total recorded
        </span>
      </div>

      {recentTransactions.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
          No EVM transactions recorded yet. Execute a vault action above to see it logged here.
        </div>
      ) : (
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {recentTransactions.map((tx) => {
            const txHash = getEvmTxHash(tx);
            const isSuccess = tx.status === 'Success';
            const valueBig = BigInt(tx.valueWei || '0');
            return (
              <div
                key={tx.id}
                className="px-5 py-3 space-y-1.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold shrink-0 ${
                        isSuccess
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                          : 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {isSuccess ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      {isSuccess ? 'Success' : 'Failed'}
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {tx.fnName}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    <span>#{tx.blockNumber.toLocaleString('en-US')}</span>
                    <span aria-hidden="true">·</span>
                    <span>{tx.timestamp}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-1.5 font-mono min-w-0">
                    <span className="text-slate-400 dark:text-slate-500">Tx:</span>
                    <span
                      className="text-slate-700 dark:text-slate-300 truncate"
                      title={txHash}
                    >
                      {txHash.slice(0, 12)}...{txHash.slice(-8)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyHash(tx.id, txHash)}
                      aria-label={`Copy transaction hash ${txHash}`}
                      title="Copy full transaction hash"
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    >
                      {copiedId === tx.id ? (
                        <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                    <span>{accountLabel(tx.caller)}</span>
                    {valueBig > 0n && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatUnits(valueBig, 18, 4)} ETH</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{tx.gasUsed.toLocaleString('en-US')} gas</span>
                  </div>
                </div>

                {!isSuccess && tx.revertReason && (
                  <div className="font-mono text-[11px] text-rose-600 dark:text-rose-400 truncate" title={tx.revertReason}>
                    Revert: {tx.revertReason}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
