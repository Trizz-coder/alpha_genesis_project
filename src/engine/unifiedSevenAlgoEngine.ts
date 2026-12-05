export type AssetClass = 'EQUITY' | 'CRYPTO_WRAPPED' | 'CRYPTO_NATIVE';
export type MarketRegime = 'TREND' | 'MEAN_REVERT' | 'HIGH_VOL_BREAKOUT' | 'LOW_VOL_RANGE';
export type AlgoId =
  | 'TREND_FOLLOWING'
  | 'MEAN_REVERSION'
  | 'MOMENTUM_RS'
  | 'VOLATILITY_BREAKOUT'
  | 'STAT_ARB_PAIRS'
  | 'MARKET_MAKING_GRID'
  | 'VWAP_TWAP_EXECUTION';

export type ExecutionMode = 'PAPER' | 'LIVE';

export interface Candle {
  timestampMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketSnapshot {
  symbol: string;
  assetClass: AssetClass;
  lastPrice: number;
  bid: number;
  ask: number;
  quoteAgeMs: number;
  candles: Candle[];
  pairSpreadZScore?: number; // Used by STAT_ARB_PAIRS
  targetOrderNotionalUsd?: number; // Used by VWAP_TWAP_EXECUTION
}

export interface AlgoSignal {
  algoId: AlgoId;
  symbol: string;
  assetClass: AssetClass;
  /** Signed conviction in [-1, 1]: +1 = strong buy, -1 = strong sell/short, 0 = flat/no action */
  score: number;
  confidence: number; // [0, 1]
  suggestedSlippageBps: number;
  metadata?: Record<string, string | number | boolean>;
}

export interface AlgoConfig {
  enabled: boolean;
  weight: number; // Base weight before regime adjustment
  maxSlippageBps: number;
}

export interface RiskLimits {
  mode: ExecutionMode;
  maxQuoteAgeMs: number;
  maxSpreadBps: number;
  maxPositionNotionalUsd: number;
  maxPortfolioExposureUsd: number;
  dailyRealizedDrawdownUsd: number;
  maxDailyDrawdownUsd: number;
  killSwitchActive: boolean;
}

export interface PortfolioState {
  equityUsd: number;
  grossExposureUsd: number;
  positionsNotionalUsd: Record<string, number>; // positive = long, negative = short
}

export interface NettedOrderIntent {
  symbol: string;
  assetClass: AssetClass;
  side: 'BUY' | 'SELL' | 'HOLD';
  netScore: number;
  targetNotionalUsd: number;
  maxSlippageBps: number;
  contributingAlgos: AlgoId[];
  rationale: string[];
}

export interface TradingAlgorithm {
  readonly id: AlgoId;
  evaluate(snapshot: MarketSnapshot, config: AlgoConfig): AlgoSignal;
}

/**
 * Classifies the current market regime from volatility & trend cues.
 */
export function classifyRegime(snapshot: MarketSnapshot): MarketRegime {
  const { candles, bid, ask, lastPrice } = snapshot;
  if (candles.length < 20) return 'LOW_VOL_RANGE';

  const recent = candles.slice(-14);
  const ranges = recent.map((c) => (c.high - c.low) / Math.max(c.close, 1e-9));
  const avgRangePct = ranges.reduce((a, b) => a + b, 0) / recent.length;

  const firstClose = recent[0].close;
  const lastClose = recent[recent.length - 1].close;
  const directionalMovePct = Math.abs(lastClose - firstClose) / Math.max(firstClose, 1e-9);

  const spreadPct = lastPrice > 0 ? (ask - bid) / lastPrice : 0;

  if (avgRangePct > 0.035 && directionalMovePct > 0.025) {
    return 'HIGH_VOL_BREAKOUT';
  }
  if (directionalMovePct > 0.02) {
    return 'TREND';
  }
  if (avgRangePct < 0.012 && spreadPct < 0.002) {
    return 'LOW_VOL_RANGE';
  }
  return 'MEAN_REVERT';
}

/**
 * Regime multiplier matrix across all 7 algorithms.
 */
export const REGIME_MULTIPLIERS: Record<MarketRegime, Record<AlgoId, number>> = {
  TREND: {
    TREND_FOLLOWING: 1.35,
    MEAN_REVERSION: 0.45,
    MOMENTUM_RS: 1.3,
    VOLATILITY_BREAKOUT: 1.15,
    STAT_ARB_PAIRS: 0.8,
    MARKET_MAKING_GRID: 0.4,
    VWAP_TWAP_EXECUTION: 1.0,
  },
  MEAN_REVERT: {
    TREND_FOLLOWING: 0.5,
    MEAN_REVERSION: 1.35,
    MOMENTUM_RS: 0.6,
    VOLATILITY_BREAKOUT: 0.65,
    STAT_ARB_PAIRS: 1.25,
    MARKET_MAKING_GRID: 1.15,
    VWAP_TWAP_EXECUTION: 1.0,
  },
  HIGH_VOL_BREAKOUT: {
    TREND_FOLLOWING: 1.1,
    MEAN_REVERSION: 0.35,
    MOMENTUM_RS: 1.25,
    VOLATILITY_BREAKOUT: 1.4,
    STAT_ARB_PAIRS: 0.6,
    MARKET_MAKING_GRID: 0.25,
    VWAP_TWAP_EXECUTION: 1.1,
  },
  LOW_VOL_RANGE: {
    TREND_FOLLOWING: 0.6,
    MEAN_REVERSION: 1.2,
    MOMENTUM_RS: 0.7,
    VOLATILITY_BREAKOUT: 0.5,
    STAT_ARB_PAIRS: 1.2,
    MARKET_MAKING_GRID: 1.4,
    VWAP_TWAP_EXECUTION: 1.0,
  },
};

export class UnifiedSevenAlgoEngine {
  private readonly algorithms: TradingAlgorithm[];

