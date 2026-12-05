export type QuantAction = 'STRONG BUY' | 'BUY' | 'HOLD' | 'SELL' | 'STRONG SELL';
export type QuantRegime =
  | 'Trending Up'
  | 'Momentum Breakout'
  | 'Oversold Pullback'
  | 'High Volatility'
  | 'Downtrend'
  | 'Consolidation';

export type QuantRiskProfile = 'conservative' | 'moderate' | 'aggressive';

export interface OhlcvBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface AlgorithmSignalVote {
  algorithm: string;
  reading: string;
  vote: 'Bullish' | 'Neutral' | 'Bearish';
  score: number; // -100 to +100
  weightPct: number;
}

export interface StockQuantMetrics {
  rsi14: number;
  macdLine: number;
  macdSignal: number;
  macdHist: number;
  sma20: number;
  sma50: number;
  ema12: number;
  ema26: number;
  bollingerUpper: number;
  bollingerLower: number;
  bollingerPctB: number;
  zScore20: number;
  atr14: number;
  atrPct: number;
  roc20Pct: number;
  annualizedVolPct: number;
  sharpe3m: number;
  sortino3m: number;
  maxDrawdown3mPct: number;
}

export interface WalkForwardBacktest3M {
  netReturnPct: number;
  buyAndHoldReturnPct: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  tradeCount: number;
  disclaimer: string;
}

export interface StockQuantAnalysis {
  symbol: string;
  label: string;
  price: number;
  previousClose: number;
  changePct: number;
  fetchedAt: string;
  barCount: number;
  compositeScore: number; // -100 to +100
  action: QuantAction;
  regime: QuantRegime;
  confidencePct: number;
  suggestedStopLoss: number;
  suggestedTakeProfit: number;
  suggestedRiskReward: number;
  suggestedMaxWeightPct: number;
  rationale: string;
  signals: AlgorithmSignalVote[];
  metrics: StockQuantMetrics;
  backtest3m: WalkForwardBacktest3M;
}

export interface PlannedAlgoOrder {
  symbol: string;
  side: 'BUY' | 'SELL';
  shares: number;
  price: number;
  estimatedTotalUsd: number;
  stopLoss: number;
  takeProfit: number;
  reason: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Number.isFinite(v) ? Number(v.toFixed(2)) : 0;
}

function round4(v: number): number {
  return Number.isFinite(v) ? Number(v.toFixed(4)) : 0;
}

function computeSma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const slice = values.slice(-period);
  return slice.reduce((acc, x) => acc + x, 0) / slice.length;
}

function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function computeWilderRsi(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function computeAtr14(bars: OhlcvBar[], period = 14): number {
  if (bars.length < 2) {
    const b = bars[0];
    return b ? Math.max(0.01, b.high - b.low) : 0;
  }
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const cur = bars[i];
    const prevClose = bars[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trs.push(tr);
  }
  const recent = trs.slice(-period);
  return recent.reduce((acc, x) => acc + x, 0) / Math.max(1, recent.length);
}

function computeStdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance =
    values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (values.length - 1);
  return Math.sqrt(Math.max(0, variance));
}

