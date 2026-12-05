export type TradeSide = 'BUY' | 'SELL';
export type RiskProfile = 'conservative' | 'moderate' | 'aggressive';

export interface PriceBar {
  open?: number;
  close: number;
  high: number;
  low: number;
  volume: number;
  timestamp?: number;
}

export interface TradeRecommendation {
  symbol: string;
  side: TradeSide;
  confidenceScore: number; // 0 - 100
  suggestedQuantity: number;
  suggestedLimitPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  summary: string;
  keyInsights: string[];
  risks: string[];
}

export function computeSMA(prices: number[], period: number): number {
  if (prices.length === 0) return 0;
  const slice = prices.slice(-period);
  return slice.reduce((acc, v) => acc + v, 0) / slice.length;
}

export function computeRSI(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;

  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }

  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - 100 / (1 + rs);
}

export function generateTradeInsights(params: {
  symbol: string;
  currentPrice: number;
  bars: PriceBar[];
  cashBalance: number;
  currentPositionShares: number;
  riskProfile: RiskProfile;
}): TradeRecommendation {
  const { symbol, currentPrice, bars, cashBalance, currentPositionShares, riskProfile } = params;
  const closes = bars.map((b) => b.close);
  const sma20 = computeSMA(closes, 20);
  const sma50 = computeSMA(closes, 50);
  const rsi14 = computeRSI(closes, 14);

  const riskFractionMap: Record<RiskProfile, number> = {
    conservative: 0.05,
    moderate: 0.12,
    aggressive: 0.25,
  };
  const stopLossPctMap: Record<RiskProfile, number> = {
    conservative: 0.03,
    moderate: 0.06,
    aggressive: 0.10,
  };

  const bullishTrend = currentPrice >= sma20 && sma20 >= sma50;
  const oversold = rsi14 < 35;
  const overbought = rsi14 > 70;

  let side: TradeSide = 'BUY';
  let confidenceScore = 58;

  if ((bullishTrend || oversold) && !overbought) {
    side = 'BUY';
    confidenceScore = bullishTrend && oversold ? 84 : bullishTrend ? 73 : 68;
  } else if ((overbought || !bullishTrend) && currentPositionShares > 0) {
    side = 'SELL';
    confidenceScore = overbought ? 76 : 64;
  }

  const budget = side === 'BUY'
    ? cashBalance * riskFractionMap[riskProfile]
    : currentPositionShares * currentPrice * riskFractionMap[riskProfile];

  const suggestedQuantity = currentPrice > 0
    ? Number(Math.max(0, budget / currentPrice).toFixed(4))
    : 0;

  const stopPct = stopLossPctMap[riskProfile];
  const suggestedLimitPrice = Number(currentPrice.toFixed(2));
  const stopLossPrice = Number((currentPrice * (1 - stopPct)).toFixed(2));
  const takeProfitPrice = Number((currentPrice * (1 + stopPct * 2)).toFixed(2));

  const keyInsights: string[] = [
    `Current price $${currentPrice.toFixed(2)} vs 20-bar SMA $${sma20.toFixed(2)} and 50-bar SMA $${sma50.toFixed(2)}.`,
    `14-period RSI is ${rsi14.toFixed(1)} (${oversold ? 'oversold zone' : overbought ? 'overbought zone' : 'neutral momentum'}).`,
    `Position sizing capped at ${(riskFractionMap[riskProfile] * 100).toFixed(0)}% allocation for a ${riskProfile} profile.`,
  ];

  const risks: string[] = [
    'Intraday volatility, protocol events, or macro prints can cause slippage past limit/stop levels.',
    'On-chain liquidity depth, gas fees, and bridge settlement rules apply to execution.',
    'Quantitative signals are analytical aids, not guaranteed financial advice.',
  ];

  return {
    symbol,
    side,
    confidenceScore,
    suggestedQuantity,
    suggestedLimitPrice,
    stopLossPrice,
    takeProfitPrice,
    summary: `${side} setup on ${symbol} (${confidenceScore}% signal alignment) with suggested size ${suggestedQuantity} ${symbol} at ~$${suggestedLimitPrice}.`,
    keyInsights,
    risks,
  };
}