  constructor(algorithms: TradingAlgorithm[]) {
    this.algorithms = algorithms;
  }

  public generateOrderIntent(
    snapshot: MarketSnapshot,
    algoConfigs: Record<AlgoId, AlgoConfig>,
    portfolio: PortfolioState,
    risk: RiskLimits
  ): NettedOrderIntent {
    const baseHold: NettedOrderIntent = {
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      side: 'HOLD',
      netScore: 0,
      targetNotionalUsd: 0,
      maxSlippageBps: 0,
      contributingAlgos: [],
      rationale: [],
    };

    // 1. Hard Kill Switch & Market Data Freshness Guard
    if (risk.killSwitchActive) {
      return { ...baseHold, rationale: ['Global kill switch is active'] };
    }
    if (risk.dailyRealizedDrawdownUsd >= risk.maxDailyDrawdownUsd) {
      return { ...baseHold, rationale: ['Daily max drawdown threshold reached'] };
    }
    if (snapshot.quoteAgeMs > risk.maxQuoteAgeMs) {
      return { ...baseHold, rationale: [`Stale market quote (${snapshot.quoteAgeMs}ms)`] };
    }

    const midPrice = (snapshot.bid + snapshot.ask) / 2;
    const spreadBps = midPrice > 0 ? ((snapshot.ask - snapshot.bid) / midPrice) * 10000 : 9999;
    if (spreadBps > risk.maxSpreadBps) {
      return { ...baseHold, rationale: [`Wide bid/ask spread (${spreadBps.toFixed(1)} bps)`] };
    }

    // 2. Evaluate Enabled Algorithms & Aggregate by Regime
    const regime = classifyRegime(snapshot);
    let weightedScoreSum = 0;
    let totalWeight = 0;
    let maxAllowedSlippage = Number.POSITIVE_INFINITY;
    const contributing: AlgoId[] = [];
    const reasons: string[] = [`Regime=${regime}`];

    for (const algo of this.algorithms) {
      const cfg = algoConfigs[algo.id];
      if (!cfg || !cfg.enabled || cfg.weight <= 0) continue;

      const sig = algo.evaluate(snapshot, cfg);
      const regimeMult = REGIME_MULTIPLIERS[regime][algo.id] ?? 1;
      const effectiveWeight = cfg.weight * regimeMult * Math.max(0, Math.min(1, sig.confidence));
      const clampedScore = Math.max(-1, Math.min(1, sig.score));

      weightedScoreSum += clampedScore * effectiveWeight;
      totalWeight += effectiveWeight;
      maxAllowedSlippage = Math.min(maxAllowedSlippage, sig.suggestedSlippageBps, cfg.maxSlippageBps);

      if (Math.abs(clampedScore) > 0.05) {
        contributing.push(algo.id);
        reasons.push(`${algo.id}:${clampedScore.toFixed(2)}@${regimeMult.toFixed(2)}x`);
      }
    }

    if (totalWeight <= 0) {
      return { ...baseHold, rationale: [...reasons, 'No active algorithm weight'] };
    }

    const netScore = Math.max(-1, Math.min(1, weightedScoreSum / totalWeight));
    const entryThreshold = 0.2;
    if (Math.abs(netScore) < entryThreshold) {
      return { ...baseHold, netScore, contributingAlgos: contributing, rationale: [...reasons, 'Below signal threshold'] };
    }

    // 3. Position Sizing & Portfolio Cap Enforcement
    const remainingPortfolioCap = Math.max(0, risk.maxPortfolioExposureUsd - portfolio.grossExposureUsd);
    const currentPos = portfolio.positionsNotionalUsd[snapshot.symbol] ?? 0;
    const rawTarget = Math.abs(netScore) * risk.maxPositionNotionalUsd;
    const cappedTarget = Math.min(rawTarget, risk.maxPositionNotionalUsd, remainingPortfolioCap);

    if (cappedTarget <= 0) {
      return { ...baseHold, netScore, contributingAlgos: contributing, rationale: [...reasons, 'Portfolio exposure cap reached'] };
    }

    const side: 'BUY' | 'SELL' = netScore > 0 ? 'BUY' : 'SELL';
    // Prevent adding to a position if already at or past directional cap
    if (side === 'BUY' && currentPos >= risk.maxPositionNotionalUsd) {
      return { ...baseHold, netScore, rationale: [...reasons, 'Max long position reached'] };
    }
    if (side === 'SELL' && currentPos <= -risk.maxPositionNotionalUsd) {
      return { ...baseHold, netScore, rationale: [...reasons, 'Max short position reached'] };
    }

    return {
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      side,
      netScore,
      targetNotionalUsd: Number(cappedTarget.toFixed(2)),
      maxSlippageBps: Number.isFinite(maxAllowedSlippage) ? maxAllowedSlippage : 25,
      contributingAlgos: contributing,
      rationale: reasons,
    };
  }
}

// ============================================================================
// Concrete Implementations for All 7 Trading Algorithms
// ============================================================================

function ema(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let acc = values[0];
  for (let i = 1; i < values.length; i++) {
    acc = values[i] * k + acc * (1 - k);
  }
  return acc;
}

function rsi(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses += Math.abs(diff);
  }
  if (losses === 0) return 100;
  const rs = gains / period / (losses / period);
  return 100 - 100 / (1 + rs);
}

