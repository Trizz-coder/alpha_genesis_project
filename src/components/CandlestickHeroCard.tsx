import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Grid3X3,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  WifiOff,
} from 'lucide-react';
import { CryptoSymbol, MarketAsset } from '../engine/cryptoPlatformSimulator';
import {
  PriceBar,
  RiskProfile,
  TradeRecommendation,
  TradeSide,
} from '../engine/tradeInsights';
import { StreamStatus } from '../services/marketDataStream';
import { MarketNewsPanel } from './MarketNewsPanel';
import { TokenBadge } from './TokenBadges';

export type ChartTimeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
type HeroTab = 'Chart' | 'Info' | 'Data' | 'News';

const TIMEFRAMES: ChartTimeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
const HERO_TABS: HeroTab[] = ['Chart', 'Info', 'Data', 'News'];

interface CandlestickHeroCardProps {
  markets: MarketAsset[];
  selectedSymbol: CryptoSymbol;
  onSelectSymbol: (sym: CryptoSymbol) => void;
  selectedAsset?: MarketAsset;
  currentPrice: number;
  priceDecimals: number;
  marketSource: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
  streamEnabled: boolean;
  streamStatus: StreamStatus;
  isOnline: boolean;
  lastTickAt: string | null;
  lastGoodCandlesAt: string | null;
  tickFlash?: 'up' | 'down' | null;
  heldUnits: number;
  cashBalance: number;
  bars: PriceBar[];
  barsSource: 'coinbase-candles' | 'reference-candles';
  loadingBars: boolean;
  timeframe: ChartTimeframe;
  onChangeTimeframe: (tf: ChartTimeframe) => void;
  onRetryFeed: () => void;
  riskProfile: RiskProfile;
  onChangeRiskProfile: (profile: RiskProfile) => void;
  sma20: number;
  sma50: number;
  rsi14: number;
  recommendation: TradeRecommendation;
  orderSide: TradeSide;
  onQuickActionSide: (side: TradeSide) => void;
  onLoadSuggestion: () => void;
  onOpenDex: () => void;
  agwBasketLive?: boolean;
}

interface NormalizedCandle {
  index: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  label: string;
  bullish: boolean;
  sma20Point: number;
  sma50Point: number;
}