function scoreEnsembleAtIndex(bars: OhlcvBar[]): {
  compositeScore: number;
  signals: AlgorithmSignalVote[];
  metrics: StockQuantMetrics;
  regime: QuantRegime;
} {
  const closes = bars.map((b) => b.close);
  const lastPrice = closes[closes.length - 1] ?? 0;

  const sma20 = computeSma(closes, 20);
  const sma50 = computeSma(closes, Math.min(50, closes.length));
  const ema12Series = computeEmaSeries(closes, 12);
  const ema26Series = computeEmaSeries(closes, 26);
  const ema12 = ema12Series[ema12Series.length - 1] ?? lastPrice;
  const ema26 = ema26Series[ema26Series.length - 1] ?? lastPrice;

  const macdSeries = ema12Series.map((v, idx) => v - (ema26Series[idx] ?? v));
  const macdSignalSeries = computeEmaSeries(macdSeries, 9);
  const macdLine = macdSeries[macdSeries.length - 1] ?? 0;
  const macdSignal = macdSignalSeries[macdSignalSeries.length - 1] ?? 0;
  const macdHist = macdLine - macdSignal;
  const prevHist =
    macdSeries.length >= 2
      ? (macdSeries[macdSeries.length - 2] ?? 0) - (macdSignalSeries[macdSignalSeries.length - 2] ?? 0)
      : macdHist;

  const rsi14 = computeWilderRsi(closes, 14);
  const slice20 = closes.slice(-20);
  const std20 = computeStdDev(slice20);
  const bollingerUpper = sma20 + 2 * std20;
  const bollingerLower = sma20 - 2 * std20;
  const bandWidth = Math.max(0.0001, bollingerUpper - bollingerLower);
  const bollingerPctB = (lastPrice - bollingerLower) / bandWidth;
  const zScore20 = std20 > 0 ? (lastPrice - sma20) / std20 : 0;

  const atr14 = computeAtr14(bars, 14);
  const atrPct = lastPrice > 0 ? (atr14 / lastPrice) * 100 : 0;

  const lookback20Idx = Math.max(0, closes.length - 21);
  const base20Price = closes[lookback20Idx] || lastPrice;
  const roc20Pct = base20Price > 0 ? ((lastPrice - base20Price) / base20Price) * 100 : 0;

  // Daily returns for Sharpe, Sortino, Max Drawdown
  const dailyReturns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0) {
      dailyReturns.push((closes[i] - closes[i - 1]) / closes[i - 1]);
    }
  }
  const meanRet =
    dailyReturns.length > 0
      ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length
      : 0;
  const retStd = computeStdDev(dailyReturns);
  const downsideRets = dailyReturns.filter((r) => r < 0);
  const downsideStd = computeStdDev(downsideRets);
  const annualizedVolPct = retStd * Math.sqrt(252) * 100;
  const sharpe3m = retStd > 0 ? (meanRet / retStd) * Math.sqrt(252) : 0;
  const sortino3m = downsideStd > 0 ? (meanRet / downsideStd) * Math.sqrt(252) : sharpe3m;

  let peak = closes[0] ?? 1;
  let maxDd = 0;
  for (const c of closes) {
    if (c > peak) peak = c;
    const dd = peak > 0 ? ((peak - c) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }

  // 1. Trend Structure (22%)
  let trendScore = 0;
  if (lastPrice > sma20) trendScore += 35;
  else trendScore -= 35;
  if (sma20 > sma50) trendScore += 35;
  else trendScore -= 35;
  if (ema12 > ema26) trendScore += 30;
  else trendScore -= 30;
  trendScore = clamp(trendScore, -100, 100);

  // 2. MACD Momentum (18%)
  const macdNorm = lastPrice > 0 ? (macdHist / lastPrice) * 1500 : 0;
  const macdSlopeBonus = macdHist > prevHist ? 25 : macdHist < prevHist ? -25 : 0;
  const macdScore = clamp(macdNorm * 10 + (macdLine > macdSignal ? 30 : -30) + macdSlopeBonus, -100, 100);

  // 3. Wilder RSI-14 Mean Reversion / Exhaustion (16%)
  let rsiScore = 0;
  if (rsi14 <= 30) rsiScore = 85;
  else if (rsi14 <= 42) rsiScore = 45;
  else if (rsi14 <= 58) rsiScore = 10;
  else if (rsi14 <= 68) rsiScore = 20; // constructive bullish momentum without blow-off
  else if (rsi14 <= 75) rsiScore = -35;
  else rsiScore = -80;

  // 4. 20-Day Rate of Change Momentum (14%)
  const rocScore = clamp(roc20Pct * 4.5, -100, 100);

  // 5. Bollinger %B & Z-Score Mean Reversion (12%)
  let bbScore = 0;
  if (bollingerPctB < 0.15) bbScore = 70;
  else if (bollingerPctB > 0.95) bbScore = -55;
  else if (bollingerPctB >= 0.5 && bollingerPctB <= 0.85) bbScore = 25;
  else if (bollingerPctB < 0.4) bbScore = -15;

  // 6. Risk-Adjusted Sharpe & Drawdown Efficiency (10%)
  const sharpeScore = clamp(sharpe3m * 30 - Math.max(0, maxDd - 15) * 2.5, -100, 100);

  // 7. Volatility Regime & ATR Risk Guard (8%)
  const volScore =
    atrPct <= 2.2 ? 35 : atrPct <= 3.5 ? 10 : atrPct <= 5.0 ? -25 : -60;

  const signals: AlgorithmSignalVote[] = [
    {
      algorithm: 'EMA 12/26 & SMA 20/50 Trend',
      reading: `Px $${lastPrice.toFixed(2)} vs SMA20 $${sma20.toFixed(2)} / SMA50 $${sma50.toFixed(2)}`,
      vote: trendScore >= 20 ? 'Bullish' : trendScore <= -20 ? 'Bearish' : 'Neutral',
      score: round2(trendScore),
      weightPct: 22,
    },
    {
      algorithm: 'MACD (12, 26, 9) Slope',
      reading: `Hist ${macdHist >= 0 ? '+' : ''}${macdHist.toFixed(2)} (${macdHist >= prevHist ? 'rising' : 'fading'})`,
      vote: macdScore >= 20 ? 'Bullish' : macdScore <= -20 ? 'Bearish' : 'Neutral',
      score: round2(macdScore),
      weightPct: 18,
    },
    {
      algorithm: 'Wilder RSI-14 Mean Reversion',
      reading: `RSI ${rsi14.toFixed(1)}`,
      vote: rsiScore >= 20 ? 'Bullish' : rsiScore <= -20 ? 'Bearish' : 'Neutral',
      score: round2(rsiScore),
      weightPct: 16,
    },
    {
      algorithm: '20-Day Momentum (ROC)',
      reading: `${roc20Pct >= 0 ? '+' : ''}${roc20Pct.toFixed(2)}% over 20 sessions`,
      vote: rocScore >= 18 ? 'Bullish' : rocScore <= -18 ? 'Bearish' : 'Neutral',
      score: round2(rocScore),
      weightPct: 14,
    },
    {
      algorithm: 'Bollinger (20, 2σ) & Z-Score',
      reading: `%B ${(bollingerPctB * 100).toFixed(0)}% · Z ${zScore20 >= 0 ? '+' : ''}${zScore20.toFixed(2)}`,
      vote: bbScore >= 18 ? 'Bullish' : bbScore <= -18 ? 'Bearish' : 'Neutral',
      score: round2(bbScore),
      weightPct: 12,
    },
    {
      algorithm: '3M Sharpe & Drawdown Quality',
      reading: `Sharpe ${sharpe3m.toFixed(2)} · MaxDD -${maxDd.toFixed(1)}%`,
      vote: sharpeScore >= 18 ? 'Bullish' : sharpeScore <= -18 ? 'Bearish' : 'Neutral',
      score: round2(sharpeScore),
      weightPct: 10,
    },
    {
      algorithm: 'ATR-14 Volatility Risk Parity',
      reading: `ATR $${atr14.toFixed(2)} (${atrPct.toFixed(2)}%/day)`,
      vote: volScore >= 15 ? 'Bullish' : volScore <= -20 ? 'Bearish' : 'Neutral',
      score: round2(volScore),
      weightPct: 8,
    },
  ];

  const compositeScore = clamp(
    signals.reduce((acc, s) => acc + (s.score * s.weightPct) / 100, 0),
    -100,
    100
  );

  let regime: QuantRegime = 'Consolidation';
  if (atrPct > 4.0) regime = 'High Volatility';
  else if (rsi14 < 36 && sma20 >= sma50 * 0.96) regime = 'Oversold Pullback';
  else if (lastPrice > bollingerUpper * 0.995 && macdHist > 0) regime = 'Momentum Breakout';
  else if (lastPrice > sma20 && sma20 > sma50) regime = 'Trending Up';
  else if (lastPrice < sma20 && sma20 < sma50) regime = 'Downtrend';

  return {
    compositeScore: round2(compositeScore),
    signals,
    regime,
    metrics: {
      rsi14: round2(rsi14),
      macdLine: round4(macdLine),
      macdSignal: round4(macdSignal),
      macdHist: round4(macdHist),
      sma20: round2(sma20),
      sma50: round2(sma50),
      ema12: round2(ema12),
      ema26: round2(ema26),
      bollingerUpper: round2(bollingerUpper),
      bollingerLower: round2(bollingerLower),
      bollingerPctB: round4(bollingerPctB),
      zScore20: round2(zScore20),
      atr14: round2(atr14),
      atrPct: round2(atrPct),
      roc20Pct: round2(roc20Pct),
      annualizedVolPct: round2(annualizedVolPct),
      sharpe3m: round2(sharpe3m),
      sortino3m: round2(sortino3m),
      maxDrawdown3mPct: round2(maxDd),
    },
  };
}

