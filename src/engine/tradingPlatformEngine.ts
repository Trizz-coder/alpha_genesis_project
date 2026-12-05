import { CryptoAppState, CryptoSymbol, MarketAsset, execFiatRamp } from './cryptoPlatformSimulator';
import { PriceBar, RiskProfile, computeRSI, computeSMA, generateTradeInsights } from './tradeInsights';

// Strictly spot & conditional paper order types — NO margin, NO futures, NO options.
export type AdvancedOrderType = 'MARKET' | 'LIMIT' | 'STOP_LIMIT' | 'TRAILING_STOP' | 'OCO';
export type TimeInForce = 'GTC' | 'IOC' | 'FOK';

export interface ConditionalPaperOrder {
  id: string;
  symbol: CryptoSymbol;
  side: 'BUY' | 'SELL';
  orderType: AdvancedOrderType;
  timeInForce: TimeInForce;
  quantity: number;
  limitPrice: number;
  stopTriggerPrice?: number;
  trailPct?: number;
  peakOrTroughPrice?: number;
  takeProfitPrice?: number;
  stopLossPrice?: number;
  status: 'OPEN' | 'FILLED' | 'CANCELED';
  createdAt: string;
  filledAt?: string;
  filledPrice?: number;
  explanation: string;
}

export interface PriceAlert {
  id: string;
  symbol: string;
  assetKind: 'crypto' | 'stock';
  condition: 'above' | 'below';
  targetPrice: number;
  active: boolean;
  triggeredAt?: string;
  triggeredPrice?: number;
  createdAt: string;
}

export interface PaperTradeLedgerRow {
  id: string;
  timestamp: string;
  assetClass: 'Crypto' | 'Stock';
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType: string;
  quantity: number;
  priceUsd: number;
  totalUsd: number;
  source: 'Ticket' | 'Conditional' | 'Signal Bot' | 'Stocks Paper' | 'AI Quant Paper';
}

export interface BacktestEquityPoint {
  bar: number;
  strategyEquity: number;
  buyHoldEquity: number;
  price: number;
}

export interface BacktestResult {
  symbol: CryptoSymbol;
  profile: RiskProfile;
  barsTested: number;
  initialCapitalUsd: number;
  finalEquityUsd: number;
  totalReturnPct: number;
  buyHoldReturnPct: number;
  winRatePct: number;
  maxDrawdownPct: number;
  tradesCount: number;
  wins: number;
  losses: number;
  equityCurve: BacktestEquityPoint[];
  disclaimer: string;
}

const CONDITIONAL_ORDERS_KEY = 'alpha_genesis_conditional_orders_v1';
const PRICE_ALERTS_KEY = 'alpha_genesis_price_alerts_v1';
const PAPER_LEDGER_KEY = 'alpha_genesis_paper_ledger_v1';

export function explainOrderType(
  orderType: AdvancedOrderType,
  tif: TimeInForce,
  symbol: CryptoSymbol
): { summary: string; tifLabel: string } {
  const tifLabel =
    tif === 'GTC'
      ? 'GTC (Good-Til-Canceled): stays open until filled or you cancel it.'
      : tif === 'IOC'
        ? 'IOC (Immediate-or-Cancel): fills right away if spot matches; otherwise cancels immediately.'
        : 'FOK (Fill-or-Kill): requires immediate full fill at current liquidity or cancels at once.';

  switch (orderType) {
    case 'MARKET':
      return {
        summary: `Executes right now at the live ${symbol} spot quote without waiting for a limit level.`,
        tifLabel,
      };
    case 'LIMIT':
      return {
        summary: `Waits for ${symbol} spot price to reach your limit price or better before filling.`,
        tifLabel,
      };
    case 'STOP_LIMIT':
      return {
        summary: `Arms silently until ${symbol} crosses your stop trigger, then submits your limit price order.`,
        tifLabel,
      };
    case 'TRAILING_STOP':
      return {
        summary: `Tracks favorable price moves automatically and triggers when ${symbol} pulls back by your trailing %.`,
        tifLabel,
      };
    case 'OCO':
      return {
        summary: `One-Cancels-the-Other pairs a Take-Profit target with a Stop-Loss guard; whichever fills first cancels the other.`,
        tifLabel,
      };
  }
}

