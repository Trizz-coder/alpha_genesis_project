export interface StockQuoteItem {
  symbol: string;
  label: string;
  kind: 'index' | 'equity';
  price: number | null;
  previousClose: number | null;
  change: number | null;
  changePct: number | null;
  currency: string;
  marketState: string;
  fetchedAt: string;
  /** True only for real-time (IBKR) quotes; Yahoo delayed quotes are live=false. */
  live: boolean;
  /** True when a usable price is present, regardless of live/delayed. */
  available?: boolean;
  source?: string;
  delayed?: boolean;
  error?: string;
}

export interface StockPaperTrade {
  id: string;
  timestamp: string;
  mode: 'Paper trade';
  symbol: string;
  side: 'BUY' | 'SELL';
  shares: number;
  price: number;
  feeUsd?: number;
  totalUsd: number;
  source?: string;
}

export interface StocksPaperState {
  paperCashUsd: number;
  holdings: Record<string, { shares: number; avgCost: number }>;
  watchlist: string[];
  trades: StockPaperTrade[];
  autoRefresh: boolean;
}

const STORAGE_KEY = 'alpha_genesis_stocks_paper_v1';

export function createInitialStocksPaperState(): StocksPaperState {
  return {
    paperCashUsd: 50000,
    holdings: {},
    watchlist: ['AAPL', 'MSFT', 'NVDA', 'TSLA'],
    trades: [],
    autoRefresh: true,
  };
}

export function loadStocksPaperState(): StocksPaperState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialStocksPaperState();
    const parsed = JSON.parse(raw) as Partial<StocksPaperState>;
    const fallback = createInitialStocksPaperState();
    return {
      paperCashUsd:
        typeof parsed.paperCashUsd === 'number' ? parsed.paperCashUsd : fallback.paperCashUsd,
      holdings: parsed.holdings && typeof parsed.holdings === 'object' ? parsed.holdings : {},
      watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist : fallback.watchlist,
      trades: Array.isArray(parsed.trades) ? parsed.trades : [],
      autoRefresh: typeof parsed.autoRefresh === 'boolean' ? parsed.autoRefresh : true,
    };
  } catch {
    return createInitialStocksPaperState();
  }
}

export function saveStocksPaperState(state: StocksPaperState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function executeStockPaperTrade(
  state: StocksPaperState,
  params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    price: number;
    feeUsd?: number;
    source?: string;
  }
): { ok: boolean; message: string; next: StocksPaperState; receipt?: StockPaperTrade } {
  const { symbol, side, shares, price, source } = params;
  const feeUsd = Number((params.feeUsd ?? 0).toFixed(2));
  if (!(shares > 0) || !(price > 0)) {
    return { ok: false, message: 'Enter a valid positive share count and live quote price.', next: state };
  }

  const grossUsd = Number((shares * price).toFixed(2));
  const totalUsd = side === 'BUY' ? Number((grossUsd + feeUsd).toFixed(2)) : Number(Math.max(0, grossUsd - feeUsd).toFixed(2));
  const next: StocksPaperState = JSON.parse(JSON.stringify(state));

  if (side === 'BUY') {
    if (next.paperCashUsd < totalUsd) {
      return { ok: false, message: 'Insufficient paper cash balance for simulated stock order.', next: state };
    }
    const existing = next.holdings[symbol] || { shares: 0, avgCost: 0 };
    const newShares = Number((existing.shares + shares).toFixed(4));
    const newCostBasis = existing.shares * existing.avgCost + totalUsd;
    next.paperCashUsd = Number((next.paperCashUsd - totalUsd).toFixed(2));
    next.holdings[symbol] = {
      shares: newShares,
      avgCost: Number((newCostBasis / newShares).toFixed(2)),
    };
  } else {
    const existing = next.holdings[symbol];
    if (!existing || existing.shares < shares) {
      return { ok: false, message: `Insufficient paper ${symbol} shares to sell.`, next: state };
    }
    const remaining = Number((existing.shares - shares).toFixed(4));
    if (remaining <= 0) {
      delete next.holdings[symbol];
    } else {
      next.holdings[symbol] = { shares: remaining, avgCost: existing.avgCost };
    }
    next.paperCashUsd = Number((next.paperCashUsd + totalUsd).toFixed(2));
  }

  const receipt: StockPaperTrade = {
    id: `stk-${Date.now()}`,
    timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
    mode: 'Paper trade',
    symbol,
    side,
    shares,
    price,
    feeUsd,
    totalUsd,
    ...(source ? { source } : {}),
  };

  next.trades = [receipt, ...next.trades];

  return {
    ok: true,
    message: `Paper trade: ${side === 'BUY' ? 'bought' : 'sold'} ${shares} ${symbol} @ $${price.toFixed(2)} (Fee: $${feeUsd.toFixed(2)} · Total: $${totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}).`,
    next,
    receipt,
  };
}