function runWalkForwardBacktest(bars: OhlcvBar[]): WalkForwardBacktest3M {
  const warmup = Math.min(26, Math.max(10, Math.floor(bars.length / 3)));
  if (bars.length <= warmup + 2) {
    return {
      netReturnPct: 0,
      buyAndHoldReturnPct: 0,
      winRatePct: 0,
      profitFactor: 1,
      maxDrawdownPct: 0,
      tradeCount: 0,
      disclaimer: 'Backtest of past Yahoo Finance daily bars only — does not guarantee future profit.',
    };
  }

  let cash = 10_000;
  let shares = 0;
  let entryPrice = 0;
  let stopPrice = 0;
  let takeProfit = 0;
  let wins = 0;
  let losses = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let peakEquity = cash;
  let maxDd = 0;
  const feeRate = 0.0005; // 5 bps slippage + friction per fill

  for (let i = warmup; i < bars.length; i++) {
    const windowBars = bars.slice(0, i + 1);
    const cur = bars[i];
    const evalRes = scoreEnsembleAtIndex(windowBars);

    if (shares > 0) {
      const hitStop = cur.low <= stopPrice;
      const hitTarget = cur.high >= takeProfit;
      const sellSignal = evalRes.compositeScore <= -22;
      if (hitStop || hitTarget || sellSignal) {
        const exitPx = hitStop ? stopPrice : hitTarget ? takeProfit : cur.close;
        const netProceeds = shares * exitPx * (1 - feeRate);
        const pnl = netProceeds - shares * entryPrice * (1 + feeRate);
        if (pnl >= 0) {
          wins++;
          grossProfit += pnl;
        } else {
          losses++;
          grossLoss += Math.abs(pnl);
        }
        cash += netProceeds;
        shares = 0;
        entryPrice = 0;
      }
    } else if (evalRes.compositeScore >= 24 && cur.close > 0) {
      const alloc = cash * 0.95;
      const fillPx = cur.close;
      shares = alloc / (fillPx * (1 + feeRate));
      cash -= alloc;
      entryPrice = fillPx;
      const atr = Math.max(fillPx * 0.012, evalRes.metrics.atr14);
      stopPrice = fillPx - 1.8 * atr;
      takeProfit = fillPx + 3.6 * atr;
    }

    const eq = cash + shares * cur.close;
    if (eq > peakEquity) peakEquity = eq;
    const dd = peakEquity > 0 ? ((peakEquity - eq) / peakEquity) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }

  const finalPrice = bars[bars.length - 1].close;
  const finalEquity = cash + shares * finalPrice;
  const startPrice = bars[warmup].close || 1;
  const buyAndHoldReturnPct = ((finalPrice - startPrice) / startPrice) * 100;
  const netReturnPct = ((finalEquity - 10_000) / 10_000) * 100;
  const closedTrades = wins + losses;
  const winRatePct = closedTrades > 0 ? (wins / closedTrades) * 100 : 0;
  const profitFactor =
    grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 3.0 : 1.0;

  return {
    netReturnPct: round2(netReturnPct),
    buyAndHoldReturnPct: round2(buyAndHoldReturnPct),
    winRatePct: round2(winRatePct),
    profitFactor: round2(Math.min(9.99, profitFactor)),
    maxDrawdownPct: round2(maxDd),
    tradeCount: closedTrades + (shares > 0 ? 1 : 0),
    disclaimer:
      'Walk-forward backtest on historical Yahoo Finance daily bars (5 bps slippage included). Past performance never guarantees future profit.',
  };
}

