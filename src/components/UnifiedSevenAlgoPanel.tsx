import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  Cpu,
  Play,
  RefreshCw,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { CryptoAppState, CryptoSymbol, MarketAsset } from '../engine/cryptoPlatformSimulator';
import {
  AlgoConfig,
  AlgoId,
  AlgoSignal,
  AssetClass,
  DEFAULT_SEVEN_ALGO_CONFIGS,
  DEFAULT_SEVEN_ALGO_RISK_LIMITS,
  MarketRegime,
  MarketSnapshot,
  PortfolioState,
  REGIME_MULTIPLIERS,
  RiskLimits,
  SEVEN_ALGO_CATALOG,
  SEVEN_ALGO_IMPLEMENTATIONS,
  barsToCandles,
  classifyRegime,
  createDefaultSevenAlgoEngine,
} from '../engine/unifiedSevenAlgoEngine';
import { TokenBadge } from './TokenBadges';

interface UnifiedSevenAlgoPanelProps {
  markets: MarketAsset[];
  cryptoState: CryptoAppState;
  liveAllowed: boolean;
  onRecordError?: (source: string, message: string) => void;
}

const ASSET_PRESETS: Array<{ symbol: string; assetClass: AssetClass; label: string }> = [
  { symbol: 'BTC', assetClass: 'CRYPTO_NATIVE', label: 'BTC · Native Crypto' },
  { symbol: 'ETH', assetClass: 'CRYPTO_NATIVE', label: 'ETH · Native Crypto' },
  { symbol: 'SOL', assetClass: 'CRYPTO_NATIVE', label: 'SOL · Native Crypto' },
  { symbol: 'AGW', assetClass: 'CRYPTO_WRAPPED', label: 'AGW · Wrapped Basket' },
  { symbol: 'NVDA', assetClass: 'EQUITY', label: 'NVDA · US Equity' },
  { symbol: 'AAPL', assetClass: 'EQUITY', label: 'AAPL · US Equity' },
  { symbol: 'MSFT', assetClass: 'EQUITY', label: 'MSFT · US Equity' },
  { symbol: 'SPY', assetClass: 'EQUITY', label: 'SPY · US Equity ETF' },
];

const REGIME_STYLES: Record<MarketRegime, string> = {
  TREND: 'border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  MEAN_REVERT: 'border-sky-400/40 bg-sky-500/15 text-sky-700 dark:text-sky-300',
  HIGH_VOL_BREAKOUT: 'border-amber-400/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
  LOW_VOL_RANGE: 'border-slate-400/40 bg-slate-500/15 text-slate-700 dark:text-slate-300',
};

const ALGO_IDS = Object.keys(SEVEN_ALGO_CATALOG) as AlgoId[];

