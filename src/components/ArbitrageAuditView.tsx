import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ArbitrageBotConfig, ArbitrageScanRow } from '../engine/tradingBotsEngine';
import { TokenBadge } from './TokenBadges';

export interface ArbitrageAuditViewInput {
  symbol: string;
  buyVenueLabel: string;
  buyPrice: number | null;
  sellVenueLabel: string;
  sellPrice: number | null;
  notionalUsd: number;
  buyLegFeeBps: number;
  sellLegFeeBps: number;
  minNetProfitUsd?: number;
  sameVenueBlocked?: boolean;
}

export interface StandardizedArbitrageCalculation {
  validQuotes: boolean;
  unitSpreadUsd: number;
  grossGapPct: number;
  quantity: number;
  grossUsd: number;
  buyFeeUsd: number;
  sellFeeUsd: number;
  totalFeesUsd: number;
  netAfterFeeUsd: number;
  netAfterFeePct: number;
  meetsThreshold: boolean;
  verdict: string;
}

/**
 * Canonical calculation invariant: simulated Paper profit/loss is ALWAYS
 * calculated by subtracting estimated two-leg fees from the gross price gap.
 */
export function computeStandardizedArbitrageResult(
  input: ArbitrageAuditViewInput
): StandardizedArbitrageCalculation {
  const notional = Math.max(0, input.notionalUsd);
  const buyFeeBps = Math.max(0, input.buyLegFeeBps);
  const sellFeeBps = Math.max(0, input.sellLegFeeBps);
  const minThreshold = Math.max(0, input.minNetProfitUsd ?? 0);

  if (input.buyPrice === null || input.sellPrice === null || !(input.buyPrice > 0)) {
    return {
      validQuotes: false,
      unitSpreadUsd: 0,
      grossGapPct: 0,
      quantity: 0,
      grossUsd: 0,
      buyFeeUsd: 0,
      sellFeeUsd: 0,
      totalFeesUsd: 0,
      netAfterFeeUsd: 0,
      netAfterFeePct: 0,
      meetsThreshold: false,
      verdict: `Paper audit unavailable: ${input.buyVenueLabel} or ${input.sellVenueLabel} quote is offline.`,
    };
  }

  if (input.sameVenueBlocked) {
    const buyFeeUsd = (notional * buyFeeBps) / 10000;
    const sellFeeUsd = (notional * sellFeeBps) / 10000;
    const totalFeesUsd = buyFeeUsd + sellFeeUsd;
    const netAfterFeeUsd = 0 - totalFeesUsd;
    return {
      validQuotes: false,
      unitSpreadUsd: 0,
      grossGapPct: 0,
      quantity: notional / input.buyPrice,
      grossUsd: 0,
      buyFeeUsd,
      sellFeeUsd,
      totalFeesUsd,
      netAfterFeeUsd,
      netAfterFeePct: notional > 0 ? (netAfterFeeUsd / notional) * 100 : 0,
      meetsThreshold: false,
      verdict: `Same exchange selected (${input.buyVenueLabel}): $0.00 price gap minus $${totalFeesUsd.toFixed(2)} two-leg fees = -$${totalFeesUsd.toFixed(2)} Paper loss.`,
    };
  }

  const unitSpreadUsd = input.sellPrice - input.buyPrice;
  const grossGapPct = ((input.sellPrice - input.buyPrice) / input.buyPrice) * 100;
  const quantity = notional / input.buyPrice;
  const grossUsd = (notional * grossGapPct) / 100;
  const buyFeeUsd = (notional * buyFeeBps) / 10000;
  const sellFeeUsd = (Math.max(0, notional + grossUsd) * sellFeeBps) / 10000;
  const totalFeesUsd = buyFeeUsd + sellFeeUsd;
  const netAfterFeeUsd = grossUsd - totalFeesUsd;
  const netAfterFeePct = notional > 0 ? (netAfterFeeUsd / notional) * 100 : 0;
  const meetsThreshold = netAfterFeeUsd >= minThreshold;

  let verdict: string;
  if (grossUsd <= 0) {
    verdict = `Negative Paper spread (${grossGapPct.toFixed(3)}%): selling on ${input.sellVenueLabel} is lower than buying on ${input.buyVenueLabel}, plus -$${totalFeesUsd.toFixed(2)} fees.`;
  } else if (netAfterFeeUsd <= 0) {
    verdict = `Fees erase Paper spread: +$${grossUsd.toFixed(2)} gross gap minus $${totalFeesUsd.toFixed(2)} two-leg fees = -$${Math.abs(netAfterFeeUsd).toFixed(2)} Paper loss.`;
  } else if (!meetsThreshold) {
    verdict = `Thin Paper gain (+$${netAfterFeeUsd.toFixed(2)}) below $${minThreshold.toFixed(2)} threshold.`;
  } else {
    verdict = `Positive Paper result: +$${netAfterFeeUsd.toFixed(2)} net after $${totalFeesUsd.toFixed(2)} two-leg fees.`;
  }

  return {
    validQuotes: true,
    unitSpreadUsd,
    grossGapPct,
    quantity,
    grossUsd,
    buyFeeUsd,
    sellFeeUsd,
    totalFeesUsd,
    netAfterFeeUsd,
    netAfterFeePct,
    meetsThreshold,
    verdict,
  };
}

