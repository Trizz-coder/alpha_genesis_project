import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Loader2,
  RefreshCw,
  Scale,
  Sparkles,
} from 'lucide-react';
import {
  ARBITRAGE_VENUE_LABELS,
  ArbitrageBotConfig,
  ArbitrageScanRow,
  ArbitrageVenueKey,
  SelectedExchangeArbitrageAudit,
  evaluateSelectedExchangeArbitrage,
} from '../engine/tradingBotsEngine';
import { ArbitrageAuditView } from './ArbitrageAuditView';

interface ArbitrageAuditToolProps {
  rows: ArbitrageScanRow[];
  fetchedAt: string | null;
  loading: boolean;
  error?: string | null;
  config: ArbitrageBotConfig;
  selectedSymbol?: ArbitrageScanRow['symbol'];
  onSelectSymbol?: (symbol: ArbitrageScanRow['symbol']) => void;
  onChangeConfig?: (next: ArbitrageBotConfig) => void;
  onRefresh: () => void;
  onAskAiAudit?: (params: {
    row: ArbitrageScanRow;
    audit: SelectedExchangeArbitrageAudit;
    config: ArbitrageBotConfig;
  }) => void;
  aiLoading?: boolean;
  compact?: boolean;
}

const VENUE_KEYS: ArbitrageVenueKey[] = ['coinbase', 'kraken', 'coingecko'];

function venueNameToKey(name: string | null): ArbitrageVenueKey | null {
  if (!name) return null;
  const lower = name.toLowerCase();
  if (lower.includes('coinbase')) return 'coinbase';
  if (lower.includes('kraken')) return 'kraken';
  if (lower.includes('coingecko')) return 'coingecko';
  return null;
}