function atr(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0;
  const slice = candles.slice(-period);
  const trs = slice.map((c, idx) => {
    const prevClose = idx > 0 ? slice[idx - 1].close : c.open;
    return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  });
  return trs.reduce((a, b) => a + b, 0) / trs.length;
}

// 1. Trend Following (EMA 20 vs EMA 50)
export const trendFollowingAlgo: TradingAlgorithm = {
  id: 'TREND_FOLLOWING',
  evaluate(snapshot: MarketSnapshot, cfg: AlgoConfig): AlgoSignal {
    const closes = snapshot.candles.map((c) => c.close);
    const fast = ema(closes, 20);
    const slow = ema(closes, 50);
    const diffPct = slow > 0 ? (fast - slow) / slow : 0;
    const score = Math.max(-1, Math.min(1, diffPct * 25));
    return {
      algoId: 'TREND_FOLLOWING',
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      score,
      confidence: closes.length >= 50 ? 0.85 : 0.45,
      suggestedSlippageBps: Math.min(cfg.maxSlippageBps, 20),
      metadata: {
        ema20: Number(fast.toFixed(4)),
        ema50: Number(slow.toFixed(4)),
      },
    };
  },
};

// 2. Mean Reversion (RSI + Rolling Mean Deviation)
export const meanReversionAlgo: TradingAlgorithm = {
  id: 'MEAN_REVERSION',
  evaluate(snapshot: MarketSnapshot, cfg: AlgoConfig): AlgoSignal {
    const closes = snapshot.candles.map((c) => c.close);
    const currentRsi = rsi(closes, 14);
    let score = 0;
    if (currentRsi < 30) score = Math.min(1, (30 - currentRsi) / 20);
    else if (currentRsi > 70) score = -Math.min(1, (currentRsi - 70) / 20);
    return {
      algoId: 'MEAN_REVERSION',
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      score,
      confidence: closes.length >= 20 ? 0.8 : 0.4,
      suggestedSlippageBps: Math.min(cfg.maxSlippageBps, 15),
      metadata: {
        rsi14: Number(currentRsi.toFixed(2)),
      },
    };
  },
};