export const ArbitrageRiskDisclosureFooter: React.FC<{
  fetchedAt?: string | null;
  compact?: boolean;
}> = ({ fetchedAt, compact = false }) => (
  <footer
    aria-label="Paper arbitrage risk disclosure"
    className={`rounded-lg border border-amber-500/40 bg-amber-500/10 text-[11px] leading-relaxed text-amber-950 dark:text-amber-200 ${
      compact ? 'px-3 py-2.5 space-y-1' : 'px-4 py-3.5 space-y-1.5'
    }`}
  >
    <div className="font-semibold flex items-center gap-1.5">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      <span>Paper Arbitrage Risk Disclosure</span>
    </div>
    <p>
      Simulated arbitrage calculations use <strong>static fee assumptions</strong> (fixed
      basis-point estimates for both buy and sell legs) subtracted from the gross price gap (
      <span className="font-mono">Gross Gap − [Buy Fee + Sell Fee]</span>).
    </p>
    <p>
      These numbers <strong>do not reflect real-time execution latency or order book slippage</strong>{' '}
      and do not represent live market execution outcomes. They are{' '}
      <strong>intended only for paper-trading analysis</strong>.
      {fetchedAt
        ? ` Last quote snapshot: ${new Date(fetchedAt).toLocaleTimeString('en-US', {
            hour12: false,
          })}.`
        : ''}
    </p>
  </footer>
);

interface ArbitrageAuditViewProps extends Partial<ArbitrageAuditViewInput> {
  fetchedAt?: string | null;
  actionSlot?: React.ReactNode;
  variant?: 'cards' | 'compact' | 'table';
  // Optional props for variant="table"
  rows?: ArbitrageScanRow[];
  botConfig?: ArbitrageBotConfig;
  selectedSymbol?: ArbitrageScanRow['symbol'];
  onSelectSymbol?: (symbol: ArbitrageScanRow['symbol']) => void;
  onPaperTradeRow?: (row: ArbitrageScanRow) => void;
  loading?: boolean;
}