export function analyzeStockQuant(params: {
  symbol: string;
  label: string;
  price: number;
  previousClose: number;
  fetchedAt: string;
  bars: OhlcvBar[];
}): StockQuantAnalysis {
  const { symbol, label, price, previousClose, fetchedAt, bars } = params;
  const cleanBars = bars.filter(
    (b) => Number.isFinite(b.close) && b.close > 0 && Number.isFinite(b.high) && Number.isFinite(b.low)
  );
  const { compositeScore, signals, regime, metrics } = scoreEnsembleAtIndex(cleanBars);
  const backtest3m = runWalkForwardBacktest(cleanBars);

  let action: QuantAction = 'HOLD';
  if (compositeScore >= 45) action = 'STRONG BUY';
  else if (compositeScore >= 20) action = 'BUY';
  else if (compositeScore <= -45) action = 'STRONG SELL';
  else if (compositeScore <= -20) action = 'SELL';

  const atr = Math.max(price * 0.012, metrics.atr14);
  const stopDistance = 1.8 * atr;
  const targetDistance = 3.6 * atr;
  const suggestedStopLoss = round2(Math.max(0.01, price - stopDistance));
  const suggestedTakeProfit = round2(price + targetDistance);
  const suggestedRiskReward = stopDistance > 0 ? round2(targetDistance / stopDistance) : 2.0;

  // Volatility-scaled position cap (inverse volatility parity)
  const rawWeight = metrics.annualizedVolPct > 0 ? (15 / metrics.annualizedVolPct) * 18 : 15;
  const suggestedMaxWeightPct = round2(clamp(rawWeight, 5, 25));

  const alignedCount = signals.filter((s) =>
    compositeScore >= 0 ? s.vote === 'Bullish' : s.vote === 'Bearish'
  ).length;
  const confidencePct = Math.round(clamp(42 + Math.abs(compositeScore) * 0.45 + alignedCount * 3, 45, 92));

  const changePct = previousClose > 0 ? ((price - previousClose) / previousClose) * 100 : 0;

  const rationale = `${action} (${compositeScore > 0 ? '+' : ''}${compositeScore.toFixed(1)}/100) · ${regime} regime. ${alignedCount}/7 algorithms align; ATR stop at $${suggestedStopLoss.toFixed(2)} and 2.0R target at $${suggestedTakeProfit.toFixed(2)}.`;

  return {
    symbol,
    label,
    price: round2(price),
    previousClose: round2(previousClose),
    changePct: round2(changePct),
    fetchedAt,
    barCount: cleanBars.length,
    compositeScore,
    action,
    regime,
    confidencePct,
    suggestedStopLoss,
    suggestedTakeProfit,
    suggestedRiskReward,
    suggestedMaxWeightPct,
    rationale,
    signals,
    metrics,
    backtest3m,
  };
}

