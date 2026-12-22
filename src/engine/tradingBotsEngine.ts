import { CryptoAppState, CryptoSymbol, execFiatRamp } from './cryptoPlatformSimulator';
import { PriceBar, RiskProfile, computeRSI, computeSMA, generateTradeInsights } from './tradeInsights';

export type BotProfile = 'conservative' | 'moderate' | 'aggressive';

export interface SignalBotConfig {
  id: string;
  name: string;
  profile: BotProfile;
  enabled: boolean;
  maxAllocationPct: number;
  stopLossPct: number;
  takeProfitPct: number;
  allowedCoins: CryptoSymbol[];
  lastRunAt: string | null;
  lastDecision: string | null;
  lastExplanation: string | null;
}

export interface BotTradeRecord {
  id: string;
  timestamp: string;
  mode: 'Paper trade' | 'Live';
  botId: string;
  botName: string;
  kind: 'Signal' | 'Arbitrage';
  symbol: CryptoSymbol;
  side: 'BUY' | 'SELL' | 'ARB';
  quantity: number;
  priceUsd: number;
  grossGapPct?: number;
  feesUsd: number;
  netAfterFeeUsd?: number;
  reason: string;
}

export interface ArbitrageScanRow {
  symbol: 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM';
  venues: {
    coinbase: number | null;
    kraken: number | null;
    coingecko: number | null;
  };
  bestBuyVenue: string | null;
  bestBuyPrice: number | null;
  bestSellVenue: string | null;
  bestSellPrice: number | null;
  grossGapPct: number;
  liveVenuesCount: number;
  errors: string[];
}

export interface ArbitrageBotConfig {
  enabled: boolean;
  tradeNotionalUsd: number;
  buyLegFeeBps: number;
  sellLegFeeBps: number;
  minNetProfitUsd: number;
}

export interface TradingBotsState {
  signalBots: SignalBotConfig[];
  arbitrageBot: ArbitrageBotConfig;
  ownerLiveSwitch: boolean;
  tradeHistory: BotTradeRecord[];
}

const STORAGE_KEY = 'alpha_genesis_trading_bots_v1';

export function createInitialBotsState(): TradingBotsState {
  return {
    signalBots: [
      {
        id: 'bot-conservative',
        name: 'Steady Trend Watcher',
        profile: 'conservative',
        enabled: false,
        maxAllocationPct: 5,
        stopLossPct: 2.5,
        takeProfitPct: 5.0,
        allowedCoins: ['BTC', 'ETH'],
        lastRunAt: null,
        lastDecision: null,
        lastExplanation: null,
      },
      {
        id: 'bot-moderate',
        name: 'Balanced Momentum Bot',
        profile: 'moderate',
        enabled: false,
        maxAllocationPct: 10,
        stopLossPct: 4.0,
        takeProfitPct: 8.5,
        allowedCoins: ['BTC', 'ETH', 'SOL', 'DOT'],
        lastRunAt: null,
        lastDecision: null,
        lastExplanation: null,
      },
      {
        id: 'bot-aggressive',
        name: 'Active Swing Scanner',
        profile: 'aggressive',
        enabled: false,
        maxAllocationPct: 18,
        stopLossPct: 6.0,
        takeProfitPct: 14.0,
        allowedCoins: ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM'],
        lastRunAt: null,
        lastDecision: null,
        lastExplanation: null,
      },
    ],
    arbitrageBot: {
      enabled: false,
      tradeNotionalUsd: 1000,
      buyLegFeeBps: 40,
      sellLegFeeBps: 40,
      minNetProfitUsd: 2.5,
    },
    ownerLiveSwitch: false,
    tradeHistory: [],
  };
}

export function loadTradingBotsState(): TradingBotsState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialBotsState();
    const parsed = JSON.parse(raw) as Partial<TradingBotsState>;
    const fallback = createInitialBotsState();
    return {
      signalBots:
        Array.isArray(parsed.signalBots) && parsed.signalBots.length > 0
          ? parsed.signalBots
          : fallback.signalBots,
      arbitrageBot: parsed.arbitrageBot
        ? { ...fallback.arbitrageBot, ...parsed.arbitrageBot }
        : fallback.arbitrageBot,
      ownerLiveSwitch: Boolean(parsed.ownerLiveSwitch),
      tradeHistory: Array.isArray(parsed.tradeHistory) ? parsed.tradeHistory : [],
    };
  } catch {
    return createInitialBotsState();
  }
}

