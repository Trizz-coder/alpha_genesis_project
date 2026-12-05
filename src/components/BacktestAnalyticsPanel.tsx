import React, { useMemo, useState } from 'react';
import { BarChart3, Download, FlaskConical, TrendingUp } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CryptoSymbol } from '../engine/cryptoPlatformSimulator';
import { PriceBar, RiskProfile } from '../engine/tradeInsights';
import {
  PaperTradeLedgerRow,
  buildTradesCsv,
  computePortfolioAnalytics,
  runStrategyBacktest,
} from '../engine/tradingPlatformEngine';

interface BacktestAnalyticsPanelProps {
  selectedSymbol: CryptoSymbol;
  bars: PriceBar[];
  riskProfile: RiskProfile;
  paperLedger: PaperTradeLedgerRow[];
}

const CHART_MARGIN = { top: 6, right: 8, left: 0, bottom: 0 };
const AXIS_TICK = { fontSize: 10, fill: '#94a3b8' };
const Y_DOMAIN: ['auto', 'auto'] = ['auto', 'auto'];
const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: 'rgba(15, 23, 42, 0.92)',
  borderColor: 'rgba(148, 163, 184, 0.25)',
  borderRadius: '8px',
  fontSize: '11px',
};
const formatEquityTooltip = (v: unknown) => [
  `$${Number(v ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
  'Paper Equity',
];
const formatPnlTooltip = (v: unknown) => [`$${Number(v ?? 0).toFixed(2)}`, 'Cumulative P&L'];

export const BacktestAnalyticsPanel: React.FC<BacktestAnalyticsPanelProps> = React.memo(({
  selectedSymbol,
  bars,
  riskProfile,
  paperLedger,
}) => {
  const [backtestProfile, setBacktestProfile] = useState<RiskProfile>(riskProfile);

  const backtest = useMemo(
    () =>
      runStrategyBacktest({
        bars,
        symbol: selectedSymbol,
        profile: backtestProfile,
        initialCapitalUsd: 10000,
      }),
    [bars, selectedSymbol, backtestProfile]
  );

  const analytics = useMemo(() => computePortfolioAnalytics(paperLedger), [paperLedger]);

  const handleExportCsv = () => {
    const csv = buildTradesCsv(paperLedger);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alpha-genesis-paper-trades-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(paperLedger, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alpha-genesis-paper-trades-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Past Strategy Backtesting */}
      <div className="lg:col-span-6 min-w-0 glass-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-3 dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-sky-500" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Strategy Backtest · {selectedSymbol} ({backtest.barsTested} bars)
              </h3>
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                {backtest.disclaimer}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {(['conservative', 'moderate', 'aggressive'] as RiskProfile[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setBacktestProfile(mode)}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium capitalize ${
                  backtestProfile === mode
                    ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    : 'border-slate-300 bg-white/70 text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums text-xs">
          <div className="glass-subpanel rounded-lg p-3">
            <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Past Return</div>
            <div
              className={`mt-1 text-sm font-bold ${
                backtest.totalReturnPct >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {backtest.totalReturnPct >= 0 ? '+' : ''}
              {backtest.totalReturnPct.toFixed(2)}%
            </div>
          </div>
          <div className="glass-subpanel rounded-lg p-3">
            <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Win Rate</div>
            <div className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100">
              {backtest.winRatePct.toFixed(1)}%
            </div>
          </div>
          <div className="glass-subpanel rounded-lg p-3">
            <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Max Drawdown</div>
            <div className="mt-1 text-sm font-bold text-rose-600 dark:text-rose-400">
              -{backtest.maxDrawdownPct.toFixed(2)}%
            </div>
          </div>
          <div className="glass-subpanel rounded-lg p-3">
            <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Paper Trades</div>
            <div className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100">
              {backtest.tradesCount} ({backtest.wins}W/{backtest.losses}L)
            </div>
          </div>
        </div>

        <div className="h-44 w-full min-w-0">
          {backtest.equityCurve.length > 0 ? (
            <ResponsiveContainer width="100%" height={176} debounce={50}>
              <AreaChart data={backtest.equityCurve} margin={CHART_MARGIN}>
                <defs>
                  <linearGradient id="btEquityFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.16} vertical={false} />
                <XAxis dataKey="bar" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis domain={Y_DOMAIN} tick={AXIS_TICK} axisLine={false} tickLine={false} width={54} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={formatEquityTooltip} />
                <Area
                  type="monotone"
                  dataKey="strategyEquity"
                  stroke="#38bdf8"
                  strokeWidth={2}
                  fill="url(#btEquityFill)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
              Waiting for historical bar data...
            </div>
          )}
        </div>
      </div>

      {/* Portfolio P&L Analytics & Export */}
      <div className="lg:col-span-6 min-w-0 glass-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-3 dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-emerald-500" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Paper Portfolio Analytics &amp; Trade Export
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Cumulative P&amp;L, peak drawdown, and exportable paper trade history.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Download className="h-3 w-3" />
              CSV
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white/80 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Download className="h-3 w-3" />
              JSON
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums text-xs">
          <div className="glass-subpanel rounded-lg p-3">
            <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Realized P&amp;L</div>
            <div
              className={`mt-1 text-sm font-bold ${
                analytics.realizedPnlUsd >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {analytics.realizedPnlUsd >= 0 ? '+' : '-'}${Math.abs(analytics.realizedPnlUsd).toFixed(2)}
            </div>
          </div>
          <div className="glass-subpanel rounded-lg p-3">
            <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Best Trade</div>
            <div className="mt-1 text-sm font-bold text-emerald-600 dark:text-emerald-400">
              +${analytics.bestTradeUsd.toFixed(2)}
            </div>
          </div>
          <div className="glass-subpanel rounded-lg p-3">
            <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Worst Trade</div>
            <div className="mt-1 text-sm font-bold text-rose-600 dark:text-rose-400">
              -${Math.abs(analytics.worstTradeUsd).toFixed(2)}
            </div>
          </div>
          <div className="glass-subpanel rounded-lg p-3">
            <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Max Drawdown</div>
            <div className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100">
              {analytics.maxDrawdownPct.toFixed(2)}%
            </div>
          </div>
        </div>

        <div className="h-44 w-full min-w-0">
          {analytics.equitySeries.length > 0 ? (
            <ResponsiveContainer width="100%" height={176} debounce={50}>
              <AreaChart data={analytics.equitySeries} margin={CHART_MARGIN}>
                <defs>
                  <linearGradient id="pnlCurveFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.16} vertical={false} />
                <XAxis dataKey="index" tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis domain={Y_DOMAIN} tick={AXIS_TICK} axisLine={false} tickLine={false} width={54} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={formatPnlTooltip} />
                <Area
                  type="monotone"
                  dataKey="cumulativePnl"
                  stroke="#10b981"
                  strokeWidth={2}
                  fill="url(#pnlCurveFill)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full glass-subpanel rounded-lg flex flex-col items-center justify-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <TrendingUp className="h-4 w-4 text-emerald-500" />
              <span>Execute paper trades to plot your cumulative P&amp;L curve and drawdown.</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
});