export const UnifiedSevenAlgoPanel: React.FC<UnifiedSevenAlgoPanelProps> = ({
  markets,
  cryptoState,
  liveAllowed,
  onRecordError,
}) => {
  const engine = useMemo(() => createDefaultSevenAlgoEngine(), []);

  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTC');
  const [algoConfigs, setAlgoConfigs] = useState<Record<AlgoId, AlgoConfig>>(
    () => ({ ...DEFAULT_SEVEN_ALGO_CONFIGS })
  );
  const [riskLimits, setRiskLimits] = useState<RiskLimits>(() => ({
    ...DEFAULT_SEVEN_ALGO_RISK_LIMITS,
    mode: 'PAPER',
  }));
  const [pairSpreadZScore, setPairSpreadZScore] = useState<string>('');
  const [targetOrderNotional, setTargetOrderNotional] = useState<string>('2500');

  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null);
  const [loadingBars, setLoadingBars] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [lastEvaluatedAt, setLastEvaluatedAt] = useState<string | null>(null);
  const [paperRunNote, setPaperRunNote] = useState<string | null>(null);

  const selectedPreset = useMemo(
    () => ASSET_PRESETS.find((p) => p.symbol === selectedSymbol) || ASSET_PRESETS[0],
    [selectedSymbol]
  );

  // Enforce paper mode whenever triple gate is locked
  useEffect(() => {
    if (!liveAllowed && riskLimits.mode === 'LIVE') {
      setRiskLimits((prev) => ({ ...prev, mode: 'PAPER' }));
    }
  }, [liveAllowed, riskLimits.mode]);

  const marketsRef = useRef(markets);
  marketsRef.current = markets;
  const onRecordErrorRef = useRef(onRecordError);
  onRecordErrorRef.current = onRecordError;
  const pairSpreadZScoreRef = useRef(pairSpreadZScore);
  pairSpreadZScoreRef.current = pairSpreadZScore;
  const targetOrderNotionalRef = useRef(targetOrderNotional);
  targetOrderNotionalRef.current = targetOrderNotional;

  const loadSnapshot = useCallback(async () => {
    setLoadingBars(true);
    setFetchError(null);
    setPaperRunNote(null);

    try {
      const preset = selectedPreset;
      const endpoint =
        preset.assetClass === 'EQUITY'
          ? `/api/stocks/bars/${encodeURIComponent(preset.symbol)}`
          : `/api/crypto/bars/${encodeURIComponent(preset.symbol)}`;

      const res = await fetch(endpoint);
      const rawText = await res.text();
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${preset.symbol} bars: ${rawText.slice(0, 180)}`);
      }
      const data = JSON.parse(rawText) as {
        bars?: Array<{
          time: number | string;
          open: number;
          high: number;
          low: number;
          close: number;
          volume?: number;
        }>;
        lastPrice?: number;
        fetchedAt?: string;
      };

      const candles = barsToCandles(Array.isArray(data.bars) ? data.bars : []);
      if (candles.length === 0) {
        throw new Error(`No OHLCV bars returned for ${preset.symbol}.`);
      }

      const marketMatch = marketsRef.current.find((m) => m.symbol === preset.symbol);
      const lastPrice =
        (typeof data.lastPrice === 'number' && data.lastPrice > 0 ? data.lastPrice : null) ??
        marketMatch?.priceUsd ??
        candles[candles.length - 1].close;

      // Conservative simulated top-of-book spread derived from last bar range (5–14 bps)
      const latestCandle = candles[candles.length - 1];
      const barSpreadBps = Math.max(
        5,
        Math.min(18, ((latestCandle.high - latestCandle.low) / Math.max(lastPrice, 1e-9)) * 1000)
      );
      const halfSpread = (lastPrice * (barSpreadBps / 10_000)) / 2;

      const parsedZ =
        pairSpreadZScoreRef.current.trim() !== '' ? Number(pairSpreadZScoreRef.current) : undefined;
      const parsedTargetNotional = Number(targetOrderNotionalRef.current);

      const nextSnapshot: MarketSnapshot = {
        symbol: preset.symbol,
        assetClass: preset.assetClass,
        lastPrice: Number(lastPrice.toFixed(4)),
        bid: Number((lastPrice - halfSpread).toFixed(4)),
        ask: Number((lastPrice + halfSpread).toFixed(4)),
        quoteAgeMs: 450,
        candles,
        ...(typeof parsedZ === 'number' && Number.isFinite(parsedZ)
          ? { pairSpreadZScore: parsedZ }
          : {}),
        ...(Number.isFinite(parsedTargetNotional) && parsedTargetNotional > 0
          ? { targetOrderNotionalUsd: parsedTargetNotional }
          : {}),
      };

      setSnapshot(nextSnapshot);
      setLastEvaluatedAt(new Date().toISOString());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load bars for Unified Seven-Algo Engine.';
      setFetchError(msg);
      onRecordErrorRef.current?.('Unified Seven-Algo Engine', msg);
    } finally {
      setLoadingBars(false);
    }
  }, [selectedPreset]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const effectiveSnapshot = useMemo<MarketSnapshot | null>(() => {
    if (!snapshot) return null;
    const parsedZ = pairSpreadZScore.trim() !== '' ? Number(pairSpreadZScore) : undefined;
    const parsedNotional = Number(targetOrderNotional);
    return {
      ...snapshot,
      ...(typeof parsedZ === 'number' && Number.isFinite(parsedZ)
        ? { pairSpreadZScore: parsedZ }
        : { pairSpreadZScore: undefined }),
      ...(Number.isFinite(parsedNotional) && parsedNotional > 0
        ? { targetOrderNotionalUsd: parsedNotional }
        : { targetOrderNotionalUsd: undefined }),
    };
  }, [pairSpreadZScore, snapshot, targetOrderNotional]);

  const portfolioState = useMemo<PortfolioState>(() => {
    const positionsNotionalUsd: Record<string, number> = {};
    let grossExposureUsd = 0;

    for (const m of markets) {
      const qty = cryptoState.balances[m.symbol as CryptoSymbol] ?? 0;
      const val = Number((qty * m.priceUsd).toFixed(2));
      if (val > 0) {
        positionsNotionalUsd[m.symbol] = val;
        grossExposureUsd += Math.abs(val);
      }
    }

    const equityUsd = Number((cryptoState.fiatUsdBalance + grossExposureUsd).toFixed(2));
    return {
      equityUsd,
      grossExposureUsd: Number(grossExposureUsd.toFixed(2)),
      positionsNotionalUsd,
    };
  }, [cryptoState.balances, cryptoState.fiatUsdBalance, markets]);

  const evaluation = useMemo(() => {
    if (!effectiveSnapshot) return null;
    const regime = classifyRegime(effectiveSnapshot);
    const signals: AlgoSignal[] = SEVEN_ALGO_IMPLEMENTATIONS.map((algo) =>
      algo.evaluate(effectiveSnapshot, algoConfigs[algo.id])
    );
    const intent = engine.generateOrderIntent(
      effectiveSnapshot,
      algoConfigs,
      portfolioState,
      riskLimits
    );
    return { regime, signals, intent };
  }, [algoConfigs, effectiveSnapshot, engine, portfolioState, riskLimits]);

  const updateAlgoConfig = (algoId: AlgoId, patch: Partial<AlgoConfig>) => {
    setAlgoConfigs((prev) => ({
      ...prev,
      [algoId]: { ...prev[algoId], ...patch },
    }));
  };

  const handleLogPaperIntent = () => {
    if (!evaluation) return;
    const { intent, regime } = evaluation;
    setPaperRunNote(
      `Paper simulation — no real money: ${intent.side} ${intent.symbol} (${intent.assetClass}) · Regime ${regime} · Target $${intent.targetNotionalUsd.toLocaleString('en-US')} · Net Score ${intent.netScore.toFixed(3)} · Max Slippage ${intent.maxSlippageBps} bps`
    );
  };

  return (
    <section className="glass-panel rounded-xl overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <Cpu className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Unified Seven-Algo Regime &amp; Order Intent Engine
              </h3>
              <span
                className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold border ${
                  riskLimits.mode === 'PAPER'
                    ? 'border-sky-400/40 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                    : 'border-rose-400/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                }`}
              >
                {riskLimits.mode === 'PAPER' ? 'Paper mode — no real money' : 'LIVE ARMED'}
              </span>
              {riskLimits.killSwitchActive && (
                <span className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-600 dark:text-rose-400">
                  KILL SWITCH ACTIVE
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Aggregates 7 regime-weighted algorithms across equities, wrapped baskets, and native crypto with strict pre-trade guards.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSymbol}
            onChange={(e) => setSelectedSymbol(e.target.value)}
            aria-label="Select asset for Unified Seven-Algo Engine"
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {ASSET_PRESETS.map((p) => (
              <option key={p.symbol} value={p.symbol}>
                {p.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void loadSnapshot()}
            disabled={loadingBars}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingBars ? 'animate-spin' : ''}`} />
            {loadingBars ? 'Loading Bars...' : 'Refresh Bars'}
          </button>

          <button
            type="button"
            onClick={() =>
              setRiskLimits((prev) => ({ ...prev, killSwitchActive: !prev.killSwitchActive }))
            }
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              riskLimits.killSwitchActive
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-rose-600 text-white hover:bg-rose-700'
            }`}
          >
            <AlertOctagon className="h-3.5 w-3.5" />
            {riskLimits.killSwitchActive ? 'Reset Kill Switch' : 'Activate Kill Switch'}
          </button>
        </div>
      </div>

      {/* Risk & Execution Parameter Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3 text-xs dark:border-slate-800 dark:bg-slate-950/50">
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
            Execution Mode
          </label>
          <select
            value={riskLimits.mode}
            disabled={!liveAllowed}
            onChange={(e) =>
              setRiskLimits((prev) => ({
                ...prev,
                mode: e.target.value === 'LIVE' && liveAllowed ? 'LIVE' : 'PAPER',
              }))
            }
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            <option value="PAPER">PAPER</option>
            {liveAllowed && <option value="LIVE">LIVE</option>}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
            Max Position ($)
          </label>
          <input
            type="number"
            min="100"
            value={riskLimits.maxPositionNotionalUsd}
            onChange={(e) =>
              setRiskLimits((prev) => ({
                ...prev,
                maxPositionNotionalUsd: Math.max(100, Number(e.target.value) || 500),
              }))
            }
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
            Max Exposure ($)
          </label>
          <input
            type="number"
            min="500"
            value={riskLimits.maxPortfolioExposureUsd}
            onChange={(e) =>
              setRiskLimits((prev) => ({
                ...prev,
                maxPortfolioExposureUsd: Math.max(500, Number(e.target.value) || 5000),
              }))
            }
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
            Max Spread (bps)
          </label>
          <input
            type="number"
            min="5"
            value={riskLimits.maxSpreadBps}
            onChange={(e) =>
              setRiskLimits((prev) => ({
                ...prev,
                maxSpreadBps: Math.max(5, Number(e.target.value) || 20),
              }))
            }
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
            Max Drawdown ($)
          </label>
          <input
            type="number"
            min="100"
            value={riskLimits.maxDailyDrawdownUsd}
            onChange={(e) =>
              setRiskLimits((prev) => ({
                ...prev,
                maxDailyDrawdownUsd: Math.max(100, Number(e.target.value) || 1000),
              }))
            }
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
            Pair Z-Score (Opt)
          </label>
          <input
            type="number"
            step="0.1"
            placeholder="Auto proxy"
            value={pairSpreadZScore}
            onChange={(e) => setPairSpreadZScore(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
            VWAP Order ($)
          </label>
          <input
            type="number"
            min="100"
            value={targetOrderNotional}
            onChange={(e) => setTargetOrderNotional(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      </div>

      {fetchError && (
        <div className="border-b border-rose-200 bg-rose-50 px-5 py-3 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200">
          {fetchError}
        </div>
      )}

      {effectiveSnapshot && evaluation && (
        <div className="p-5 space-y-5">
          {/* Summary Output Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white/80 p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {selectedPreset.assetClass !== 'EQUITY' && (
                    <TokenBadge ticker={selectedPreset.symbol} size={22} />
                  )}
                  <div>
                    <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {effectiveSnapshot.symbol}{' '}
                      <span className="text-[11px] font-normal text-slate-500">
                        ({effectiveSnapshot.assetClass})
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Last ${effectiveSnapshot.lastPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ·{' '}
                      {effectiveSnapshot.candles.length} candles
                    </div>
                  </div>
                </div>

                <span
                  className={`rounded border px-2.5 py-1 font-mono text-[11px] font-semibold ${REGIME_STYLES[evaluation.regime]}`}
                >
                  Regime: {evaluation.regime}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs pt-1 border-t border-slate-100 dark:border-slate-800">
                <div>
                  <span className="block text-[10px] text-slate-500">Netted Side</span>
                  <span
                    className={`font-mono text-sm font-bold ${
                      evaluation.intent.side === 'BUY'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : evaluation.intent.side === 'SELL'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {evaluation.intent.side}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-500">Net Conviction</span>
                  <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {evaluation.intent.netScore >= 0 ? '+' : ''}
                    {evaluation.intent.netScore.toFixed(3)}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-slate-500">Target Notional</span>
                  <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    ${evaluation.intent.targetNotionalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                <div className="flex items-center justify-between">
                  <span>Max Slippage Allowed:</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {evaluation.intent.maxSlippageBps} bps
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Portfolio Gross / Equity:</span>
                  <span className="font-mono tabular-nums">
                    ${portfolioState.grossExposureUsd.toLocaleString('en-US')} / ${portfolioState.equityUsd.toLocaleString('en-US')}
                  </span>
                </div>
                {lastEvaluatedAt && (
                  <div className="flex items-center justify-between">
                    <span>Bars Refreshed:</span>
                    <span className="font-mono text-[10px]">{new Date(lastEvaluatedAt).toLocaleTimeString()}</span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleLogPaperIntent}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  Stage Paper Intent
                </button>
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                  Threshold |score| ≥ 0.20
                </span>
              </div>

              {paperRunNote && (
                <div className="rounded border border-sky-300/60 bg-sky-50/80 px-3 py-2 text-[11px] text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
                  {paperRunNote}
                </div>
              )}
            </div>

            {/* Rationale Audit Trail */}
            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Activity className="h-3.5 w-3.5 text-sky-500" />
                  Netted Order Intent Rationale ({evaluation.intent.contributingAlgos.length}/7 active contributors)
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  Bid ${effectiveSnapshot.bid.toFixed(2)} / Ask ${effectiveSnapshot.ask.toFixed(2)}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {evaluation.intent.rationale.map((reason, idx) => (
                  <span
                    key={`${reason}-${idx}`}
                    className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                  >
                    {reason}
                  </span>
                ))}
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Each algorithm outputs a signed score in <span className="font-mono">[-1, +1]</span> and confidence in{' '}
                <span className="font-mono">[0, 1]</span>, scaled by the regime multiplier matrix for{' '}
                <span className="font-mono font-semibold">{evaluation.regime}</span>.
              </p>
            </div>
          </div>

          {/* 7 Algorithm Matrix Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/70 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2.5 text-left">Active</th>
                  <th className="px-3 py-2.5 text-left">Algorithm</th>
                  <th className="px-3 py-2.5 text-right">Regime Mult</th>
                  <th className="px-3 py-2.5 text-right">Weight</th>
                  <th className="px-3 py-2.5 text-right">Max Slip (bps)</th>
                  <th className="px-3 py-2.5 text-right">Signal Score</th>
                  <th className="px-3 py-2.5 text-right">Confidence</th>
                  <th className="px-3 py-2.5 text-left">Telemetry</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 bg-white/70 dark:bg-slate-900/40">
                {ALGO_IDS.map((algoId) => {
                  const cfg = algoConfigs[algoId];
                  const catalog = SEVEN_ALGO_CATALOG[algoId];
                  const sig = evaluation.signals.find((s) => s.algoId === algoId);
                  const mult = REGIME_MULTIPLIERS[evaluation.regime][algoId] ?? 1;
                  const score = sig?.score ?? 0;

                  return (
                    <tr key={algoId} className={!cfg.enabled ? 'opacity-55' : undefined}>
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={cfg.enabled}
                          onChange={(e) => updateAlgoConfig(algoId, { enabled: e.target.checked })}
                          aria-label={`Toggle ${catalog.label}`}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {catalog.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {catalog.summary}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {mult.toFixed(2)}x
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input
                          type="number"
                          min="0"
                          max="5"
                          step="0.1"
                          value={cfg.weight}
                          onChange={(e) =>
                            updateAlgoConfig(algoId, {
                              weight: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="w-16 rounded border border-slate-300 bg-white px-2 py-0.5 text-right font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <input
                          type="number"
                          min="1"
                          max="200"
                          value={cfg.maxSlippageBps}
                          onChange={(e) =>
                            updateAlgoConfig(algoId, {
                              maxSlippageBps: Math.max(1, Number(e.target.value) || 10),
                            })
                          }
                          className="w-16 rounded border border-slate-300 bg-white px-2 py-0.5 text-right font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                        />
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-bold tabular-nums ${
                          score > 0.15
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : score < -0.15
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {score >= 0 ? '+' : ''}
                        {score.toFixed(3)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {((sig?.confidence ?? 0) * 100).toFixed(0)}%
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {sig?.metadata
                          ? Object.entries(sig.metadata)
                              .map(([k, v]) => `${k}=${String(v)}`)
                              .join(' · ')
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Sliders className="h-3.5 w-3.5 shrink-0" />
            <span>
              Paper simulation &amp; quantitative research only — orders are gated behind live-trading locks and broker confirmations.
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