export const CandlestickHeroCard: React.FC<CandlestickHeroCardProps> = ({
  markets,
  selectedSymbol,
  onSelectSymbol,
  selectedAsset,
  currentPrice,
  priceDecimals,
  marketSource,
  streamEnabled,
  streamStatus,
  isOnline,
  lastTickAt,
  lastGoodCandlesAt,
  tickFlash,
  heldUnits,
  cashBalance,
  bars,
  barsSource,
  loadingBars,
  timeframe,
  onChangeTimeframe,
  onRetryFeed,
  riskProfile,
  onChangeRiskProfile,
  sma20,
  sma50,
  rsi14,
  recommendation,
  orderSide,
  onQuickActionSide,
  onLoadSuggestion,
  onOpenDex,
  agwBasketLive = false,
}) => {
  const [activeTab, setActiveTab] = useState<HeroTab>('Chart');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showSmaLines, setShowSmaLines] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showFullAi, setShowFullAi] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  const stepCoin = (delta: number) => {
    if (markets.length === 0) return;
    const idx = markets.findIndex((m) => m.symbol === selectedSymbol);
    const nextIdx = (Math.max(0, idx) + delta + markets.length) % markets.length;
    onSelectSymbol(markets[nextIdx].symbol);
  };

  const candles = useMemo<NormalizedCandle[]>(() => {
    const slice = bars.slice(-48);
    return slice.map((b, i) => {
      const prevClose = i > 0 ? slice[i - 1].close : b.open ?? b.close;
      const open = typeof b.open === 'number' && b.open > 0 ? b.open : prevClose;
      // Anchor the rightmost live candle cleanly to live spot price without jumping older candles
      // Only anchor last candle to spot when they agree. A stale offline spot
      // price far from live candles otherwise creates a giant spike that
      // squashes every real candle to the bottom of the chart.
      const isLast = i === slice.length - 1 && currentPrice > 0 && b.close > 0 && Math.abs(currentPrice - b.close) / b.close < 0.15;
      const close = isLast ? currentPrice : b.close;
      const high = Math.max(b.high, open, close);
      const low = Math.min(b.low, open, close);

      const s20 = slice.slice(Math.max(0, i - 19), i + 1);
      const s50 = slice.slice(Math.max(0, i - 49), i + 1);
      const sma20Point = s20.reduce((acc, row) => acc + row.close, 0) / Math.max(1, s20.length);
      const sma50Point = s50.reduce((acc, row) => acc + row.close, 0) / Math.max(1, s50.length);

      const label = b.timestamp
        ? timeframe === '1d'
          ? new Date(b.timestamp * 1000).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
            })
          : new Date(b.timestamp * 1000).toLocaleTimeString('en-US', {
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })
        : `-${slice.length - i}`;

      return {
        index: i,
        open,
        high,
        low,
        close,
        volume: b.volume,
        label,
        bullish: close >= open,
        sma20Point,
        sma50Point,
      };
    });
  }, [bars, currentPrice, timeframe]);

  const periodHigh = useMemo(
    () => (candles.length > 0 ? Math.max(...candles.map((c) => c.high)) : currentPrice),
    [candles, currentPrice]
  );
  const periodLow = useMemo(
    () => (candles.length > 0 ? Math.min(...candles.map((c) => c.low)) : currentPrice),
    [candles, currentPrice]
  );
  const maxVolume = useMemo(
    () => (candles.length > 0 ? Math.max(...candles.map((c) => c.volume), 1) : 1),
    [candles]
  );

  const activeCandle =
    hoverIdx !== null && candles[hoverIdx] ? candles[hoverIdx] : candles[candles.length - 1];

  const lastCandleClose = candles[candles.length - 1]?.close ?? 0;
  const priceMismatch = currentPrice > 0 && lastCandleClose > 0 && Math.abs(currentPrice - lastCandleClose) / lastCandleClose >= 0.15;
  const isLiveFeed =
    selectedSymbol !== 'AGW' &&
    isOnline &&
    (streamStatus === 'open' || marketSource !== 'offline-reference');

  const feedReconnecting =
    !isOnline ||
    (streamEnabled && (streamStatus === 'reconnecting' || streamStatus === 'closed')) ||
    marketSource === 'offline-reference';

  const lastSnapshotTime = lastTickAt || lastGoodCandlesAt || 'earlier';
  const change24h = selectedAsset?.change24h ?? 0;
  const volume24h = selectedAsset?.volume24hUsd ?? 0;

  // SVG coordinate system
  const svgW = 860;
  const svgH = 330;
  const padLeft = 14;
  const padRight = 80;
  const padTop = 18;
  const padBottom = 58;
  const chartW = svgW - padLeft - padRight;
  const chartH = svgH - padTop - padBottom;

  const span = Math.max(periodHigh - periodLow, currentPrice * 0.004, 0.0001);
  const yMin = periodLow - span * 0.1;
  const yMax = periodHigh + span * 0.1;

  const priceToY = (px: number) => {
    const ratio = (px - yMin) / Math.max(yMax - yMin, 1e-9);
    return padTop + chartH - ratio * chartH;
  };

  const stepX = candles.length > 0 ? chartW / candles.length : chartW;
  const bodyW = Math.max(4, Math.min(12, stepX * 0.62));
  const spotY = currentPrice > 0 ? priceToY(currentPrice) : padTop + chartH / 2;

  const sma20Path = useMemo(() => {
    if (candles.length < 2) return '';
    return candles
      .map((c, idx) => {
        const x = padLeft + idx * stepX + stepX / 2;
        const y = priceToY(c.sma20Point);
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [candles, stepX, yMin, yMax]);

  const sma50Path = useMemo(() => {
    if (candles.length < 2) return '';
    return candles
      .map((c, idx) => {
        const x = padLeft + idx * stepX + stepX / 2;
        const y = priceToY(c.sma50Point);
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [candles, stepX, yMin, yMax]);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = yMin + (yMax - yMin) * (1 - t);
    return { y: padTop + chartH * t, val };
  });

  const conciseInsight =
    rsi14 < 35
      ? `RSI ${rsi14.toFixed(0)} (oversold) — ${recommendation.side} signal at ${recommendation.confidenceScore}/100`
      : rsi14 > 70
        ? `RSI ${rsi14.toFixed(0)} (overbought) — ${recommendation.side} signal at ${recommendation.confidenceScore}/100`
        : currentPrice >= sma20 && sma20 >= sma50
          ? `Price above SMA-20 & SMA-50 — ${recommendation.side} signal at ${recommendation.confidenceScore}/100`
          : `Price below SMA-20 ($${sma20.toFixed(2)}) — ${recommendation.side} signal at ${recommendation.confidenceScore}/100`;

  return (
    <div
      className="space-y-4 relative"
      onTouchStart={(e) => {
        touchStartXRef.current = e.changedTouches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartXRef.current === null) return;
        const delta = (e.changedTouches[0]?.clientX ?? 0) - touchStartXRef.current;
        touchStartXRef.current = null;
        if (Math.abs(delta) > 64) {
          stepCoin(delta < 0 ? 1 : -1);
        }
      }}
    >
      {/* Subtle RapidWombat-style faint network-node backdrop lines */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute -inset-2 h-full w-full opacity-20 dark:opacity-30 -z-10"
        viewBox="0 0 800 500"
        fill="none"
      >
        <path
          d="M40 80 L220 140 L420 65 L640 165 L770 90 M85 360 L280 280 L510 355 L740 270 M220 140 L280 280 M420 65 L510 355"
          stroke="url(#netGrad)"
          strokeWidth="1"
          strokeDasharray="4 6"
        />
        <defs>
          <linearGradient id="netGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#14b8a6" />
          </linearGradient>
        </defs>
      </svg>

      {/* 1. Bitunix-Style Coin Selector + Pair Header + Swipeable Tabs */}
      <div className="glass-panel rounded-2xl overflow-hidden shadow-lg">
        {/* Coin Chips + Risk Profile Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 bg-gradient-to-r from-indigo-500/10 via-sky-500/5 to-teal-500/10 px-4 py-2.5 dark:border-slate-800/80">
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5">
            <button
              type="button"
              onClick={() => stepCoin(-1)}
              aria-label="Previous coin"
              className="rounded-lg border border-slate-200 bg-white/80 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300 shrink-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            {markets.map((m) => (
              <button
                key={m.symbol}
                type="button"
                onClick={() => onSelectSymbol(m.symbol)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 active:scale-[0.97] ${
                  selectedSymbol === m.symbol
                    ? 'border-teal-400/80 bg-teal-500/20 text-slate-900 shadow-xs dark:text-teal-200'
                    : 'border-slate-200 bg-white/80 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                <TokenBadge ticker={m.symbol} size={16} />
                <span className="font-mono font-semibold">{m.symbol}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => stepCoin(1)}
              aria-label="Next coin"
              className="rounded-lg border border-slate-200 bg-white/80 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300 shrink-0"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {(['conservative', 'moderate', 'aggressive'] as RiskProfile[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeRiskProfile(mode)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                  riskProfile === mode
                    ? 'border-sky-500 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                    : 'border-slate-300 bg-white/80 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        {/* Bitunix Pair Header: Large Pair + Biggest Live Price + Colored 24h Pill + Live Status */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 bg-gradient-to-br from-violet-500/5 via-transparent to-teal-500/5">
          <div className="flex items-center gap-3 min-w-0">
            <TokenBadge ticker={selectedSymbol} size={40} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white font-mono">
                  {selectedSymbol}/USD
                </h3>
                <span className="rounded-md border border-slate-300/70 bg-slate-100/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300">
                  Spot · Paper Trade
                </span>
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {selectedAsset?.name || selectedSymbol} · Demo Cash: $
                {cashBalance.toLocaleString('en-US', { maximumFractionDigits: 2 })} · Held:{' '}
                {heldUnits.toLocaleString('en-US', { maximumFractionDigits: 4 })} {selectedSymbol} (Demo)
              </div>
              {selectedSymbol === 'AGW' && (
                <p
                  className={`mt-0.5 text-[11px] ${
                    agwBasketLive
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {agwBasketLive
                    ? 'AGW share price is backed live by locked basket reserves (navPerShare).'
                    : 'AGW price is assigned by the app and pegged to ETH — AGW has no real market.'}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:gap-6 tabular-nums">
            <div>
              <div
                className={`font-mono text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-950 dark:text-white px-1 ${
                  tickFlash === 'up'
                    ? 'tick-up'
                    : tickFlash === 'down'
                      ? 'tick-down'
                      : ''
                }`}
              >
                $
                {currentPrice.toLocaleString('en-US', {
                  minimumFractionDigits: priceDecimals,
                  maximumFractionDigits: priceDecimals,
                })}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs font-bold ${
                    change24h >= 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  } ${isLiveFeed ? 'animate-pulse' : ''}`}
                >
                  {change24h >= 0 ? '+' : ''}
                  {change24h.toFixed(2)}%
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {isLiveFeed && <span className="live-glow-dot" aria-hidden="true" />}
                  <span>
                    {selectedSymbol === 'AGW'
                      ? agwBasketLive
                        ? 'Basket NAV'
                        : 'App-assigned'
                      : isLiveFeed
                        ? 'Live'
                        : 'Reconnecting'}
                  </span>
                  {lastTickAt && (
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      · {lastTickAt}
                    </span>
                  )}
                </span>
              </div>
            </div>

            <div className="hidden md:grid grid-cols-3 gap-4 border-l border-slate-200/70 pl-5 dark:border-slate-800/80 text-xs">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Range High
                </div>
                <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                  ${periodHigh.toLocaleString('en-US', { minimumFractionDigits: priceDecimals, maximumFractionDigits: priceDecimals })}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Range Low
                </div>
                <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                  ${periodLow.toLocaleString('en-US', { minimumFractionDigits: priceDecimals, maximumFractionDigits: priceDecimals })}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  24h Volume
                </div>
                <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {volume24h >= 1e9
                    ? `$${(volume24h / 1e9).toFixed(2)}B`
                    : `$${(volume24h / 1e6).toFixed(1)}M`}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bitunix Sub-Tabs: Chart / Info / Data / News */}
        <div className="flex items-center gap-6 overflow-x-auto border-t border-slate-200/70 px-5 dark:border-slate-800/80 text-xs font-semibold">
          {HERO_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`py-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab
                  ? 'border-teal-400 text-teal-600 dark:text-teal-300'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {/* 2. Floating Glass Hero Card (Chart / Info / Data / News) */}
      <div className="relative glass-panel rounded-2xl p-4 sm:p-5 overflow-hidden shadow-2xl border-slate-300/40 dark:border-sky-400/20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-teal-500/12 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-indigo-500/12 blur-3xl"
        />

        <div className="relative space-y-4">
          {/* Feed Outage Banner (Section 8 Rule 9) — never destroys candles */}
          {feedReconnecting && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/45 bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200">
              <div className="flex items-center gap-2 min-w-0">
                <WifiOff className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  Live feed paused — showing last data from{' '}
                  <strong className="font-mono">{lastSnapshotTime}</strong>, reconnecting…
                </span>
              </div>
              <button
                type="button"
                onClick={onRetryFeed}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-500/30 dark:text-amber-100 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          )}

          {activeTab === 'Chart' && priceMismatch && (
            <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-950 dark:text-amber-200">
              Spot quote (${currentPrice.toLocaleString('en-US', { maximumFractionDigits: priceDecimals })}) disagrees with chart candles (${lastCandleClose.toLocaleString('en-US', { maximumFractionDigits: priceDecimals })}) — chart is scaled to candles; spot is likely delayed/reference. Tap Retry to refresh.
            </div>
          )}
          {activeTab === 'Chart' && (
            <>
              {/* Chart Toolbar: Timeframe Chips (1m, 5m, 15m, 1h, 4h, 1d) + Clean Tool Icons */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <CandlestickChart className="h-4 w-4 text-teal-500 mr-1" />
                  {TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => onChangeTimeframe(tf)}
                      className={`rounded-md px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
                        timeframe === tf
                          ? 'bg-teal-500/20 text-teal-700 ring-1 ring-teal-400/60 dark:text-teal-200'
                          : 'text-slate-600 hover:bg-slate-200/60 dark:text-slate-400 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                  <span className="ml-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
                    · {barsSource === 'coinbase-candles' ? 'Coinbase OHLC' : 'Reference OHLC'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeCandle && (
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                      <span className="text-slate-400">{activeCandle.label}</span>
                      <span>O:${activeCandle.open.toFixed(priceDecimals)}</span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        H:${activeCandle.high.toFixed(priceDecimals)}
                      </span>
                      <span className="text-rose-600 dark:text-rose-400">
                        L:${activeCandle.low.toFixed(priceDecimals)}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        C:${activeCandle.close.toFixed(priceDecimals)}
                      </span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowSmaLines((v) => !v)}
                    title="Toggle Moving Averages (SMA-20 / SMA-50)"
                    className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                      showSmaLines
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'border-slate-300 text-slate-500 dark:border-slate-700 dark:text-slate-400'
                    }`}
                  >
                    MA
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowGrid((v) => !v)}
                    title="Toggle Gridlines"
                    aria-label="Toggle Gridlines"
                    className={`rounded-md border p-1 transition-colors ${
                      showGrid
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                        : 'border-slate-300 text-slate-500 dark:border-slate-700 dark:text-slate-400'
                    }`}
                  >
                    <Grid3X3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={onRetryFeed}
                    title="Refresh Candles & Live Feed"
                    aria-label="Refresh Candles & Live Feed"
                    className="rounded-md border border-slate-300 p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingBars ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {/* Big Floating Glass Candlestick Chart Canvas */}
              <div className="glass-subpanel rounded-xl p-2 sm:p-3 h-72 sm:h-80 w-full relative">
                {loadingBars && candles.length === 0 ? (
                  <div className="h-full w-full rounded-lg skeleton-shimmer" />
                ) : candles.length === 0 ? (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-center text-xs text-slate-500 dark:text-slate-400">
                    <span>No chart data for {selectedSymbol} · {timeframe} yet.</span>
                    <button type="button" onClick={onRetryFeed} className="rounded-lg border border-teal-500/50 bg-teal-500/15 px-3 py-1.5 font-semibold text-teal-700 dark:text-teal-200">Retry chart</button>
                  </div>
                ) : (
                  <svg
                    viewBox={`0 0 ${svgW} ${svgH}`}
                    className="h-full w-full select-none"
                    role="img"
                    aria-label={`${selectedSymbol} ${timeframe} candlestick chart`}
                    onMouseLeave={() => setHoverIdx(null)}
                  >
                    <defs>
                      <linearGradient id="herculesSpotGlow" x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.25" />
                        <stop offset="50%" stopColor="#14b8a6" stopOpacity="0.88" />
                        <stop offset="100%" stopColor="#10b981" stopOpacity="0.98" />
                      </linearGradient>
                    </defs>

                    {/* Right-Edge Price Ladder & Subtle Gridlines */}
                    {yTicks.map((tick, idx) => (
                      <g key={idx}>
                        {showGrid && (
                          <line
                            x1={padLeft}
                            y1={tick.y}
                            x2={svgW - padRight}
                            y2={tick.y}
                            stroke="currentColor"
                            className="text-slate-300/45 dark:text-slate-700/45"
                            strokeDasharray="3 4"
                            strokeWidth="1"
                          />
                        )}
                        <text
                          x={svgW - padRight + 8}
                          y={tick.y + 3.5}
                          fontSize="10"
                          fontFamily="var(--font-mono)"
                          className="fill-slate-500 dark:fill-slate-400"
                        >
                          ${tick.val.toLocaleString('en-US', {
                            minimumFractionDigits: priceDecimals,
                            maximumFractionDigits: priceDecimals,
                          })}
                        </text>
                      </g>
                    ))}

                    {/* Volume Bars Underneath */}
                    {candles.map((c, idx) => {
                      const xCenter = padLeft + idx * stepX + stepX / 2;
                      const volH = Math.max(2, (c.volume / maxVolume) * 34);
                      const volY = svgH - 18 - volH;
                      return (
                        <rect
                          key={`vol-${idx}`}
                          x={xCenter - bodyW / 2}
                          y={volY}
                          width={bodyW}
                          height={volH}
                          rx={1.5}
                          fill={c.bullish ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.25)'}
                        />
                      );
                    })}

                    {/* Moving-Average Lines (SMA-20 teal & SMA-50 violet) */}
                    {showSmaLines && sma50Path && (
                      <path
                        d={sma50Path}
                        fill="none"
                        stroke="#a78bfa"
                        strokeWidth="1.4"
                        strokeOpacity="0.7"
                      />
                    )}
                    {showSmaLines && sma20Path && (
                      <path
                        d={sma20Path}
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="1.75"
                        strokeOpacity="0.88"
                      />
                    )}

                    {/* Glowing Live Current-Price Marker Line & Ladder Pill */}
                    {currentPrice > 0 && !priceMismatch && (
                      <g>
                        <line
                          x1={padLeft}
                          y1={spotY}
                          x2={svgW - padRight}
                          y2={spotY}
                          stroke="url(#herculesSpotGlow)"
                          strokeDasharray="5 4"
                          strokeWidth="1.6"
                        />
                        <rect
                          x={svgW - padRight + 3}
                          y={spotY - 9}
                          width={padRight - 6}
                          height={18}
                          rx={4}
                          fill="#10b981"
                        />
                        <text
                          x={svgW - padRight + 8}
                          y={spotY + 3.5}
                          fontSize="10"
                          fontWeight="700"
                          fontFamily="var(--font-mono)"
                          fill="#ffffff"
                        >
                          ${currentPrice.toFixed(priceDecimals)}
                        </text>
                      </g>
                    )}

                    {/* OHLC Candlesticks */}
                    {candles.map((c, idx) => {
                      const xCenter = padLeft + idx * stepX + stepX / 2;
                      const yHigh = priceToY(c.high);
                      const yLow = priceToY(c.low);
                      const yOpen = priceToY(c.open);
                      const yClose = priceToY(c.close);
                      const rectY = Math.min(yOpen, yClose);
                      const rectH = Math.max(2.5, Math.abs(yClose - yOpen));
                      const fill = c.bullish ? '#10b981' : '#f43f5e';
                      const isHovered = hoverIdx === idx;

                      return (
                        <g
                          key={idx}
                          onMouseEnter={() => setHoverIdx(idx)}
                          onClick={() => setHoverIdx(idx)}
                          className="cursor-crosshair"
                        >
                          {isHovered && (
                            <line
                              x1={xCenter}
                              y1={padTop}
                              x2={xCenter}
                              y2={svgH - 18}
                              stroke="rgba(148, 163, 184, 0.45)"
                              strokeDasharray="2 2"
                            />
                          )}
                          <line
                            x1={xCenter}
                            y1={yHigh}
                            x2={xCenter}
                            y2={yLow}
                            stroke={fill}
                            strokeWidth={isHovered ? 2 : 1.35}
                          />
                          <rect
                            x={xCenter - bodyW / 2}
                            y={rectY}
                            width={bodyW}
                            height={rectH}
                            rx={1.5}
                            fill={fill}
                            fillOpacity={isHovered ? 1 : 0.92}
                            stroke={isHovered ? '#ffffff' : 'none'}
                            strokeWidth={0.8}
                          />
                          <rect
                            x={padLeft + idx * stepX}
                            y={padTop}
                            width={stepX}
                            height={chartH + 34}
                            fill="transparent"
                          />
                        </g>
                      );
                    })}

                    {/* X-axis timestamps */}
                    {candles
                      .filter((_, idx) => idx % 8 === 0 || idx === candles.length - 1)
                      .map((c) => {
                        const xCenter = padLeft + c.index * stepX + stepX / 2;
                        return (
                          <text
                            key={`xlab-${c.index}`}
                            x={xCenter}
                            y={svgH - 4}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontFamily="var(--font-mono)"
                            className="fill-slate-500 dark:fill-slate-400"
                          >
                            {c.label}
                          </text>
                        );
                      })}
                  </svg>
                )}
              </div>
            </>
          )}

          {activeTab === 'Info' && (
            <div className="glass-subpanel rounded-xl p-4 space-y-3 text-xs">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {selectedSymbol} · {selectedAsset?.name || selectedSymbol} Token Overview
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-lg border border-slate-200/70 dark:border-slate-800/80 p-3">
                  <div className="text-slate-500 dark:text-slate-400">Runtime Layer</div>
                  <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {selectedAsset?.chain || 'Multi-Chain'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200/70 dark:border-slate-800/80 p-3">
                  <div className="text-slate-500 dark:text-slate-400">Price Valuation Source</div>
                  <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {selectedSymbol === 'AGW'
                      ? agwBasketLive
                        ? 'Basket NAV (navPerShare)'
                        : 'App-assigned (ETH peg)'
                      : isLiveFeed
                        ? 'Live CoinGecko / Coinbase'
                        : 'Offline Reference'}
                  </div>
                </div>
              </div>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                {selectedSymbol === 'AGW'
                  ? agwBasketLive
                    ? 'AGW price tracks on-chain navPerShare = total USD value of locked basket reserves divided by total AGW supply.'
                    : 'AGW price is assigned by the app and pegged to ETH — AGW has no real market. Real backing requires verified locked BTC and ETH reserves in the AGW Wrap Vault.'
                  : 'Spot orders here execute against the simulated Demo ledger using real-time market pricing until a real exchange account and Render environment key are connected.'}
              </p>
            </div>
          )}

          {activeTab === 'Data' && (
            <div className="glass-subpanel rounded-xl p-4 space-y-3 text-xs tabular-nums">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Technical Indicators &amp; Risk Levels ({selectedSymbol} · {timeframe})
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">20-Bar SMA</div>
                  <div className="mt-0.5 font-mono font-semibold">${sma20.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">50-Bar SMA</div>
                  <div className="mt-0.5 font-mono font-semibold">${sma50.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">14-Period RSI</div>
                  <div className="mt-0.5 font-mono font-semibold">{rsi14.toFixed(1)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Suggested Limit</div>
                  <div className="mt-0.5 font-mono font-semibold">${recommendation.suggestedLimitPrice.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Stop-Loss</div>
                  <div className="mt-0.5 font-mono font-semibold text-rose-500">${recommendation.stopLossPrice.toFixed(2)}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Take-Profit</div>
                  <div className="mt-0.5 font-mono font-semibold text-emerald-500">${recommendation.takeProfitPrice.toFixed(2)}</div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'News' && (
            <div className="max-h-80 overflow-y-auto rounded-xl">
              <MarketNewsPanel filterKeyword={selectedSymbol} />
            </div>
          )}

          {/* 3. AI Insight Strip Under the Chart (plain-language signal + link to full explanation) */}
          <div className="glass-subpanel rounded-xl border-sky-500/30 bg-gradient-to-r from-sky-500/10 via-indigo-500/10 to-teal-500/10 px-4 py-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="h-4 w-4 shrink-0 text-sky-500" />
                <span className="font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                  Signals AI:
                </span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                  {conciseInsight}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowFullAi((v) => !v)}
                  className="font-medium text-sky-700 hover:underline dark:text-sky-300 whitespace-nowrap"
                >
                  {showFullAi ? 'Hide explanation' : 'Full explanation'}
                </button>
                <button
                  type="button"
                  onClick={onLoadSuggestion}
                  className="rounded-md border border-sky-500/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-500/25 dark:text-sky-200 whitespace-nowrap"
                >
                  Load Setup (${recommendation.suggestedLimitPrice})
                </button>
                <button
                  type="button"
                  onClick={onOpenDex}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300/70 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 whitespace-nowrap"
                >
                  AMM DEX
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            {showFullAi && (
              <div className="border-t border-slate-200/60 pt-2 dark:border-slate-700/60 space-y-1 text-slate-700 dark:text-slate-300">
                <p>{recommendation.summary}</p>
                <ul className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                  {recommendation.keyInsights.map((line, i) => (
                    <li key={i}>· {line}</li>
                  ))}
                  {recommendation.risks.map((risk, i) => (
                    <li key={`r-${i}`} className="text-amber-700 dark:text-amber-300">
                      · What could make it wrong: {risk}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* 4. Bottom Action Bar: Big Thumb-Friendly Buy / Long & Sell / Short Buttons */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={() => onQuickActionSide('BUY')}
              className={`flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs sm:text-sm font-bold transition-all active:scale-[0.98] min-h-[48px] ${
                orderSide === 'BUY'
                  ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30 ring-2 ring-emerald-400/60'
                  : 'bg-emerald-600/85 text-white hover:bg-emerald-500'
              }`}
            >
              <TrendingUp className="h-4 w-4 shrink-0" />
              <span>Buy (Spot)</span>
            </button>
            <button
              type="button"
              onClick={() => onQuickActionSide('SELL')}
              className={`flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-xs sm:text-sm font-bold transition-all active:scale-[0.98] min-h-[48px] ${
                orderSide === 'SELL'
                  ? 'bg-rose-600 text-white shadow-lg shadow-rose-600/30 ring-2 ring-rose-400/60'
                  : 'bg-rose-600/85 text-white hover:bg-rose-500'
              }`}
            >
              <TrendingDown className="h-4 w-4 shrink-0" />
              <span>Sell (Spot)</span>
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
            <Activity className="inline h-3 w-3 mr-1 text-teal-500" />
            Paper trade (Spot only) — no margin, futures, or options. Tapping Buy/Sell primes the Spot Order Ticket below with current pricing ({isLiveFeed ? 'LIVE' : 'DELAYED / reference'}).
          </p>
        </div>
      </div>
    </div>
  );
};