export const ArbitrageAuditTool: React.FC<ArbitrageAuditToolProps> = ({
  rows,
  fetchedAt,
  loading,
  error,
  config,
  selectedSymbol,
  onSelectSymbol,
  onChangeConfig,
  onRefresh,
  onAskAiAudit,
  aiLoading = false,
  compact = false,
}) => {
  const [internalSymbol, setInternalSymbol] = useState<ArbitrageScanRow['symbol']>('BTC');
  const activeSymbol = selectedSymbol ?? internalSymbol;
  const setActiveSymbol = (sym: ArbitrageScanRow['symbol']) => {
    setInternalSymbol(sym);
    onSelectSymbol?.(sym);
  };

  const [buyVenue, setBuyVenue] = useState<ArbitrageVenueKey>('kraken');
  const [sellVenue, setSellVenue] = useState<ArbitrageVenueKey>('coinbase');
  const [venueTouched, setVenueTouched] = useState(false);

  // Local what-if overrides when no external onChangeConfig is passed (e.g., Copilot drawer)
  const [localCfg, setLocalCfg] = useState<ArbitrageBotConfig>(config);
  useEffect(() => {
    setLocalCfg((prev) =>
      JSON.stringify(prev) === JSON.stringify(config) ? prev : config
    );
  }, [config]);

  const effectiveCfg = onChangeConfig ? config : localCfg;
  const updateCfg = (patch: Partial<ArbitrageBotConfig>) => {
    const next = { ...effectiveCfg, ...patch };
    if (onChangeConfig) {
      onChangeConfig(next);
    } else {
      setLocalCfg(next);
    }
  };

  const activeRow = useMemo(
    () => rows.find((r) => r.symbol === activeSymbol) || rows[0] || null,
    [rows, activeSymbol]
  );

  // Auto-snap to best buy/sell pair on initial load until user picks specific exchanges
  useEffect(() => {
    if (!activeRow || venueTouched) return;
    const bestBuy = venueNameToKey(activeRow.bestBuyVenue);
    const bestSell = venueNameToKey(activeRow.bestSellVenue);
    if (bestBuy && bestSell && bestBuy !== bestSell) {
      setBuyVenue(bestBuy);
      setSellVenue(bestSell);
    }
  }, [activeRow, venueTouched]);

  const audit = useMemo(
    () =>
      activeRow
        ? evaluateSelectedExchangeArbitrage(activeRow, buyVenue, sellVenue, effectiveCfg)
        : null,
    [activeRow, buyVenue, sellVenue, effectiveCfg]
  );

  const handleBestSpread = () => {
    if (!activeRow) return;
    const bestBuy = venueNameToKey(activeRow.bestBuyVenue);
    const bestSell = venueNameToKey(activeRow.bestSellVenue);
    if (bestBuy && bestSell) {
      setVenueTouched(true);
      setBuyVenue(bestBuy);
      setSellVenue(bestSell);
    }
  };

  const handleSwapVenues = () => {
    setVenueTouched(true);
    setBuyVenue(sellVenue);
    setSellVenue(buyVenue);
  };

  const formatVenueOpt = (key: ArbitrageVenueKey) => {
    const px = activeRow?.venues[key];
    if (px === null || px === undefined) return `${ARBITRAGE_VENUE_LABELS[key]} (Offline)`;
    return `${ARBITRAGE_VENUE_LABELS[key]} ($${px.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    })})`;
  };

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {/* Header Bar */}
      <div className="glass-subpanel rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Scale className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Arbitrage Audit Tool
            </span>
            <span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
              Paper Results Only
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeRow?.bestBuyVenue && activeRow?.bestSellVenue && (
              <button
                type="button"
                onClick={handleBestSpread}
                className="rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-500/20 dark:text-sky-300 whitespace-nowrap"
              >
                Auto-Select Best Gap
              </button>
            )}
            <button
              type="button"
              onClick={handleSwapVenues}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <ArrowRightLeft className="h-3 w-3" />
              Swap Exchanges
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Refreshing...' : 'Refresh Quotes'}
            </button>
          </div>
        </div>

        {/* Interactive Exchange & Fee Controls */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Asset Pair
            </label>
            <select
              value={activeSymbol}
              onChange={(e) => setActiveSymbol(e.target.value as ArbitrageScanRow['symbol'])}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {(['BTC', 'ETH', 'SOL', 'DOT', 'ATOM'] as const).map((sym) => (
                <option key={sym} value={sym}>
                  {sym}/USD
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Buy Exchange (Leg 1)
            </label>
            <select
              value={buyVenue}
              onChange={(e) => {
                setVenueTouched(true);
                setBuyVenue(e.target.value as ArbitrageVenueKey);
              }}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {VENUE_KEYS.map((vk) => (
                <option key={vk} value={vk}>
                  {formatVenueOpt(vk)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Sell Exchange (Leg 2)
            </label>
            <select
              value={sellVenue}
              onChange={(e) => {
                setVenueTouched(true);
                setSellVenue(e.target.value as ArbitrageVenueKey);
              }}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {VENUE_KEYS.map((vk) => (
                <option key={vk} value={vk}>
                  {formatVenueOpt(vk)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Notional ($)
            </label>
            <input
              type="number"
              min="50"
              step="50"
              value={effectiveCfg.tradeNotionalUsd}
              onChange={(e) =>
                updateCfg({ tradeNotionalUsd: Math.max(50, Number(e.target.value) || 100) })
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Leg 1 Fee (bps)
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={effectiveCfg.buyLegFeeBps}
              onChange={(e) =>
                updateCfg({ buyLegFeeBps: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
              Leg 2 Fee (bps)
            </label>
            <input
              type="number"
              min="0"
              step="1"
              value={effectiveCfg.sellLegFeeBps}
              onChange={(e) =>
                updateCfg({ sellLegFeeBps: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-400/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {loading && rows.length === 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 rounded-xl skeleton-shimmer" />
          ))}
        </div>
      )}

      <ArbitrageAuditView
        symbol={activeRow ? activeRow.symbol : activeSymbol}
        buyVenueLabel={ARBITRAGE_VENUE_LABELS[buyVenue]}
        buyPrice={activeRow ? activeRow.venues[buyVenue] : null}
        sellVenueLabel={ARBITRAGE_VENUE_LABELS[sellVenue]}
        sellPrice={activeRow ? activeRow.venues[sellVenue] : null}
        notionalUsd={effectiveCfg.tradeNotionalUsd}
        buyLegFeeBps={effectiveCfg.buyLegFeeBps}
        sellLegFeeBps={effectiveCfg.sellLegFeeBps}
        minNetProfitUsd={effectiveCfg.minNetProfitUsd}
        sameVenueBlocked={buyVenue === sellVenue}
        fetchedAt={fetchedAt}
        actionSlot={
          onAskAiAudit && activeRow && audit ? (
            <button
              type="button"
              disabled={aiLoading}
              onClick={() =>
                onAskAiAudit({
                  row: activeRow,
                  audit,
                  config: effectiveCfg,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {aiLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Audit {activeRow.symbol} Paper Pair with AI
            </button>
          ) : undefined
        }
      />
    </div>
  );
};
