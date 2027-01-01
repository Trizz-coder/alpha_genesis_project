// Seven-algorithm orchestrator for Travis's live Kraken bot.
//
// All 7 algorithms from src/engine/unifiedSevenAlgoEngine.ts run every tick
// on hourly BTC/CAD candles. The market regime is classified first
// (TREND / MEAN_REVERT / HIGH_VOL_BREAKOUT / LOW_VOL_RANGE), each algo's
// base weight is scaled by its regime multiplier and confidence, and the
// votes are netted into ONE score in [-1, 1]. Below the net threshold the
// decision is NO TRADE. This module only decides; server/liveBot.ts owns
// orders and the hard limits ($30/$10/10/$3), which no algo can override.
//
// Roles at Travis's size (documented in the UI):
//   1 Trend Following      directional vote
//   2 Mean Reversion       directional vote (RSI fade)
//   3 Momentum / RS        directional vote (overlaps 1+2, regime-weighted)
//   4 Volatility Breakout  directional vote (Donchian + volume)
//   5 Stat Arb / Pairs     SIGNAL ONLY (BTC/ETH spread z-score, half base
//                          weight) — never places a second leg
//   6 Market Making / Grid SIGNAL ONLY (mid-price reversion, half base
//                          weight) — never places resting grid orders
//   7 VWAP / TWAP          RISK ONLY — directional vote forced to 0; its
//                          ATR(14) scales the stop distance within caps

import {
  DEFAULT_SEVEN_ALGO_CONFIGS,
  REGIME_MULTIPLIERS,
  SEVEN_ALGO_CATALOG,
  SEVEN_ALGO_IMPLEMENTATIONS,
  classifyRegime,
  type AlgoId,
  type Candle,
  type MarketRegime,
  type MarketSnapshot,
} from '../src/engine/unifiedSevenAlgoEngine.ts';

export const NET_ENTRY_THRESHOLD = 0.25;
export const NET_EXIT_THRESHOLD = 0.25;

export interface AlgoVote {
  algoId: AlgoId;
  label: string;
  role: 'directional' | 'signal-only' | 'risk-only';
  score: number; // [-1, 1] directional vote (0 for risk-only)
  baseWeight: number;
  regimeMultiplier: number;
  confidence: number;
  effectiveWeight: number;
  contribution: number; // score * effectiveWeight
  note: string;
}

export interface Orchestration {
  at: string;
  regime: MarketRegime;
  netScore: number;
  decision: 'BUY' | 'SELL' | 'NO_TRADE';
  threshold: number;
  votes: AlgoVote[];
  atrPct: number;
  stopPct: number; // ATR-scaled stop distance, clamped [1.0%, 2.5%]
  reason: string;
}

const ROLES: Record<AlgoId, AlgoVote['role']> = {
  TREND_FOLLOWING: 'directional',
  MEAN_REVERSION: 'directional',
  MOMENTUM_RS: 'directional',
  VOLATILITY_BREAKOUT: 'directional',
  STAT_ARB_PAIRS: 'signal-only',
  MARKET_MAKING_GRID: 'signal-only',
  VWAP_TWAP_EXECUTION: 'risk-only',
};

// Signal-only algos vote at half base weight: they inform the net score
// but can never place their own orders at this bankroll size.
const BASE_WEIGHT_SCALE: Record<AlgoId, number> = {
  TREND_FOLLOWING: 1,
  MEAN_REVERSION: 1,
  MOMENTUM_RS: 1,
  VOLATILITY_BREAKOUT: 1,
  STAT_ARB_PAIRS: 0.5,
  MARKET_MAKING_GRID: 0.5,
  VWAP_TWAP_EXECUTION: 0, // risk-only: no directional vote
};

export function regimeWeightsTable(): Record<MarketRegime, Record<AlgoId, number>> {
  const out = {} as Record<MarketRegime, Record<AlgoId, number>>;
  for (const regime of Object.keys(REGIME_MULTIPLIERS) as MarketRegime[]) {
    out[regime] = {} as Record<AlgoId, number>;
    for (const algoId of Object.keys(REGIME_MULTIPLIERS[regime]) as AlgoId[]) {
      out[regime][algoId] =
        DEFAULT_SEVEN_ALGO_CONFIGS[algoId].weight *
        BASE_WEIGHT_SCALE[algoId] *
        REGIME_MULTIPLIERS[regime][algoId];
    }
  }
  return out;
}

// BTC/ETH log-ratio z-score over the last `lookback` aligned closes.
// Positive z = BTC rich vs ETH (pairs algo fades it), negative = BTC cheap.
export function pairSpreadZScore(btcCloses: number[], ethCloses: number[], lookback = 50): number | null {
  const n = Math.min(btcCloses.length, ethCloses.length, lookback);
  if (n < 20) return null;
  const ratios: number[] = [];
  for (let i = 0; i < n; i++) {
    const b = btcCloses[btcCloses.length - n + i];
    const e = ethCloses[ethCloses.length - n + i];
    if (b > 0 && e > 0) ratios.push(Math.log(b / e));
  }
  if (ratios.length < 20) return null;
  const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  const variance = ratios.reduce((a, b) => a + (b - mean) ** 2, 0) / ratios.length;
  const sd = Math.sqrt(variance);
  if (sd <= 0) return 0;
  return (ratios[ratios.length - 1] - mean) / sd;
}