export const ArbitrageAuditView: React.FC<ArbitrageAuditViewProps> = ({
  symbol = 'BTC',
  buyVenueLabel = 'Buy Venue',
  buyPrice = null,
  sellVenueLabel = 'Sell Venue',
  sellPrice = null,
  notionalUsd = 1000,
  buyLegFeeBps = 40,
  sellLegFeeBps = 40,
  minNetProfitUsd,
  sameVenueBlocked,
  fetchedAt,
  actionSlot,
  variant = 'cards',
  rows = [],
  botConfig,
  selectedSymbol,
  onSelectSymbol,
  onPaperTradeRow,
  loading = false,
}) => {
  if (variant === 'table') {
    const cfgNotional = botConfig?.tradeNotionalUsd ?? notionalUsd;
    const cfgBuyBps = botConfig?.buyLegFeeBps ?? buyLegFeeBps;
    const cfgSellBps = botConfig?.sellLegFeeBps ?? sellLegFeeBps;
    const cfgMinNet = botConfig?.minNetProfitUsd ?? minNetProfitUsd ?? 0;

    const fmtVenue = (v: number | null) =>
      v === null
        ? 'Offline'
        : `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    return (
      <div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-5 py-2.5 font-medium">Asset</th>
                <th className="px-3 py-2.5 font-medium text-right">Coinbase (Live)</th>
                <th className="px-3 py-2.5 font-medium text-right">Kraken (Live)</th>
                <th className="px-3 py-2.5 font-medium text-right">CoinGecko (Live)</th>
                <th className="px-3 py-2.5 font-medium text-right">Gross Gap</th>
                <th className="px-3 py-2.5 font-medium text-right">2-Leg Fees</th>
                <th className="px-3 py-2.5 font-medium text-right">Paper Net P&amp;L</th>
                {onPaperTradeRow && (
                  <th className="px-5 py-2.5 font-medium text-right">Action</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row) => {
                const calc = computeStandardizedArbitrageResult({
                  symbol: row.symbol,
                  buyVenueLabel: row.bestBuyVenue || 'Buy Venue',
                  buyPrice: row.bestBuyPrice,
                  sellVenueLabel: row.bestSellVenue || 'Sell Venue',
                  sellPrice: row.bestSellPrice,
                  notionalUsd: cfgNotional,
                  buyLegFeeBps: cfgBuyBps,
                  sellLegFeeBps: cfgSellBps,
                  minNetProfitUsd: cfgMinNet,
                });

                return (
                  <tr
                    key={row.symbol}
                    onClick={() => onSelectSymbol?.(row.symbol)}
                    className={`cursor-pointer transition-colors ${
                      selectedSymbol === row.symbol
                        ? 'bg-sky-500/10'
                        : 'hover:bg-slate-100/60 dark:hover:bg-slate-800/35'
                    }`}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <TokenBadge ticker={row.symbol} size={20} />
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {row.symbol}
                          </div>
                          {row.errors.length > 0 && (
                            <div className="text-[10px] text-amber-700 dark:text-amber-400 flex items-center gap-1">
                              <AlertTriangle className="h-3 w-3" />
                              {row.errors[0]}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {fmtVenue(row.venues.coinbase)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {fmtVenue(row.venues.kraken)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {fmtVenue(row.venues.coingecko)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {calc.grossUsd >= 0 ? '+' : '-'}${Math.abs(calc.grossUsd).toFixed(2)} (
                      {calc.grossGapPct.toFixed(2)}%)
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      -${calc.totalFeesUsd.toFixed(2)}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono font-semibold tabular-nums ${
                        calc.netAfterFeeUsd > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      <div>
                        {calc.netAfterFeeUsd >= 0 ? '+' : '-'}$
                        {Math.abs(calc.netAfterFeeUsd).toFixed(2)} ({calc.netAfterFeePct.toFixed(2)}%)
                      </div>
                      <div className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        Paper
                      </div>
                    </td>
                    {onPaperTradeRow && (
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPaperTradeRow(row);
                          }}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                        >
                          Paper Trade
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td
                    colSpan={onPaperTradeRow ? 8 : 7}
                    className="px-5 py-6 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    {loading
                      ? 'Scanning multi-exchange feeds...'
                      : 'Click Scan Venues to compare real spot feeds.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-slate-200/80 dark:border-slate-800/80 px-5 py-3">
          <ArbitrageRiskDisclosureFooter fetchedAt={fetchedAt} compact />
        </div>
      </div>
    );
  }

  const calc = computeStandardizedArbitrageResult({
    symbol,
    buyVenueLabel,
    buyPrice,
    sellVenueLabel,
    sellPrice,
    notionalUsd,
    buyLegFeeBps,
    sellLegFeeBps,
    minNetProfitUsd,
    sameVenueBlocked,
  });

  if (variant === 'compact') {
    return (
      <div className="glass-subpanel rounded-xl p-3.5 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            {symbol} · {buyVenueLabel} → {sellVenueLabel}
          </div>
          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
            Paper Result (Simulated)
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-[11px]">
          <div>
            <div className="text-slate-500 dark:text-slate-400">Gross Gap</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {calc.grossUsd >= 0 ? '+' : '-'}${Math.abs(calc.grossUsd).toFixed(2)} (
              {calc.grossGapPct.toFixed(2)}%)
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">2-Leg Fees</div>
            <div className="font-semibold text-amber-600 dark:text-amber-400">
              -${calc.totalFeesUsd.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-slate-400">Paper Net P&amp;L</div>
            <div
              className={`font-bold ${
                calc.netAfterFeeUsd > 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {calc.netAfterFeeUsd >= 0 ? '+' : '-'}${Math.abs(calc.netAfterFeeUsd).toFixed(2)} ·
              Paper
            </div>
          </div>
        </div>
        <ArbitrageRiskDisclosureFooter fetchedAt={fetchedAt} compact />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* 1. Gross Price Gap */}
        <div className="glass-subpanel rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>1. Selected Exchange Gap</span>
            <span className="font-mono">Live Snapshot</span>
          </div>
          <div
            className={`font-mono text-lg font-bold tabular-nums ${
              calc.grossUsd >= 0
                ? 'text-slate-900 dark:text-slate-100'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {calc.grossUsd >= 0 ? '+' : '-'}${Math.abs(calc.grossUsd).toFixed(2)}{' '}
            <span className="text-xs font-medium text-sky-600 dark:text-sky-400">
              ({calc.grossGapPct >= 0 ? '+' : ''}
              {calc.grossGapPct.toFixed(3)}%)
            </span>
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums space-y-0.5">
            <div>
              Buy ({buyVenueLabel}):{' '}
              {buyPrice !== null
                ? `$${buyPrice.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 4,
                  })}`
                : 'Offline'}
            </div>
            <div>
              Sell ({sellVenueLabel}):{' '}
              {sellPrice !== null
                ? `$${sellPrice.toLocaleString('en-US', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 4,
                  })}`
                : 'Offline'}
            </div>
            <div className="text-slate-500 dark:text-slate-400">
              Unit spread: {calc.unitSpreadUsd >= 0 ? '+' : '-'}$
              {Math.abs(calc.unitSpreadUsd).toFixed(2)} / {symbol}
            </div>
          </div>
        </div>

        {/* 2. Two-Leg Fees */}
        <div className="glass-subpanel rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>2. Estimated Two-Leg Fees</span>
            <span className="font-mono">
              {Math.max(0, buyLegFeeBps) + Math.max(0, sellLegFeeBps)} bps combined
            </span>
          </div>
          <div className="font-mono text-lg font-bold text-amber-600 dark:text-amber-400 tabular-nums">
            -${calc.totalFeesUsd.toFixed(2)}
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums space-y-0.5">
            <div>
              Leg 1 Buy ({buyVenueLabel} · {Math.max(0, buyLegFeeBps)} bps): -$
              {calc.buyFeeUsd.toFixed(2)}
            </div>
            <div>
              Leg 2 Sell ({sellVenueLabel} · {Math.max(0, sellLegFeeBps)} bps): -$
              {calc.sellFeeUsd.toFixed(2)}
            </div>
            <div className="text-slate-500 dark:text-slate-400">
              Est. size: {calc.quantity.toFixed(4)} {symbol}
            </div>
          </div>
        </div>

        {/* 3. Net Paper Profit / Loss */}
        <div
          className={`glass-subpanel rounded-xl p-3.5 space-y-1.5 border ${
            calc.netAfterFeeUsd > 0 ? 'border-emerald-500/40' : 'border-rose-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>3. Paper Net Profit / Loss</span>
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              Paper (Simulated)
            </span>
          </div>
          <div
            className={`font-mono text-lg font-bold tabular-nums ${
              calc.netAfterFeeUsd > 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {calc.netAfterFeeUsd >= 0 ? '+' : '-'}${Math.abs(calc.netAfterFeeUsd).toFixed(2)}{' '}
            <span className="text-xs font-medium">
              ({calc.netAfterFeePct >= 0 ? '+' : ''}
              {calc.netAfterFeePct.toFixed(3)}%)
            </span>
          </div>
          <div className="text-[11px] text-slate-700 dark:text-slate-300">
            <strong>Paper verdict:</strong> {calc.verdict}
          </div>
        </div>
      </div>

      {actionSlot && <div className="flex justify-end">{actionSlot}</div>}

      <ArbitrageRiskDisclosureFooter fetchedAt={fetchedAt} />
    </div>
  );
};
