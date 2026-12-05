import React, { useState } from 'react';
import { Bell, BellRing, Plus, Trash2 } from 'lucide-react';
import { PriceAlert } from '../engine/tradingPlatformEngine';

interface PriceAlertsPanelProps {
  alerts: PriceAlert[];
  availableSymbols: Array<{ symbol: string; kind: 'crypto' | 'stock'; currentPrice: number }>;
  onAddAlert: (alert: Omit<PriceAlert, 'id' | 'active' | 'createdAt'>) => void;
  onDeleteAlert: (id: string) => void;
}

export const PriceAlertsPanel: React.FC<PriceAlertsPanelProps> = ({
  alerts,
  availableSymbols,
  onAddAlert,
  onDeleteAlert,
}) => {
  const firstSym = availableSymbols[0]?.symbol || 'BTC';
  const [symbol, setSymbol] = useState<string>(firstSym);
  const [condition, setCondition] = useState<'above' | 'below'>('above');
  const [targetInput, setTargetInput] = useState<string>('');

  const selectedEntry = availableSymbols.find((s) => s.symbol === symbol) || availableSymbols[0];
  const refPrice = selectedEntry?.currentPrice || 0;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const target = Number(targetInput);
    if (!Number.isFinite(target) || target <= 0 || !selectedEntry) return;
    onAddAlert({
      symbol: selectedEntry.symbol,
      assetKind: selectedEntry.kind,
      condition,
      targetPrice: target,
    });
    setTargetInput('');
  };

  return (
    <section className="glass-panel rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-3.5 dark:border-slate-800/80">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-sky-500" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Live Price Alerts (Watch-Only)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Triggers an in-app alert banner when a live quote crosses your price. Alerts never auto-trade.
            </p>
          </div>
        </div>
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          {alerts.filter((a) => a.active).length} Active
        </span>
      </div>

      <div className="p-5 space-y-4">
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 text-xs">
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="sm:col-span-4 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
          >
            {availableSymbols.map((item) => (
              <option key={`${item.kind}-${item.symbol}`} value={item.symbol}>
                {item.symbol} (${item.currentPrice.toLocaleString('en-US', { maximumFractionDigits: 2 })})
              </option>
            ))}
          </select>

          <select
            value={condition}
            onChange={(e) => setCondition(e.target.value as 'above' | 'below')}
            className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
          >
            <option value="above">Crosses Above</option>
            <option value="below">Crosses Below</option>
          </select>

          <input
            type="number"
            min="0"
            step="any"
            placeholder={refPrice > 0 ? `e.g. ${(refPrice * (condition === 'above' ? 1.02 : 0.98)).toFixed(2)}` : 'Target USD'}
            value={targetInput}
            onChange={(e) => setTargetInput(e.target.value)}
            className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
          />

          <button
            type="submit"
            disabled={!targetInput || Number(targetInput) <= 0}
            className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40 whitespace-nowrap min-h-[40px]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Alert
          </button>
        </form>

        {alerts.length === 0 ? (
          <div className="glass-subpanel rounded-lg p-4 text-xs text-slate-500 dark:text-slate-400">
            No price alerts set yet. Add a target above or below the current spot price to get notified in real time.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70 max-h-60 overflow-y-auto text-xs">
            {alerts.map((alert) => (
              <div key={alert.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  {alert.triggeredAt ? (
                    <BellRing className="h-4 w-4 text-emerald-500 shrink-0" />
                  ) : (
                    <Bell className="h-4 w-4 text-sky-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {alert.symbol} {alert.condition === 'above' ? '≥' : '≤'} $
                      {alert.targetPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {alert.triggeredAt
                        ? `Triggered at ${alert.triggeredAt} ($${alert.triggeredPrice?.toFixed(2)})`
                        : `Watching (${alert.assetKind}) · Created ${alert.createdAt}`}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteAlert(alert.id)}
                  aria-label={`Delete alert for ${alert.symbol}`}
                  className="rounded-md p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-500 shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