function atrPct(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0;
  const slice = candles.slice(-period);
  const trs = slice.map((c, idx) => {
    const prevClose = idx > 0 ? slice[idx - 1].close : c.open;
    return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  });
  const atr = trs.reduce((a, b) => a + b, 0) / trs.length;
  const price = candles[candles.length - 1].close;
  return price > 0 ? atr / price : 0;
}

export function orchestrateSevenAlgos(input: {
  candles: Candle[];
  pairSpreadZ?: number | null;
  at?: string;
}): Orchestration {
  const candles = input.candles.slice(-120);
  const last = candles[candles.length - 1];
  const price = last?.close ?? 0;
  const snapshot: MarketSnapshot = {
    symbol: 'BTC/CAD',
    assetClass: 'CRYPTO_NATIVE',
    lastPrice: price,
    bid: price,
    ask: price,
    quoteAgeMs: 0,
    candles,
    pairSpreadZScore: input.pairSpreadZ ?? undefined,
    // Deliberately 0: algo 7 must not add a directional +0.5 vote; it
    // contributes ATR risk sizing only.
    targetOrderNotionalUsd: 0,
  };
  const regime = classifyRegime(snapshot);
  const votes: AlgoVote[] = [];
  let weightedSum = 0;
  let totalWeight = 0;

  for (const algo of SEVEN_ALGO_IMPLEMENTATIONS) {
    const cfg = DEFAULT_SEVEN_ALGO_CONFIGS[algo.id];
    const sig = algo.evaluate(snapshot, cfg);
    const role = ROLES[algo.id];
    let score = role === 'risk-only' ? 0 : Math.max(-1, Math.min(1, sig.score));
    // Engine RSI reads 100 when there are no down closes, including a
    // perfectly flat tape; a flat market is not overbought.
    if (algo.id === 'MEAN_REVERSION') {
      const closes = candles.map((c) => c.close);
      const recent = closes.slice(-15);
      if (recent.every((c) => c === recent[0])) score = 0;
    }
    const regimeMultiplier = REGIME_MULTIPLIERS[regime][algo.id] ?? 1;
    const confidence = Math.max(0, Math.min(1, sig.confidence));
    const effectiveWeight = cfg.weight * BASE_WEIGHT_SCALE[algo.id] * regimeMultiplier * confidence;
    const contribution = score * effectiveWeight;
    weightedSum += contribution;
    totalWeight += effectiveWeight;
    const meta = sig.metadata ?? {};
    const note =
      algo.id === 'STAT_ARB_PAIRS'
        ? input.pairSpreadZ == null
          ? 'BTC/ETH spread unavailable — vote 0'
          : `BTC/ETH spread z=${input.pairSpreadZ.toFixed(2)} (signal only)`
        : algo.id === 'MARKET_MAKING_GRID'
          ? `dev ${(Number(meta.devPct ?? 0)).toFixed(2)}% from mean (signal only, no grid orders)`
          : algo.id === 'VWAP_TWAP_EXECUTION'
            ? `ATR14 ${Number(meta.atrBps ?? 0)} bps — stop sizing only`
            : Object.entries(meta)
                .map(([k, v]) => `${k}=${v}`)
                .join(' ');
    votes.push({
      algoId: algo.id,
      label: SEVEN_ALGO_CATALOG[algo.id].label,
      role,
      score,
      baseWeight: cfg.weight * BASE_WEIGHT_SCALE[algo.id],
      regimeMultiplier,
      confidence,
      effectiveWeight,
      contribution,
      note,
    });
  }

  const netScore = totalWeight > 0 ? Math.max(-1, Math.min(1, weightedSum / totalWeight)) : 0;
  const decision: Orchestration['decision'] =
    netScore >= NET_ENTRY_THRESHOLD ? 'BUY' : netScore <= -NET_ENTRY_THRESHOLD ? 'SELL' : 'NO_TRADE';
  const atr = atrPct(candles);
  // ATR-scaled stop: 1.5x hourly ATR, clamped so it never widens beyond
  // 2.5% (a $10 leg risks at most ~25c to the stop) nor tightens under 1%.
  const stopPct = Math.max(0.01, Math.min(0.025, 1.5 * atr));
  const top = [...votes]
    .filter((v) => Math.abs(v.contribution) > 0.01)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    .slice(0, 3)
    .map((v) => `${v.label} ${v.score >= 0 ? '+' : ''}${v.score.toFixed(2)}`)
    .join(', ');
  const reason =
    decision === 'NO_TRADE'
      ? `Net score ${netScore.toFixed(2)} inside ±${NET_ENTRY_THRESHOLD} threshold in ${regime} regime — no trade.${top ? ` Loudest: ${top}.` : ''}`
      : `Net score ${netScore.toFixed(2)} clears ±${NET_ENTRY_THRESHOLD} in ${regime} regime — ${decision}.${top ? ` Driven by: ${top}.` : ''}`;

  return {
    at: input.at ?? new Date().toISOString(),
    regime,
    netScore,
    decision,
    threshold: NET_ENTRY_THRESHOLD,
    votes,
    atrPct: atr,
    stopPct,
    reason,
  };
}