export function planAlgoPaperRebalance(params: {
  analyses: StockQuantAnalysis[];
  paperCashUsd: number;
  holdings: Record<string, { shares: number; avgCost: number }>;
  riskProfile: QuantRiskProfile;
}): PlannedAlgoOrder[] {
  const { analyses, paperCashUsd, holdings, riskProfile } = params;
  const orders: PlannedAlgoOrder[] = [];
  const priceBySym = new Map(analyses.map((a) => [a.symbol, a.price]));

  const holdingsValue = Object.entries(holdings).reduce((sum, [sym, pos]) => {
    const px = priceBySym.get(sym) ?? pos.avgCost;
    return sum + pos.shares * px;
  }, 0);
  const totalEquity = paperCashUsd + holdingsValue;

  const buyThreshold = riskProfile === 'conservative' ? 35 : riskProfile === 'moderate' ? 22 : 14;
  const sellThreshold = riskProfile === 'conservative' ? -15 : riskProfile === 'moderate' ? -22 : -30;
  const riskScale = riskProfile === 'conservative' ? 0.55 : riskProfile === 'moderate' ? 1.0 : 1.35;
  const minCashReserve =
    totalEquity * (riskProfile === 'conservative' ? 0.35 : riskProfile === 'moderate' ? 0.2 : 0.1);

  // 1. Risk Protection & Profit-Taking Exits First
  for (const analysis of analyses) {
    const pos = holdings[analysis.symbol];
    if (!pos || pos.shares <= 0 || analysis.price <= 0) continue;

    const pnlPct = pos.avgCost > 0 ? ((analysis.price - pos.avgCost) / pos.avgCost) * 100 : 0;
    const stopTriggered = analysis.price <= analysis.suggestedStopLoss && pnlPct <= -2.5;
    const targetTriggered = analysis.price >= analysis.suggestedTakeProfit && pnlPct >= 5;
    const bearishExit = analysis.compositeScore <= sellThreshold;

    if (stopTriggered || targetTriggered || bearishExit) {
      const sharesToSell = round4(
        stopTriggered || analysis.compositeScore <= -40 ? pos.shares : pos.shares * 0.5
      );
      if (sharesToSell > 0) {
        orders.push({
          symbol: analysis.symbol,
          side: 'SELL',
          shares: sharesToSell,
          price: analysis.price,
          estimatedTotalUsd: round2(sharesToSell * analysis.price),
          stopLoss: analysis.suggestedStopLoss,
          takeProfit: analysis.suggestedTakeProfit,
          reason: stopTriggered
            ? `ATR stop-loss discipline (${pnlPct.toFixed(2)}% vs cost $${pos.avgCost.toFixed(2)}).`
            : targetTriggered
              ? `Take-profit trim (+${pnlPct.toFixed(2)}% above cost $${pos.avgCost.toFixed(2)}).`
              : `Bearish ensemble score (${analysis.compositeScore}/100) — trimming risk.`,
        });
      }
    }
  }

  // 2. Top-Ranked High-Conviction Paper Entries (strictly capped by cash reserve & max position weight)
  let remainingDeployableCash = Math.max(0, paperCashUsd - minCashReserve);
  const topCandidates = analyses
    .filter((a) => a.compositeScore >= buyThreshold && a.price > 0)
    .sort((a, b) => b.compositeScore - a.compositeScore)
    .slice(0, 3);

  for (const cand of topCandidates) {
    if (remainingDeployableCash < 100) break;
    const existingVal = (holdings[cand.symbol]?.shares ?? 0) * cand.price;
    const maxSymbolUsd =
      totalEquity * clamp((cand.suggestedMaxWeightPct * riskScale) / 100, 0.05, 0.28);
    const headroomUsd = maxSymbolUsd - existingVal;
    if (headroomUsd < 100) continue;

    const targetSpend = Math.min(headroomUsd, remainingDeployableCash, totalEquity * 0.16 * riskScale);
    const shares = round4(targetSpend / cand.price);
    if (shares <= 0.01) continue;

    const spendUsd = round2(shares * cand.price);
    remainingDeployableCash = Math.max(0, remainingDeployableCash - spendUsd);
    orders.push({
      symbol: cand.symbol,
      side: 'BUY',
      shares,
      price: cand.price,
      estimatedTotalUsd: spendUsd,
      stopLoss: cand.suggestedStopLoss,
      takeProfit: cand.suggestedTakeProfit,
      reason: `${cand.action} (+${cand.compositeScore}/100 · Sharpe ${cand.metrics.sharpe3m.toFixed(2)} · 2.0R stop $${cand.suggestedStopLoss.toFixed(2)}).`,
    });
  }

  return orders;
}