export function saveTradingBotsState(state: TradingBotsState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function checkLiveTradingTripleGate(params: {
  walletConnected: boolean;
  /** Gate 2: ALPHA_SECRET_KEY + OWNER_API_TOKEN on the server (not ALPHA_AI_API_KEY). */
  secretsConfigured: boolean;
  secretsDetail?: string;
  ownerLiveSwitch: boolean;
}): {
  liveAllowed: boolean;
  gates: Array<{ id: string; label: string; passed: boolean; detail: string }>;
} {
  const gates = [
    {
      id: 'wallet',
      label: 'Real wallet or exchange account connected',
      passed: params.walletConnected,
      detail: params.walletConnected
        ? 'Browser/hardware wallet connected.'
        : 'Locked: Connect a real wallet or exchange account first.',
    },
    {
      id: 'secrets',
      label: 'Server trading keys in Render Dashboard > alpha-genesis-env Environment Group',
      passed: params.secretsConfigured,
      detail:
        params.secretsDetail ||
        (params.secretsConfigured
          ? 'ALPHA_SECRET_KEY and OWNER_API_TOKEN present on the server (ALPHA_AI_API_KEY is Alpha AI Brain-only and not required here).'
          : 'Locked: ALPHA_SECRET_KEY and/or OWNER_API_TOKEN missing in Render Dashboard > alpha-genesis-env Environment Group.'),
    },
    {
      id: 'owner',
      label: 'Explicit owner live-trading authorization',
      passed: params.ownerLiveSwitch,
      detail: params.ownerLiveSwitch
        ? 'Owner switch enabled by Travis.'
        : params.walletConnected && params.secretsConfigured
          ? 'Ready to unlock: Gates 1 & 2 pass — Travis can turn on the Owner Live Switch above. Paper trading stays active until he does.'
          : 'Locked: Owner switch unlocks after Gate 1 (wallet connected) and Gate 2 (server trading keys) pass. Paper trading active.',
    },
  ];
  return {
    liveAllowed: gates.every((g) => g.passed),
    gates,
  };
}

export function runSignalBotCycle(params: {
  bot: SignalBotConfig;
  symbol: CryptoSymbol;
  currentPrice: number;
  bars: PriceBar[];
  cryptoState: CryptoAppState;
}): {
  ok: boolean;
  cryptoNext: CryptoAppState;
  trade: BotTradeRecord | null;
  explanation: string;
  decisionLabel: string;
} {
  const { bot, symbol, currentPrice, bars, cryptoState } = params;

  if (!bot.enabled) {
    return {
      ok: false,
      cryptoNext: cryptoState,
      trade: null,
      decisionLabel: 'Paused',
      explanation: `${bot.name} is turned off. Turn it on to run a simulated Paper trade check.`,
    };
  }

  if (!bot.allowedCoins.includes(symbol)) {
    return {
      ok: false,
      cryptoNext: cryptoState,
      trade: null,
      decisionLabel: `Skipped (${symbol} not allowlisted)`,
      explanation: `${bot.name} skipped ${symbol} because ${symbol} is outside its allowed coins list (${bot.allowedCoins.join(', ')}).`,
    };
  }

  if (!(currentPrice > 0) || bars.length < 3) {
    return {
      ok: false,
      cryptoNext: cryptoState,
      trade: null,
      decisionLabel: 'Insufficient price bars',
      explanation: `Not enough OHLC price bars for ${symbol} to evaluate SMA-20 / SMA-50 / RSI-14 safely.`,
    };
  }

  const closes = bars.map((b) => b.close);
  const sma20 = computeSMA(closes, 20);
  const sma50 = computeSMA(closes, 50);
  const rsi14 = computeRSI(closes, 14);

  const held = cryptoState.balances[symbol] || 0;
  const insight = generateTradeInsights({
    symbol,
    currentPrice,
    bars,
    cashBalance: cryptoState.fiatUsdBalance,
    currentPositionShares: held,
    riskProfile: bot.profile as RiskProfile,
  });

  const maxSpendUsd = cryptoState.fiatUsdBalance * (bot.maxAllocationPct / 100);
  let targetQty = insight.suggestedQuantity;
  if (insight.side === 'BUY') {
    const cappedQty = maxSpendUsd / currentPrice;
    targetQty = Number(Math.min(insight.suggestedQuantity, cappedQty).toFixed(symbol === 'BTC' || symbol === 'ETH' ? 4 : 2));
  } else {
    targetQty = Number(Math.min(insight.suggestedQuantity, held).toFixed(symbol === 'BTC' || symbol === 'ETH' ? 4 : 2));
  }

  if (!(targetQty > 0)) {
    return {
      ok: false,
      cryptoNext: cryptoState,
      trade: null,
      decisionLabel: 'Hold (Zero size)',
      explanation: `${bot.name} saw a ${insight.side} signal on ${symbol} (RSI ${rsi14.toFixed(1)}, alignment ${insight.confidenceScore}/100) but paper balance/allocation cap gave zero size.`,
    };
  }

  const rampRes = execFiatRamp(cryptoState, {
    side: insight.side === 'BUY' ? 'buy' : 'sell',
    symbol,
    cryptoAmount: targetQty,
    priceUsd: currentPrice,
  });

  if (!rampRes.ok) {
    return {
      ok: false,
      cryptoNext: cryptoState,
      trade: null,
      decisionLabel: 'Hold (Balance check)',
      explanation: `${bot.name} evaluated ${insight.side} ${targetQty} ${symbol}, but paper ledger blocked it: ${rampRes.message}.`,
    };
  }

  const stopPx =
    insight.side === 'BUY'
      ? currentPrice * (1 - bot.stopLossPct / 100)
      : currentPrice * (1 + bot.stopLossPct / 100);
  const tpPx =
    insight.side === 'BUY'
      ? currentPrice * (1 + bot.takeProfitPct / 100)
      : currentPrice * (1 - bot.takeProfitPct / 100);

  const explanation = `Paper trade: ${bot.name} (${bot.profile}) chose ${insight.side} ${targetQty} ${symbol} at $${currentPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} because 20-bar SMA ($${sma20.toFixed(2)}) vs 50-bar SMA ($${sma50.toFixed(2)}) and RSI-14 (${rsi14.toFixed(1)}) scored ${insight.confidenceScore}/100. Guardrails set at -${bot.stopLossPct}% stop ($${stopPx.toFixed(2)}) and +${bot.takeProfitPct}% target ($${tpPx.toFixed(2)}).`;

  const trade: BotTradeRecord = {
    id: `bot-tx-${Date.now()}`,
    timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
    mode: 'Paper trade',
    botId: bot.id,
    botName: bot.name,
    kind: 'Signal',
    symbol,
    side: insight.side,
    quantity: targetQty,
    priceUsd: currentPrice,
    feesUsd: 0,
    reason: explanation,
  };

  return {
    ok: true,
    cryptoNext: rampRes.next,
    trade,
    decisionLabel: `Paper trade ${insight.side} ${targetQty} ${symbol}`,
    explanation,
  };
}

export function evaluateArbitrageRow(
  row: ArbitrageScanRow,
  cfg: ArbitrageBotConfig
): {
  grossUsd: number;
  buyFeeUsd: number;
  sellFeeUsd: number;
  totalFeesUsd: number;
  netAfterFeeUsd: number;
  netAfterFeePct: number;
  profitableAfterFees: boolean;
  verdict: string;
} {
  const notional = Math.max(0, cfg.tradeNotionalUsd);
  const grossUsd = (notional * row.grossGapPct) / 100;
  const buyFeeUsd = (notional * cfg.buyLegFeeBps) / 10000;
  const sellFeeUsd = ((notional + grossUsd) * cfg.sellLegFeeBps) / 10000;
  const totalFeesUsd = buyFeeUsd + sellFeeUsd;
  const netAfterFeeUsd = grossUsd - totalFeesUsd;
  const netAfterFeePct = notional > 0 ? (netAfterFeeUsd / notional) * 100 : 0;
  const profitableAfterFees = row.liveVenuesCount >= 2 && netAfterFeeUsd >= cfg.minNetProfitUsd;

  let verdict = 'Waiting for at least 2 live venue feeds';
  if (row.liveVenuesCount >= 2) {
    if (netAfterFeeUsd <= 0) {
      verdict = `Fees wipe out gap: +$${grossUsd.toFixed(2)} gross minus $${totalFeesUsd.toFixed(2)} two-leg fees = -$${Math.abs(netAfterFeeUsd).toFixed(2)} net`;
    } else if (!profitableAfterFees) {
      verdict = `Thin net gain (+$${netAfterFeeUsd.toFixed(2)}) below $${cfg.minNetProfitUsd.toFixed(2)} minimum threshold`;
    } else {
      verdict = `Positive paper arbitrage: buy ${row.bestBuyVenue}, sell ${row.bestSellVenue} (+$${netAfterFeeUsd.toFixed(2)} after fees)`;
    }
  }

  return {
    grossUsd,
    buyFeeUsd,
    sellFeeUsd,
    totalFeesUsd,
    netAfterFeeUsd,
    netAfterFeePct,
    profitableAfterFees,
    verdict,
  };
}

export type ArbitrageVenueKey = 'coinbase' | 'kraken' | 'coingecko';

export const ARBITRAGE_VENUE_LABELS: Record<ArbitrageVenueKey, string> = {
  coinbase: 'Coinbase',
  kraken: 'Kraken',
  coingecko: 'CoinGecko',
};

export interface SelectedExchangeArbitrageAudit {
  buyVenue: ArbitrageVenueKey;
  sellVenue: ArbitrageVenueKey;
  buyPrice: number | null;
  sellPrice: number | null;
  unitSpreadUsd: number;
  grossGapPct: number;
  quantity: number;
  grossUsd: number;
  buyFeeUsd: number;
  sellFeeUsd: number;
  totalFeesUsd: number;
  netAfterFeeUsd: number;
  netAfterFeePct: number;
  profitableAfterFees: boolean;
  validPair: boolean;
  verdict: string;
}

export function evaluateSelectedExchangeArbitrage(
  row: ArbitrageScanRow,
  buyVenue: ArbitrageVenueKey,
  sellVenue: ArbitrageVenueKey,
  cfg: ArbitrageBotConfig
): SelectedExchangeArbitrageAudit {
  const buyPrice = row.venues[buyVenue];
  const sellPrice = row.venues[sellVenue];
  const notional = Math.max(0, cfg.tradeNotionalUsd);

  if (buyPrice === null || sellPrice === null || !(buyPrice > 0)) {
    return {
      buyVenue,
      sellVenue,
      buyPrice,
      sellPrice,
      unitSpreadUsd: 0,
      grossGapPct: 0,
      quantity: 0,
      grossUsd: 0,
      buyFeeUsd: 0,
      sellFeeUsd: 0,
      totalFeesUsd: 0,
      netAfterFeeUsd: 0,
      netAfterFeePct: 0,
      profitableAfterFees: false,
      validPair: false,
      verdict: `Paper audit unavailable: ${ARBITRAGE_VENUE_LABELS[buyVenue]} or ${ARBITRAGE_VENUE_LABELS[sellVenue]} quote is offline.`,
    };
  }

  if (buyVenue === sellVenue) {
    const buyFeeUsd = (notional * cfg.buyLegFeeBps) / 10000;
    const sellFeeUsd = (notional * cfg.sellLegFeeBps) / 10000;
    const totalFeesUsd = buyFeeUsd + sellFeeUsd;
    return {
      buyVenue,
      sellVenue,
      buyPrice,
      sellPrice,
      unitSpreadUsd: 0,
      grossGapPct: 0,
      quantity: notional / buyPrice,
      grossUsd: 0,
      buyFeeUsd,
      sellFeeUsd,
      totalFeesUsd,
      netAfterFeeUsd: -totalFeesUsd,
      netAfterFeePct: notional > 0 ? (-totalFeesUsd / notional) * 100 : 0,
      profitableAfterFees: false,
      validPair: false,
      verdict: `Same exchange selected (${ARBITRAGE_VENUE_LABELS[buyVenue]}): $0.00 price gap minus $${totalFeesUsd.toFixed(2)} two-leg fees = -$${totalFeesUsd.toFixed(2)} Paper loss.`,
    };
  }

  const unitSpreadUsd = sellPrice - buyPrice;
  const grossGapPct = ((sellPrice - buyPrice) / buyPrice) * 100;
  const quantity = notional / buyPrice;
  const grossUsd = (notional * grossGapPct) / 100;
  const buyFeeUsd = (notional * cfg.buyLegFeeBps) / 10000;
  const sellFeeUsd = (Math.max(0, notional + grossUsd) * cfg.sellLegFeeBps) / 10000;
  const totalFeesUsd = buyFeeUsd + sellFeeUsd;
  const netAfterFeeUsd = grossUsd - totalFeesUsd;
  const netAfterFeePct = notional > 0 ? (netAfterFeeUsd / notional) * 100 : 0;
  const profitableAfterFees = netAfterFeeUsd >= cfg.minNetProfitUsd;

  let verdict: string;
  if (grossUsd <= 0) {
    verdict = `Negative Paper spread (${grossGapPct.toFixed(3)}%): selling on ${ARBITRAGE_VENUE_LABELS[sellVenue]} is cheaper than buying on ${ARBITRAGE_VENUE_LABELS[buyVenue]}, plus -$${totalFeesUsd.toFixed(2)} fees.`;
  } else if (netAfterFeeUsd <= 0) {
    verdict = `Fees wipe out Paper spread: +$${grossUsd.toFixed(2)} gap minus $${totalFeesUsd.toFixed(2)} two-leg fees = -$${Math.abs(netAfterFeeUsd).toFixed(2)} Paper net loss.`;
  } else if (!profitableAfterFees) {
    verdict = `Thin Paper gain (+$${netAfterFeeUsd.toFixed(2)}) below $${cfg.minNetProfitUsd.toFixed(2)} minimum threshold.`;
  } else {
    verdict = `Positive Paper result: +$${netAfterFeeUsd.toFixed(2)} net after $${totalFeesUsd.toFixed(2)} two-leg fees (before slippage/latency).`;
  }

  return {
    buyVenue,
    sellVenue,
    buyPrice,
    sellPrice,
    unitSpreadUsd,
    grossGapPct,
    quantity,
    grossUsd,
    buyFeeUsd,
    sellFeeUsd,
    totalFeesUsd,
    netAfterFeeUsd,
    netAfterFeePct,
    profitableAfterFees,
    validPair: true,
    verdict,
  };
}