// 3. Momentum / Relative Strength (10-bar Rate of Change)
export const momentumRelativeStrengthAlgo: TradingAlgorithm = {
  id: 'MOMENTUM_RS',
  evaluate(snapshot: MarketSnapshot, cfg: AlgoConfig): AlgoSignal {
    const closes = snapshot.candles.map((c) => c.close);
    const lookback = Math.min(10, closes.length - 1);
    if (lookback <= 0) {
      return {
        algoId: 'MOMENTUM_RS',
        symbol: snapshot.symbol,
        assetClass: snapshot.assetClass,
        score: 0,
        confidence: 0.2,
        suggestedSlippageBps: 15,
      };
    }
    const prev = closes[closes.length - 1 - lookback];
    const curr = closes[closes.length - 1];
    const roc = prev > 0 ? (curr - prev) / prev : 0;
    return {
      algoId: 'MOMENTUM_RS',
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      score: Math.max(-1, Math.min(1, roc * 15)),
      confidence: 0.78,
      suggestedSlippageBps: Math.min(cfg.maxSlippageBps, 25),
      metadata: {
        roc10Pct: Number((roc * 100).toFixed(2)),
      },
    };
  },
};

export const momentumRsAlgo = momentumRelativeStrengthAlgo;

// 4. Volatility Breakout (Donchian High/Low + Volume Confirmation)
export const volatilityBreakoutAlgo: TradingAlgorithm = {
  id: 'VOLATILITY_BREAKOUT',
  evaluate(snapshot: MarketSnapshot, cfg: AlgoConfig): AlgoSignal {
    const candles = snapshot.candles;
    if (candles.length < 21) {
      return {
        algoId: 'VOLATILITY_BREAKOUT',
        symbol: snapshot.symbol,
        assetClass: snapshot.assetClass,
        score: 0,
        confidence: 0.3,
        suggestedSlippageBps: 30,
      };
    }
    const prior20 = candles.slice(-21, -1);
    const last = candles[candles.length - 1];
    const avgVol = prior20.reduce((a, b) => a + b.volume, 0) / prior20.length;
    const volConfirmed = last.volume >= avgVol * 1.25;
    const high20 = Math.max(...prior20.map((c) => c.high));
    const low20 = Math.min(...prior20.map((c) => c.low));

    let score = 0;
    if (last.close > high20 && volConfirmed) score = 0.9;
    else if (last.close < low20 && volConfirmed) score = -0.9;

    return {
      algoId: 'VOLATILITY_BREAKOUT',
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      score,
      confidence: volConfirmed ? 0.85 : 0.4,
      suggestedSlippageBps: Math.min(cfg.maxSlippageBps, 35),
      metadata: {
        high20: Number(high20.toFixed(4)),
        low20: Number(low20.toFixed(4)),
        volConfirmed,
      },
    };
  },
};

// 5. Statistical Arbitrage / Pairs Spread (Z-Score Convergence)
export const statArbPairsAlgo: TradingAlgorithm = {
  id: 'STAT_ARB_PAIRS',
  evaluate(snapshot: MarketSnapshot, cfg: AlgoConfig): AlgoSignal {
    const z = snapshot.pairSpreadZScore ?? 0;
    let score = 0;
    if (z > 2.0) score = -Math.min(1, (z - 2.0) / 1.5); // Spread overextended -> fade
    else if (z < -2.0) score = Math.min(1, (-2.0 - z) / 1.5); // Spread compressed -> buy
    return {
      algoId: 'STAT_ARB_PAIRS',
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      score,
      confidence: snapshot.pairSpreadZScore !== undefined ? 0.8 : 0.2,
      suggestedSlippageBps: Math.min(cfg.maxSlippageBps, 15),
      metadata: {
        pairSpreadZScore: Number(z.toFixed(3)),
      },
    };
  },
};

// 6. Market Making / Grid Spread (Mid-Price Reversion + Tight Slippage)
export const marketMakingGridAlgo: TradingAlgorithm = {
  id: 'MARKET_MAKING_GRID',
  evaluate(snapshot: MarketSnapshot, cfg: AlgoConfig): AlgoSignal {
    const closes = snapshot.candles.map((c) => c.close);
    const mean = closes.length > 0 ? closes.reduce((a, b) => a + b, 0) / closes.length : snapshot.lastPrice;
    const devPct = mean > 0 ? (mean - snapshot.lastPrice) / mean : 0;
    return {
      algoId: 'MARKET_MAKING_GRID',
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      score: Math.max(-0.75, Math.min(0.75, devPct * 30)),
      confidence: 0.75,
      suggestedSlippageBps: Math.min(cfg.maxSlippageBps, 10),
      metadata: {
        mean: Number(mean.toFixed(4)),
        devPct: Number((devPct * 100).toFixed(3)),
      },
    };
  },
};