export function loadConditionalOrders(): ConditionalPaperOrder[] {
  try {
    const raw = localStorage.getItem(CONDITIONAL_ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveConditionalOrders(orders: ConditionalPaperOrder[]): void {
  try {
    localStorage.setItem(CONDITIONAL_ORDERS_KEY, JSON.stringify(orders.slice(0, 80)));
  } catch {
    // ignore storage errors
  }
}

export function loadPriceAlerts(): PriceAlert[] {
  try {
    const raw = localStorage.getItem(PRICE_ALERTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePriceAlerts(alerts: PriceAlert[]): void {
  try {
    localStorage.setItem(PRICE_ALERTS_KEY, JSON.stringify(alerts.slice(0, 60)));
  } catch {
    // ignore
  }
}

export function loadPaperLedger(): PaperTradeLedgerRow[] {
  try {
    const raw = localStorage.getItem(PAPER_LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePaperLedger(rows: PaperTradeLedgerRow[]): void {
  try {
    localStorage.setItem(PAPER_LEDGER_KEY, JSON.stringify(rows.slice(0, 200)));
  } catch {
    // ignore
  }
}

export function evaluateConditionalOrders(
  orders: ConditionalPaperOrder[],
  markets: MarketAsset[],
  cryptoState: CryptoAppState
): {
  nextOrders: ConditionalPaperOrder[];
  nextCrypto: CryptoAppState;
  executedRows: PaperTradeLedgerRow[];
  events: string[];
} {
  let workingCrypto = cryptoState;
  const priceBySym = new Map(markets.map((m) => [m.symbol, m.priceUsd]));
  const executedRows: PaperTradeLedgerRow[] = [];
  const events: string[] = [];
  let changed = false;

  const nextOrders = orders.map((order): ConditionalPaperOrder => {
    if (order.status !== 'OPEN') return order;
    const spot = priceBySym.get(order.symbol);
    if (!spot || spot <= 0) return order;

    let shouldFill = false;
    let fillPrice = spot;
    let updatedWatermark = order.peakOrTroughPrice ?? spot;
    let triggerNote = '';

    if (order.orderType === 'LIMIT') {
      if (order.side === 'BUY' && spot <= order.limitPrice) {
        shouldFill = true;
        fillPrice = Math.min(spot, order.limitPrice);
        triggerNote = `Limit BUY filled at $${fillPrice.toFixed(2)}`;
      } else if (order.side === 'SELL' && spot >= order.limitPrice) {
        shouldFill = true;
        fillPrice = Math.max(spot, order.limitPrice);
        triggerNote = `Limit SELL filled at $${fillPrice.toFixed(2)}`;
      }
    } else if (order.orderType === 'STOP_LIMIT' && order.stopTriggerPrice) {
      if (order.side === 'BUY' && spot >= order.stopTriggerPrice && spot <= order.limitPrice) {
        shouldFill = true;
        fillPrice = spot;
        triggerNote = `Stop-Limit BUY triggered above $${order.stopTriggerPrice.toFixed(2)}`;
      } else if (order.side === 'SELL' && spot <= order.stopTriggerPrice && spot >= order.limitPrice) {
        shouldFill = true;
        fillPrice = spot;
        triggerNote = `Stop-Limit SELL triggered below $${order.stopTriggerPrice.toFixed(2)}`;
      }
    } else if (order.orderType === 'TRAILING_STOP' && order.trailPct && order.trailPct > 0) {
      if (order.side === 'SELL') {
        if (spot > updatedWatermark) {
          updatedWatermark = spot;
          changed = true;
        }
        const stopLevel = updatedWatermark * (1 - order.trailPct / 100);
        if (spot <= stopLevel) {
          shouldFill = true;
          fillPrice = spot;
          triggerNote = `Trailing Stop SELL (${order.trailPct}%) fired from peak $${updatedWatermark.toFixed(2)}`;
        }
      } else {
        if (spot < updatedWatermark) {
          updatedWatermark = spot;
          changed = true;
        }
        const triggerLevel = updatedWatermark * (1 + order.trailPct / 100);
        if (spot >= triggerLevel) {
          shouldFill = true;
          fillPrice = spot;
          triggerNote = `Trailing Stop BUY (${order.trailPct}%) fired from trough $${updatedWatermark.toFixed(2)}`;
        }
      }
    } else if (order.orderType === 'OCO' && order.takeProfitPrice && order.stopLossPrice) {
      if (order.side === 'SELL') {
        if (spot >= order.takeProfitPrice) {
          shouldFill = true;
          fillPrice = spot;
          triggerNote = `OCO Take-Profit SELL hit $${order.takeProfitPrice.toFixed(2)} (Stop-Loss leg canceled)`;
        } else if (spot <= order.stopLossPrice) {
          shouldFill = true;
          fillPrice = spot;
          triggerNote = `OCO Stop-Loss SELL hit $${order.stopLossPrice.toFixed(2)} (Take-Profit leg canceled)`;
        }
      } else {
        if (spot <= order.takeProfitPrice) {
          shouldFill = true;
          fillPrice = spot;
          triggerNote = `OCO Entry BUY hit $${order.takeProfitPrice.toFixed(2)}`;
        } else if (spot >= order.stopLossPrice) {
          shouldFill = true;
          fillPrice = spot;
          triggerNote = `OCO Breakout BUY hit $${order.stopLossPrice.toFixed(2)}`;
        }
      }
    }

    if (!shouldFill) {
      if (updatedWatermark !== order.peakOrTroughPrice) {
        return { ...order, peakOrTroughPrice: updatedWatermark };
      }
      return order;
    }

    const res = execFiatRamp(workingCrypto, {
      side: order.side === 'BUY' ? 'buy' : 'sell',
      symbol: order.symbol,
      cryptoAmount: order.quantity,
      priceUsd: fillPrice,
    });

    if (!res.ok) {
      changed = true;
      events.push(`Conditional ${order.symbol} ${order.orderType} canceled: ${res.message}`);
      return {
        ...order,
        status: 'CANCELED',
        explanation: `${order.explanation} · Canceled on trigger: ${res.message}`,
      };
    }

    workingCrypto = res.next;
    changed = true;
    const nowTs = new Date().toLocaleTimeString('en-US', { hour12: false });
    executedRows.push({
      id: `cond-${order.id}`,
      timestamp: nowTs,
      assetClass: 'Crypto',
      symbol: order.symbol,
      side: order.side,
      orderType: order.orderType,
      quantity: order.quantity,
      priceUsd: fillPrice,
      totalUsd: Number((order.quantity * fillPrice).toFixed(2)),
      source: 'Conditional',
    });
    events.push(`Paper fill: ${triggerNote}`);

    return {
      ...order,
      status: 'FILLED',
      filledAt: nowTs,
      filledPrice: fillPrice,
      peakOrTroughPrice: updatedWatermark,
      explanation: triggerNote,
    };
  });

  return {
    nextOrders: changed ? nextOrders : orders,
    nextCrypto: workingCrypto,
    executedRows,
    events,
  };
}

export function runStrategyBacktest(params: {
  bars: PriceBar[];
  symbol: CryptoSymbol;
  profile: RiskProfile;
  initialCapitalUsd?: number;
}): BacktestResult {
  const { bars, symbol, profile, initialCapitalUsd = 10000 } = params;
  if (bars.length < 15) {
    return {
      symbol,
      profile,
      barsTested: bars.length,
      initialCapitalUsd,
      finalEquityUsd: initialCapitalUsd,
      totalReturnPct: 0,
      buyHoldReturnPct: 0,
      winRatePct: 0,
      maxDrawdownPct: 0,
      tradesCount: 0,
      wins: 0,
      losses: 0,
      equityCurve: [],
      disclaimer: 'Test of the past (Paper backtest) — insufficient bars loaded.',
    };
  }

  let cash = initialCapitalUsd;
  let units = 0;
  let entryPrice = 0;
  let wins = 0;
  let losses = 0;
  let peakEquity = initialCapitalUsd;
  let maxDrawdownPct = 0;

  const startBar = Math.min(20, Math.floor(bars.length / 3));
  const firstClose = bars[startBar].close;
  const equityCurve: BacktestEquityPoint[] = [];

  for (let i = startBar; i < bars.length; i++) {
    const slice = bars.slice(0, i + 1);
    const px = bars[i].close;
    const insight = generateTradeInsights({
      symbol,
      currentPrice: px,
      bars: slice,
      cashBalance: cash,
      currentPositionShares: units,
      riskProfile: profile,
    });

    const closes = slice.map((b) => b.close);
    const sma20 = computeSMA(closes, 20);
    const rsi = computeRSI(closes, 14);

    if (units === 0 && insight.side === 'BUY' && (insight.confidenceScore >= 52 || rsi < 42 || px > sma20)) {
      const alloc = profile === 'conservative' ? 0.35 : profile === 'moderate' ? 0.6 : 0.85;
      const spend = cash * alloc;
      if (spend > 10) {
        units = spend / px;
        cash -= spend;
        entryPrice = px;
      }
    } else if (units > 0 && (insight.side === 'SELL' || rsi > 72 || px < sma20 * 0.985)) {
      const proceeds = units * px;
      if (px >= entryPrice) wins += 1;
      else losses += 1;
      cash += proceeds;
      units = 0;
      entryPrice = 0;
    }

    const eq = cash + units * px;
    if (eq > peakEquity) peakEquity = eq;
    const dd = peakEquity > 0 ? ((peakEquity - eq) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    equityCurve.push({
      bar: i + 1,
      strategyEquity: Number(eq.toFixed(2)),
      buyHoldEquity: Number(((initialCapitalUsd / firstClose) * px).toFixed(2)),
      price: px,
    });
  }

  const lastPrice = bars[bars.length - 1].close;
  const finalEquityUsd = Number((cash + units * lastPrice).toFixed(2));
  if (units > 0) {
    if (lastPrice >= entryPrice) wins += 1;
    else losses += 1;
  }

  const tradesCount = wins + losses;
  const totalReturnPct = ((finalEquityUsd - initialCapitalUsd) / initialCapitalUsd) * 100;
  const buyHoldReturnPct = ((lastPrice - firstClose) / firstClose) * 100;
  const winRatePct = tradesCount > 0 ? (wins / tradesCount) * 100 : 0;

  return {
    symbol,
    profile,
    barsTested: bars.length,
    initialCapitalUsd,
    finalEquityUsd,
    totalReturnPct: Number(totalReturnPct.toFixed(2)),
    buyHoldReturnPct: Number(buyHoldReturnPct.toFixed(2)),
    winRatePct: Number(winRatePct.toFixed(1)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    tradesCount,
    wins,
    losses,
    equityCurve,
    disclaimer:
      'Test of the past (Paper backtest) — simulated historical replay does not predict or guarantee future results.',
  };
}

export function computePortfolioAnalytics(rows: PaperTradeLedgerRow[]) {
  if (rows.length === 0) {
    return {
      totalTrades: 0,
      totalVolumeUsd: 0,
      realizedPnlUsd: 0,
      bestTradeUsd: 0,
      worstTradeUsd: 0,
      maxDrawdownPct: 0,
      equitySeries: [] as Array<{ index: number; label: string; cumulativePnl: number }>,
    };
  }

  const chronological = [...rows].reverse();
  const avgCost = new Map<string, { qty: number; costBasisUsd: number }>();
  let cumulativePnl = 0;
  let peakPnl = 0;
  let maxDrawdownUsd = 0;
  let bestTradeUsd = 0;
  let worstTradeUsd = 0;
  let totalVolumeUsd = 0;
  const equitySeries: Array<{ index: number; label: string; cumulativePnl: number }> = [];

  chronological.forEach((row, idx) => {
    totalVolumeUsd += row.totalUsd;
    const pos = avgCost.get(row.symbol) || { qty: 0, costBasisUsd: 0 };
    let tradePnl = 0;

    if (row.side === 'BUY') {
      pos.qty += row.quantity;
      pos.costBasisUsd += row.totalUsd;
      avgCost.set(row.symbol, pos);
    } else {
      const avgUnit = pos.qty > 0 ? pos.costBasisUsd / pos.qty : row.priceUsd;
      const closedQty = Math.min(pos.qty > 0 ? pos.qty : row.quantity, row.quantity);
      tradePnl = (row.priceUsd - avgUnit) * closedQty;
      pos.qty = Math.max(0, pos.qty - closedQty);
      pos.costBasisUsd = pos.qty * avgUnit;
      avgCost.set(row.symbol, pos);
      cumulativePnl += tradePnl;
      if (tradePnl > bestTradeUsd) bestTradeUsd = tradePnl;
      if (tradePnl < worstTradeUsd) worstTradeUsd = tradePnl;
    }

    if (cumulativePnl > peakPnl) peakPnl = cumulativePnl;
    const dd = peakPnl - cumulativePnl;
    if (dd > maxDrawdownUsd) maxDrawdownUsd = dd;

    equitySeries.push({
      index: idx + 1,
      label: `${row.symbol} ${row.side}`,
      cumulativePnl: Number(cumulativePnl.toFixed(2)),
    });
  });

  const baseCapital = 25000;
  const maxDrawdownPct = Number(((maxDrawdownUsd / Math.max(baseCapital, baseCapital + peakPnl)) * 100).toFixed(2));

  return {
    totalTrades: rows.length,
    totalVolumeUsd: Number(totalVolumeUsd.toFixed(2)),
    realizedPnlUsd: Number(cumulativePnl.toFixed(2)),
    bestTradeUsd: Number(bestTradeUsd.toFixed(2)),
    worstTradeUsd: Number(worstTradeUsd.toFixed(2)),
    maxDrawdownPct,
    equitySeries,
  };
}

export function buildTradesCsv(rows: PaperTradeLedgerRow[]): string {
  const header = 'ID,Timestamp,AssetClass,Symbol,Side,OrderType,Quantity,PriceUSD,TotalUSD,Source';
  const lines = rows.map((r) =>
    [
      r.id,
      r.timestamp,
      r.assetClass,
      r.symbol,
      r.side,
      r.orderType,
      r.quantity,
      r.priceUsd.toFixed(4),
      r.totalUsd.toFixed(2),
      r.source,
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(',')
  );
  return [header, ...lines].join('\n');
}