// 7. VWAP / TWAP Smart Execution (Slice Pacing & ATR Slippage Guard)
export const vwapTwapExecutionAlgo: TradingAlgorithm = {
  id: 'VWAP_TWAP_EXECUTION',
  evaluate(snapshot: MarketSnapshot, cfg: AlgoConfig): AlgoSignal {
    const sliceNotional = snapshot.targetOrderNotionalUsd ?? 0;
    const currentAtr = atr(snapshot.candles, 14);
    const atrBps = snapshot.lastPrice > 0 ? (currentAtr / snapshot.lastPrice) * 10000 : 25;
    return {
      algoId: 'VWAP_TWAP_EXECUTION',
      symbol: snapshot.symbol,
      assetClass: snapshot.assetClass,
      score: sliceNotional > 0 ? 0.5 : 0,
      confidence: sliceNotional > 0 ? 0.85 : 0.3,
      suggestedSlippageBps: Math.min(cfg.maxSlippageBps, Math.max(10, Math.round(atrBps * 0.5))),
      metadata: {
        atr14: Number(currentAtr.toFixed(4)),
        atrBps: Math.round(atrBps),
      },
    };
  },
};

export const SEVEN_ALGO_IMPLEMENTATIONS: TradingAlgorithm[] = [
  trendFollowingAlgo,
  meanReversionAlgo,
  momentumRelativeStrengthAlgo,
  volatilityBreakoutAlgo,
  statArbPairsAlgo,
  marketMakingGridAlgo,
  vwapTwapExecutionAlgo,
];

export const SEVEN_ALGO_CATALOG: Record<AlgoId, { label: string; summary: string }> = {
  TREND_FOLLOWING: {
    label: 'Trend Following',
    summary: 'EMA(20) vs EMA(50) directional divergence',
  },
  MEAN_REVERSION: {
    label: 'Mean Reversion',
    summary: 'RSI(14) oversold (<30) / overbought (>70) fade',
  },
  MOMENTUM_RS: {
    label: 'Momentum / Relative Strength',
    summary: '10-bar Rate of Change momentum impulse',
  },
  VOLATILITY_BREAKOUT: {
    label: 'Volatility Breakout',
    summary: '20-bar Donchian High/Low + 1.25x Volume confirmation',
  },
  STAT_ARB_PAIRS: {
    label: 'Stat Arb / Pairs Spread',
    summary: 'Pair spread Z-score convergence (|z| > 2.0)',
  },
  MARKET_MAKING_GRID: {
    label: 'Market Making / Grid',
    summary: 'Mid-price reversion with tight 10 bps slippage',
  },
  VWAP_TWAP_EXECUTION: {
    label: 'VWAP / TWAP Execution',
    summary: 'Slice pacing & ATR(14) adaptive slippage guard',
  },
};

export const DEFAULT_SEVEN_ALGO_CONFIGS: Record<AlgoId, AlgoConfig> = {
  TREND_FOLLOWING: { enabled: true, weight: 1.2, maxSlippageBps: 25 },
  MEAN_REVERSION: { enabled: true, weight: 1.0, maxSlippageBps: 20 },
  MOMENTUM_RS: { enabled: true, weight: 1.1, maxSlippageBps: 25 },
  VOLATILITY_BREAKOUT: { enabled: true, weight: 1.0, maxSlippageBps: 35 },
  STAT_ARB_PAIRS: { enabled: true, weight: 0.9, maxSlippageBps: 15 },
  MARKET_MAKING_GRID: { enabled: true, weight: 0.8, maxSlippageBps: 12 },
  VWAP_TWAP_EXECUTION: { enabled: true, weight: 0.9, maxSlippageBps: 18 },
};

export const DEFAULT_SEVEN_ALGO_RISK_LIMITS: RiskLimits = {
  mode: 'PAPER',
  maxQuoteAgeMs: 120_000,
  maxSpreadBps: 60,
  maxPositionNotionalUsd: 5000,
  maxPortfolioExposureUsd: 25000,
  dailyRealizedDrawdownUsd: 0,
  maxDailyDrawdownUsd: 1500,
  killSwitchActive: false,
};

export function createDefaultSevenAlgoEngine(): UnifiedSevenAlgoEngine {
  return new UnifiedSevenAlgoEngine(SEVEN_ALGO_IMPLEMENTATIONS);
}

export function barsToCandles(
  bars: Array<{ time: number | string; open: number; high: number; low: number; close: number; volume?: number }>
): Candle[] {
  return bars
    .map((b, idx) => {
      const ts =
        typeof b.time === 'number'
          ? b.time > 1e12
            ? b.time
            : b.time * 1000
          : Date.parse(String(b.time)) || Date.now() - (bars.length - idx) * 86_400_000;
      return {
        timestampMs: ts,
        open: Number(b.open),
        high: Number(b.high),
        low: Number(b.low),
        close: Number(b.close),
        volume: Number(b.volume ?? 0),
      };
    })
    .filter(
      (c) =>
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close) &&
        c.close > 0
    );
}
