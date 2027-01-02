import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Cpu,
  Globe,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { CryptoAppState, CryptoSymbol, MarketAsset } from '../engine/cryptoPlatformSimulator';
import { EvmState, formatUnits } from '../engine/evmSimulator';
import { SubstrateState, formatAssetAmount } from '../engine/substrateSimulator';
import {
  PriceBar,
  RiskProfile,
  TradeSide,
  computeRSI,
  computeSMA,
  generateTradeInsights,
} from '../engine/tradeInsights';
import {
  AdvancedOrderType,
  ConditionalPaperOrder,
  PaperTradeLedgerRow,
  PriceAlert,
  TimeInForce,
  explainOrderType,
} from '../engine/tradingPlatformEngine';
import { StreamStatus } from '../services/marketDataStream';
import { fetchJson } from '../services/fetchJson';
import type { PersistedTradeOrder } from '../services/firestoreSync';
import type { WalletAddresses } from './AlphaGenesisMultiChainWallet';
import { AlphaGenesisLogo } from './AlphaGenesisLogo';
import { BacktestAnalyticsPanel } from './BacktestAnalyticsPanel';
import { CandlestickHeroCard, ChartTimeframe } from './CandlestickHeroCard';
import { MarketNewsPanel } from './MarketNewsPanel';
import { OrderBookPanel } from './OrderBookPanel';
import { PriceAlertsPanel } from './PriceAlertsPanel';
import { PWAInstallButton } from './PWAInstallButton';
import { TokenBadge } from './TokenBadges';

// Homepage hero 3D AGW coin — lazy so three never blocks first paint.
const AgwCoin3D = lazy(() =>
  import('../three/AgwCoin3D').then((m) => ({ default: m.AgwCoin3D }))
);

export interface ProtocolVerificationSummary {
  loading: boolean;
  lastCheckedAt: string | null;
  curvesVerified: boolean | null;
  curvesSummary: string | null;
  settlementLiveCount: number | null;
  settlementTotalCount: number | null;
  btcOnChainConfirmed: number | null;
  ethOnChainBalance: number | null;
  ethOnChainIsContract: boolean | null;
  evmVaultInvariantOk: boolean;
  subPorInvariantOk: boolean;
  ilpRouterOk: boolean;
  repairedItems: string[];
  summary: string | null;
}

interface CryptoWebsitePortalProps {
  markets: MarketAsset[];
  marketSource: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
  loadingMarkets: boolean;
  streamEnabled: boolean;
  streamStatus: StreamStatus;
  isOnline: boolean;
  lastTickAt: string | null;
  onToggleStream: () => void;
  onRefreshMarkets: () => void;
  onRetryFeed: () => void;
  cryptoState: CryptoAppState;
  evmState: EvmState;
  subState: SubstrateState;
  executedOrders?: PersistedTradeOrder[];
  conditionalOrders: ConditionalPaperOrder[];
  priceAlerts: PriceAlert[];
  alertSymbols: Array<{ symbol: string; kind: 'crypto' | 'stock'; currentPrice: number }>;
  paperLedger: PaperTradeLedgerRow[];
  ticketExternalSync?: { symbol: CryptoSymbol; value: string; manuallyEdited: boolean; nonce: number } | null;
  onReportTicketState?: (info: {
    symbol: CryptoSymbol;
    limitPrice: number;
    livePrice: number;
    manuallyEdited: boolean;
  }) => void;
  onPlaceAdvancedOrder: (order: {
    symbol: CryptoSymbol;
    side: TradeSide;
    orderType: AdvancedOrderType;
    timeInForce: TimeInForce;
    quantity: number;
    limitPrice: number;
    stopTriggerPrice?: number;
    trailPct?: number;
    takeProfitPrice?: number;
    stopLossPrice?: number;
  }) => { ok: boolean; message: string };
  onCancelConditionalOrder: (id: string) => void;
  onAddPriceAlert: (alert: Omit<PriceAlert, 'id' | 'active' | 'createdAt'>) => void;
  onDeletePriceAlert: (id: string) => void;
  walletAddresses?: WalletAddresses | null;
  onOpenWallet?: () => void;
  onOpenAppSection: (
    section: 'vault' | 'claims' | 'admin' | 'audit' | 'events' | 'source',
    presetAsset?: CryptoSymbol
  ) => void;
  onSwitchProtocolLayer: (layer: 'substrate' | 'ilp' | 'evm') => void;
  agwBasketLive?: boolean;
  protocolVerification?: ProtocolVerificationSummary;
  onVerifyProtocolStack?: () => void;
}

function formatUsd(val: number): string {
  if (val >= 1e12) return `$${(val / 1e12).toFixed(2)}T`;
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  return `$${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const CryptoWebsitePortal: React.FC<CryptoWebsitePortalProps> = ({
  markets,
  marketSource,
  loadingMarkets,
  streamEnabled,
  streamStatus,
  isOnline,
  lastTickAt,
  onToggleStream,
  onRefreshMarkets,
  onRetryFeed,
  cryptoState,
  evmState,
  subState,
  executedOrders = [],
  conditionalOrders,
  priceAlerts,
  alertSymbols,
  paperLedger,
  ticketExternalSync,
  onReportTicketState,
  onPlaceAdvancedOrder,
  onCancelConditionalOrder,
  onAddPriceAlert,
  onDeletePriceAlert,
  walletAddresses = null,
  onOpenWallet,
  onOpenAppSection,
  onSwitchProtocolLayer,
  agwBasketLive = false,
  protocolVerification,
  onVerifyProtocolStack,
}) => {
  const [selectedSymbol, setSelectedSymbol] = useState<CryptoSymbol>('BTC');
  const [timeframe, setTimeframe] = useState<ChartTimeframe>('1h');
  const [riskProfile, setRiskProfile] = useState<RiskProfile>('moderate');
  const [barsByKey, setBarsByKey] = useState<
    Record<
      string,
      {
        bars: PriceBar[];
        source: 'coinbase-candles' | 'reference-candles';
        fetchedAt: string;
      }
    >
  >({});
  const [loadingBars, setLoadingBars] = useState(false);
  const [lastGoodCandlesAt, setLastGoodCandlesAt] = useState<string | null>(null);
  const [lastTradeResult, setLastTradeResult] = useState<{
    id: string;
    symbol: CryptoSymbol;
    side: TradeSide;
    orderType: AdvancedOrderType;
    quantity: number;
    fillPrice: number;
    totalUsd: number;
    feeUsd: number;
    paperPnlUsd: number;
    isImmediate: boolean;
    timestamp: string;
    message: string;
  } | null>(null);

  const [orderSide, setOrderSide] = useState<TradeSide>('BUY');
  const [orderType, setOrderType] = useState<AdvancedOrderType>('LIMIT');
  const [timeInForce, setTimeInForce] = useState<TimeInForce>('GTC');
  const [orderQty, setOrderQty] = useState<string>('0.025');

  const btcInitial = markets.find((m) => m.symbol === 'BTC')?.priceUsd || 94250;
  const [orderLimitPrice, setOrderLimitPrice] = useState<string>(btcInitial.toFixed(2));
  const [limitPriceManuallyEdited, setLimitPriceManuallyEdited] = useState<boolean>(false);
  const [stopTriggerPrice, setStopTriggerPrice] = useState<string>('');
  const [trailPct, setTrailPct] = useState<string>('2.5');
  const [takeProfitPrice, setTakeProfitPrice] = useState<string>('');
  const [stopLossPriceInput, setStopLossPriceInput] = useState<string>('');
  const [orderNotice, setOrderNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const ticketPanelRef = useRef<HTMLDivElement | null>(null);

  // Tick flash tracker for live price movement animations
  const prevPricesRef = useRef<Record<string, number>>({});
  const [tickFlash, setTickFlash] = useState<Record<string, 'up' | 'down' | null>>({});

  useEffect(() => {
    const nextFlash: Record<string, 'up' | 'down' | null> = {};
    let changed = false;
    for (const m of markets) {
      const prev = prevPricesRef.current[m.symbol];
      if (typeof prev === 'number' && prev !== m.priceUsd) {
        nextFlash[m.symbol] = m.priceUsd > prev ? 'up' : 'down';
        changed = true;
      }
      prevPricesRef.current[m.symbol] = m.priceUsd;
    }
    if (changed) {
      setTickFlash(nextFlash);
      const timer = setTimeout(() => setTickFlash({}), 950);
      return () => clearTimeout(timer);
    }
  }, [markets]);

  const priceMap = markets.reduce<Record<string, number>>((acc, m) => {
    acc[m.symbol] = m.priceUsd;
    return acc;
  }, {});

  const selectedAsset = markets.find((m) => m.symbol === selectedSymbol) || markets[0];
  const currentPrice = selectedAsset?.priceUsd || priceMap[selectedSymbol] || 0;
  const heldUnits = cryptoState.balances[selectedSymbol] || 0;
  const priceDecimals = selectedSymbol === 'USDC' ? 4 : 2;

  const barKey = `${selectedSymbol}:${timeframe}`;
  const cachedCandleEntry = barsByKey[barKey];

  const loadCandles = async (sym: CryptoSymbol, tf: ChartTimeframe) => {
    const targetKey = `${sym}:${tf}`;
    setLoadingBars(true);
    try {
      const data = await fetchJson<{
        source?: 'coinbase-candles' | 'reference-candles';
        bars?: PriceBar[];
      }>(`/api/crypto/bars/${encodeURIComponent(sym)}?tf=${encodeURIComponent(tf)}`);
      if (Array.isArray(data.bars) && data.bars.length > 0) {
        const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
        const nextSource =
          data.source === 'coinbase-candles' ? 'coinbase-candles' : 'reference-candles';
        setBarsByKey((prev) => ({
          ...prev,
          [targetKey]: {
            bars: data.bars!,
            source: nextSource,
            fetchedAt: ts,
          },
        }));
        setLastGoodCandlesAt(ts);
      }
    } catch {
      // Preserve last cached candles on outage — never clear chart state
    } finally {
      setLoadingBars(false);
    }
  };

  const prevOnlineRef = useRef(isOnline);
  useEffect(() => {
    const cameOnline = isOnline && !prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (!cameOnline || !cachedCandleEntry || cachedCandleEntry.source === 'reference-candles') {
      void loadCandles(selectedSymbol, timeframe);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSymbol, timeframe, isOnline]);

  // Reset manual-edit lock when switching coin
  useEffect(() => {
    setLimitPriceManuallyEdited(false);
    setOrderNotice(null);
    if (currentPrice > 0) {
      setOrderLimitPrice(currentPrice.toFixed(priceDecimals));
      setStopTriggerPrice((currentPrice * (orderSide === 'BUY' ? 1.01 : 0.99)).toFixed(priceDecimals));
      setTakeProfitPrice((currentPrice * 1.04).toFixed(priceDecimals));
      setStopLossPriceInput((currentPrice * 0.97).toFixed(priceDecimals));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSymbol]);

  // Critical fix: Keep order ticket price synced with live CoinGecko/WebSocket spot price unless user manually edited it
  useEffect(() => {
    if (!limitPriceManuallyEdited && currentPrice > 0) {
      const nextLimit = currentPrice.toFixed(priceDecimals);
      setOrderLimitPrice((prev) => (prev === nextLimit ? prev : nextLimit));
      setStopTriggerPrice((prev) =>
        prev ? prev : (currentPrice * (orderSide === 'BUY' ? 1.01 : 0.99)).toFixed(priceDecimals)
      );
      setTakeProfitPrice((prev) => (prev ? prev : (currentPrice * 1.04).toFixed(priceDecimals)));
      setStopLossPriceInput((prev) => (prev ? prev : (currentPrice * 0.97).toFixed(priceDecimals)));
    }
  }, [currentPrice, limitPriceManuallyEdited, priceDecimals, orderSide]);

  // Honor App Doctor external sync or Undo restoration
  useEffect(() => {
    if (!ticketExternalSync) return;
    if (ticketExternalSync.symbol === selectedSymbol) {
      setOrderLimitPrice(ticketExternalSync.value);
      setLimitPriceManuallyEdited(ticketExternalSync.manuallyEdited);
    }
  }, [ticketExternalSync, selectedSymbol]);

  // Report ticket price alignment continuously to App Doctor
  const onReportTicketStateRef = useRef(onReportTicketState);
  onReportTicketStateRef.current = onReportTicketState;
  const lastReportedTicketKeyRef = useRef<string>('');

  useEffect(() => {
    const limitNum = Number(orderLimitPrice) || 0;
    const reportKey = `${selectedSymbol}|${limitNum}|${currentPrice}|${limitPriceManuallyEdited ? 1 : 0}`;
    if (lastReportedTicketKeyRef.current === reportKey) return;
    lastReportedTicketKeyRef.current = reportKey;
    onReportTicketStateRef.current?.({
      symbol: selectedSymbol,
      limitPrice: limitNum,
      livePrice: currentPrice,
      manuallyEdited: limitPriceManuallyEdited,
    });
  }, [selectedSymbol, orderLimitPrice, currentPrice, limitPriceManuallyEdited]);

  const bars = cachedCandleEntry?.bars ?? [];
  const barsSource = cachedCandleEntry?.source ?? 'reference-candles';
  const fallbackAnchorSecRef = useRef<number>(Math.floor(Date.now() / 1000));

  const effectiveBars = useMemo<PriceBar[]>(() => {
    if (bars.length > 0) return bars;
    if (currentPrice <= 0) return [];
    const nowSec = fallbackAnchorSecRef.current;
    return [
      { timestamp: nowSec - 7200, open: currentPrice * 0.982, close: currentPrice * 0.985, high: currentPrice * 0.992, low: currentPrice * 0.978, volume: 1200 },
      { timestamp: nowSec - 3600, open: currentPrice * 0.985, close: currentPrice * 0.992, high: currentPrice * 0.998, low: currentPrice * 0.986, volume: 1350 },
      { timestamp: nowSec, open: currentPrice * 0.992, close: currentPrice, high: currentPrice * 1.006, low: currentPrice * 0.994, volume: 1480 },
    ];
  }, [bars, currentPrice]);

  const closes = useMemo(() => effectiveBars.map((b) => b.close), [effectiveBars]);
  const sma20 = useMemo(() => computeSMA(closes, 20), [closes]);
  const sma50 = useMemo(() => computeSMA(closes, 50), [closes]);
  const rsi14 = useMemo(() => computeRSI(closes, 14), [closes]);

  const recommendation = useMemo(
    () =>
      generateTradeInsights({
        symbol: selectedSymbol,
        currentPrice,
        bars: effectiveBars,
        cashBalance: cryptoState.fiatUsdBalance,
        currentPositionShares: heldUnits,
        riskProfile,
      }),
    [selectedSymbol, currentPrice, effectiveBars, cryptoState.fiatUsdBalance, heldUnits, riskProfile]
  );

  const orderExplanation = useMemo(
    () => explainOrderType(orderType, timeInForce, selectedSymbol),
    [orderType, timeInForce, selectedSymbol]
  );

  const handleLoadSuggestion = () => {
    setOrderSide(recommendation.side);
    setOrderQty(String(recommendation.suggestedQuantity));
    setOrderLimitPrice(recommendation.suggestedLimitPrice.toFixed(priceDecimals));
    setLimitPriceManuallyEdited(false);
    setTakeProfitPrice(recommendation.takeProfitPrice.toFixed(priceDecimals));
    setStopLossPriceInput(recommendation.stopLossPrice.toFixed(priceDecimals));
    setStopTriggerPrice((recommendation.suggestedLimitPrice * (recommendation.side === 'BUY' ? 1.005 : 0.995)).toFixed(priceDecimals));
    setOrderNotice(null);
  };

  const handleSyncToLive = () => {
    if (currentPrice <= 0) return;
    setOrderLimitPrice(currentPrice.toFixed(priceDecimals));
    setLimitPriceManuallyEdited(false);
    setOrderNotice(null);
  };

  const handleSubmitTicket = () => {
    const qty = Number(orderQty);
    const effectivePx = orderType === 'MARKET' ? currentPrice : Number(orderLimitPrice);
    if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(effectivePx) || effectivePx <= 0) {
      setOrderNotice({ ok: false, text: 'Enter a valid token quantity and price.' });
      return;
    }
    const estTotal = qty * effectivePx; const estFee = estTotal * 0.001;
    if (orderSide === 'BUY' && estTotal + estFee > cryptoState.fiatUsdBalance) { setOrderNotice({ ok: false, text: `Not enough paper cash: need $${(estTotal + estFee).toLocaleString('en-US', { maximumFractionDigits: 2 })} incl. est. fee, have $${cryptoState.fiatUsdBalance.toLocaleString('en-US', { maximumFractionDigits: 2 })}.` }); return; }
    if (orderSide === 'SELL' && qty > heldUnits) { setOrderNotice({ ok: false, text: `Not enough paper ${selectedSymbol}: trying to sell ${qty}, held ${heldUnits}. Spot only — no shorting.` }); return; }
    const res = onPlaceAdvancedOrder({
      symbol: selectedSymbol,
      side: orderSide,
      orderType,
      timeInForce,
      quantity: qty,
      limitPrice: effectivePx,
      stopTriggerPrice: orderType === 'STOP_LIMIT' ? Number(stopTriggerPrice) : undefined,
      trailPct: orderType === 'TRAILING_STOP' ? Number(trailPct) : undefined,
      takeProfitPrice: orderType === 'OCO' ? Number(takeProfitPrice) : undefined,
      stopLossPrice: orderType === 'OCO' ? Number(stopLossPriceInput) : recommendation.stopLossPrice,
    });
    setOrderNotice({
      ok: res.ok,
      text: res.ok ? `Paper trade: ${res.message}` : res.message,
    });
    if (res.ok) {
      const immediateMarketableLimit =
        orderType === 'LIMIT' &&
        ((orderSide === 'BUY' && currentPrice <= effectivePx) ||
          (orderSide === 'SELL' && currentPrice >= effectivePx));
      const isImmediate = orderType === 'MARKET' || immediateMarketableLimit;
      const fillPx = orderType === 'MARKET' ? currentPrice : effectivePx;
      const totalUsd = qty * fillPx;
      const feeUsd = Number((totalUsd * 0.001).toFixed(2));
      const markToSpotDelta =
        orderSide === 'BUY'
          ? (currentPrice - fillPx) * qty - feeUsd
          : (fillPx - currentPrice) * qty - feeUsd;
      setLastTradeResult({
        id: `res-${Date.now()}`,
        symbol: selectedSymbol,
        side: orderSide,
        orderType,
        quantity: qty,
        fillPrice: fillPx,
        totalUsd,
        feeUsd,
        paperPnlUsd: Number(markToSpotDelta.toFixed(2)),
        isImmediate,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        message: res.message,
      });
    }
  };

  const ticketPx = orderType === 'MARKET' ? currentPrice : Number(orderLimitPrice) || 0;
  const estimatedTotal = (Number(orderQty) || 0) * ticketPx;
  const divergencePct =
    currentPrice > 0 && ticketPx > 0 ? Math.abs(ticketPx - currentPrice) / currentPrice : 0;

  const portfolioUsd = (Object.keys(cryptoState.balances) as CryptoSymbol[]).reduce(
    (sum, sym) => sum + (cryptoState.balances[sym] || 0) * (priceMap[sym] || 0),
    0
  );

  // Hercules CRM-style Portfolio Value Over Time (Demo) series for top KPI strip
  const portfolioSeries = useMemo(() => {
    const totalDemo = portfolioUsd + cryptoState.fiatUsdBalance;
    const relevantTrades = paperLedger.slice(0, 12).reverse();
    if (relevantTrades.length === 0) {
      return [
        totalDemo * 0.962,
        totalDemo * 0.971,
        totalDemo * 0.968,
        totalDemo * 0.984,
        totalDemo * 0.979,
        totalDemo * 0.993,
        totalDemo,
      ];
    }
    let running = totalDemo;
    const pts: number[] = [running];
    for (let i = paperLedger.slice(0, 12).length - 1; i >= 0; i--) {
      const row = paperLedger[i];
      const step = row.side === 'SELL' ? -Math.min(row.totalUsd * 0.04, totalDemo * 0.03) : Math.min(row.totalUsd * 0.04, totalDemo * 0.03);
      running = Math.max(0, running + step);
      pts.unshift(running);
    }
    pts[pts.length - 1] = totalDemo;
    return pts;
  }, [portfolioUsd, cryptoState.fiatUsdBalance, paperLedger]);

  const portfolioSparkPath = useMemo(() => {
    if (portfolioSeries.length < 2) return { line: '', area: '' };
    const min = Math.min(...portfolioSeries);
    const max = Math.max(...portfolioSeries);
    const range = Math.max(max - min, 1);
    const w = 180;
    const h = 42;
    const coords = portfolioSeries.map((val, idx) => {
      const x = (idx / (portfolioSeries.length - 1)) * w;
      const y = h - 4 - ((val - min) / range) * (h - 10);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const line = `M${coords.join(' L')}`;
    const area = `${line} L${w},${h} L0,${h} Z`;
    return { line, area };
  }, [portfolioSeries]);

  const subBtcReserves = Number(
    formatAssetAmount(subState.verifiedLockedReserves[1] || '0', 8, 4).replace(/,/g, '')
  );
  const evmEthReserves = Number(
    formatUnits(evmState.contractNativeBalance || '0', 18, 4).replace(/,/g, '')
  );

  const openConditionalOrders = conditionalOrders.filter((o) => o.status === 'OPEN');

  return (
    <div className="space-y-8">
      {/* Futuristic Deep-Space Layered Glass Hero */}
      <section className="glass-panel rounded-xl p-6 sm:p-10 relative overflow-hidden">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-center">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <AlphaGenesisLogo variant="full" size={64} className="shrink-0" />
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Multi-Chain Cryptocurrency Platform</span>
                <span aria-hidden="true">·</span>
                <span>Web PWA · Mobile · Desktop · Extensions · CLI</span>
              </div>
            </div>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
              One cryptocurrency engine built to execute on every platform.
            </h2>
            <p className="max-w-2xl text-sm sm:text-base leading-relaxed text-slate-600 dark:text-slate-300">
              Derive BIP39/BIP44 keys across Bitcoin, Ethereum, Polkadot Substrate, Solana, and
              Cosmos; swap on constant-product AMM pools; stake, lend, govern, and settle atomic
              HTLC transfers across Web, iOS, Android, Desktop, and Node.js runtimes.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              {onOpenWallet && (
                <button
                  type="button"
                  onClick={onOpenWallet}
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0 min-h-[42px]"
                >
                  <Wallet className="h-4 w-4" />
                  {walletAddresses
                    ? `Wallet Connected · ${walletAddresses.ethereum.address.slice(0, 6)}...${walletAddresses.ethereum.address.slice(-4)}`
                    : 'Connect Wallet'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenAppSection('vault')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white/80 px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 min-h-[42px]"
              >
                <Wallet className="h-4 w-4" />
                Open Portfolio &amp; Receive
              </button>
              <button
                type="button"
                onClick={() => onOpenAppSection('claims')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white/80 px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 min-h-[42px]"
              >
                Launch AMM DEX
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onOpenAppSection('source')}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white/80 px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 min-h-[42px]"
              >
                Governance Feedback
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <PWAInstallButton variant="card" />
            </div>
          </div>

          <div className="lg:col-span-5 grid grid-cols-1 gap-3 border-t lg:border-t-0 lg:border-l border-slate-200/70 pt-6 lg:pt-0 lg:pl-8 dark:border-slate-800/80 text-xs">
            {/* Three.js AGW coin featured in the hero (Section 18) */}
            <Suspense
              fallback={
                <div className="rounded-xl border border-slate-200/70 bg-slate-950/90 p-6 text-center text-xs text-slate-400 dark:border-slate-800">
                  Loading 3D AGW coin…
                </div>
              }
            >
              <AgwCoin3D
                honestyLabel="Demo / App-assigned"
                statusDetail="Spinning Three.js AGW coin — visual only. AGW keeps demo/app-assigned labeling until real reserves are verified."
                navDisplay="Demo"
              />
            </Suspense>
            <div className="flex items-center justify-between border-b border-slate-200/60 pb-3 dark:border-slate-800/70 gap-2">
              <span className="text-slate-500 dark:text-slate-400">Signing Curves</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 text-right">
                sr25519 · ed25519 · secp256k1{' '}
                {protocolVerification?.curvesVerified === true && (
                  <span className="text-emerald-600 dark:text-emerald-400">· 3/3 Verified</span>
                )}
                {protocolVerification?.curvesVerified === false && (
                  <span className="text-rose-600 dark:text-rose-400">· Check Failed</span>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-200/60 pb-3 dark:border-slate-800/70 gap-2">
              <span className="text-slate-500 dark:text-slate-400">Settlement Layers</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 text-right">
                Substrate · EVM · ILP · BTC · SOL · IBC{' '}
                {typeof protocolVerification?.settlementLiveCount === 'number' &&
                  typeof protocolVerification?.settlementTotalCount === 'number' && (
                    <span
                      className={
                        protocolVerification.settlementLiveCount === protocolVerification.settlementTotalCount &&
                        protocolVerification.ilpRouterOk
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      · {protocolVerification.settlementLiveCount}/{protocolVerification.settlementTotalCount} Live
                    </span>
                  )}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-200/60 pb-3 dark:border-slate-800/70 gap-2">
              <span className="text-slate-500 dark:text-slate-400">On-Chain PoR BTC</span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums text-right">
                {subBtcReserves.toFixed(4)} BTC Attested{' '}
                {protocolVerification?.btcOnChainConfirmed !== null &&
                protocolVerification?.btcOnChainConfirmed !== undefined ? (
                  protocolVerification.btcOnChainConfirmed > 0 ? (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      · {protocolVerification.btcOnChainConfirmed.toFixed(4)} BTC On-Chain Verified
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400">
                      · 0 BTC On-Chain · Sandbox
                    </span>
                  )
                ) : (
                  <span className="text-amber-700 dark:text-amber-400">· Unverified</span>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-slate-200/60 pb-3 dark:border-slate-800/70 gap-2">
              <span className="text-slate-500 dark:text-slate-400">EVM Vault ETH Backing</span>
              <span className="font-mono font-semibold text-sky-700 dark:text-sky-400 tabular-nums text-right">
                {evmEthReserves.toFixed(4)} ETH Locked{' '}
                {protocolVerification?.ethOnChainBalance !== null &&
                protocolVerification?.ethOnChainBalance !== undefined ? (
                  protocolVerification.ethOnChainBalance > 0 ? (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      · {protocolVerification.ethOnChainBalance.toFixed(4)} ETH On-Chain Verified
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400">
                      · 0 ETH On-Chain · {protocolVerification.evmVaultInvariantOk ? '1:1 Sandbox' : 'Repair Needed'}
                    </span>
                  )
                ) : (
                  <span className="text-amber-700 dark:text-amber-400">
                    · {protocolVerification && !protocolVerification.evmVaultInvariantOk ? 'Invariant Drift' : 'Unverified'}
                  </span>
                )}
              </span>
            </div>
            {onVerifyProtocolStack && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {protocolVerification?.lastCheckedAt
                    ? `Verified ${new Date(protocolVerification.lastCheckedAt).toLocaleTimeString('en-US', { hour12: false })}${
                        protocolVerification.repairedItems.length > 0
                          ? ` · ${protocolVerification.repairedItems.length} fixed`
                          : ''
                      }`
                    : 'Run live RPC, 3-curve, PoR BTC & ETH vault verification'}
                </span>
                <button
                  type="button"
                  onClick={onVerifyProtocolStack}
                  disabled={Boolean(protocolVerification?.loading)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  {protocolVerification?.loading ? (
                    <RefreshCw className="h-3 w-3 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                  )}
                  {protocolVerification?.loading ? 'Verifying...' : 'Verify & Fix Stack'}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Demo Banner (visible until a real multi-chain wallet is connected) or Connected Identity */}
      {!walletAddresses ? (
        <div className="rounded-xl border border-amber-400/50 bg-amber-50/90 px-4 py-3 text-xs font-medium text-amber-950 dark:border-amber-500/35 dark:bg-amber-950/35 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Demo balances — live prices, simulated holdings.</strong> All portfolio amounts and paper trades remain simulated until a real wallet or exchange is connected.
          </span>
          {onOpenWallet && (
            <button
              type="button"
              onClick={onOpenWallet}
              className="rounded-md bg-amber-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-800 dark:bg-amber-500 dark:text-slate-950 dark:hover:bg-amber-400 whitespace-nowrap"
            >
              Connect Wallet
            </button>
          )}
        </div>
      ) : (
        <div className="glass-panel rounded-xl border-emerald-500/35 px-4 py-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-400">
              <span className="live-glow-dot" aria-hidden="true" />
              <span>Multi-Chain HD Wallet Connected (Device-Encrypted Identity)</span>
            </div>
            {onOpenWallet && (
              <button
                type="button"
                onClick={onOpenWallet}
                className="text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
              >
                Manage 6 Chain Addresses →
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">
            <div className="truncate">BTC: {walletAddresses.bitcoin.address}</div>
            <div className="truncate">ETH: {walletAddresses.ethereum.address}</div>
            <div className="truncate">SOL: {walletAddresses.solana.address}</div>
            <div className="truncate">DOT: {walletAddresses.polkadot.address}</div>
            <div className="truncate">ATOM: {walletAddresses.cosmos.address}</div>
            <div className="truncate">ALPHA: {walletAddresses.alpha.address}</div>
          </div>
        </div>
      )}

      {/* 4-Column Live KPI Strip (Hercules CRM Summary Style with Portfolio Value Over Time Line Chart) */}
      <section className="glass-panel rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/70 dark:divide-slate-800/80 shadow-xl">
        <div className="p-5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Portfolio Value Over Time (Demo)
            </div>
            <span className="text-[10px] font-mono font-semibold text-teal-600 dark:text-teal-300">
              Demo
            </span>
          </div>
          <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums">
            {formatUsd(portfolioUsd)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            + ${cryptoState.fiatUsdBalance.toLocaleString('en-US', { maximumFractionDigits: 0 })} Demo Cash
          </div>
          {portfolioSparkPath.line && (
            <svg
              viewBox="0 0 180 42"
              className="h-10 w-full overflow-visible"
              role="img"
              aria-label="Demo portfolio value over time line chart"
            >
              <defs>
                <linearGradient id="herculesPortFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.0" />
                </linearGradient>
              </defs>
              <path d={portfolioSparkPath.area} fill="url(#herculesPortFill)" />
              <path
                d={portfolioSparkPath.line}
                fill="none"
                stroke="#14b8a6"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          )}
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active Staked Assets (Demo)
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums">
            {cryptoState.staking.length} Chains
          </div>
          <div className="mt-1 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
            3.85% – 14.20% APR (Simulated)
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            AMM Pools Depth (Demo)
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums">
            {cryptoState.pools.length} Paper Pairs
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            x · y = k Constant Product
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Market Data Source
          </div>
          <div className="mt-2 flex items-center gap-2 font-mono text-2xl font-bold text-slate-900 dark:text-slate-50">
            {isOnline && (marketSource !== 'offline-reference' || streamStatus === 'open') && (
              <span className="live-glow-dot" aria-hidden="true" />
            )}
            <span>
              {!isOnline
                ? 'Reconnecting'
                : marketSource !== 'offline-reference' || streamStatus === 'open'
                  ? 'Live'
                  : 'Offline'}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {!isOnline
              ? 'Network offline — waiting to reconnect'
              : marketSource !== 'offline-reference'
                ? marketSource === 'coinbase-live' ? 'Coinbase Live Feed' : 'CoinGecko Live Feed'
                : 'Offline Reference Cache'}
            {lastTickAt ? ` · ${lastTickAt}` : ''}
          </div>
        </div>
      </section>

      {/* Live Multi-Chain Spot Markets Table */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/70 px-6 py-4 dark:border-slate-800/80">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Multi-Chain Cryptocurrency Markets
            </h3>
            <p className="mt-0.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {streamEnabled && streamStatus === 'open' && <span className="live-glow-dot" aria-hidden="true" />}
              <span>
                WebSocket{' '}
                <span
                  className={
                    streamStatus === 'open'
                      ? 'font-medium text-emerald-700 dark:text-emerald-400'
                      : streamStatus === 'connecting'
                        ? 'font-medium text-amber-700 dark:text-amber-400'
                        : 'font-medium text-slate-600 dark:text-slate-300'
                  }
                >
                  {streamEnabled
                    ? streamStatus === 'open'
                      ? 'Live Stream'
                      : streamStatus === 'connecting'
                        ? 'Connecting'
                        : 'Reconnecting'
                    : 'Stream Paused'}
                </span>
                {lastTickAt ? ` · Last Tick ${lastTickAt}` : ''}
                {' · 7 pairs'}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onToggleStream}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 min-h-[38px]"
            >
              {streamEnabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {streamEnabled ? 'Pause Stream' : 'Connect Stream'}
            </button>
            <button
              type="button"
              onClick={onRefreshMarkets}
              disabled={loadingMarkets}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 min-h-[38px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingMarkets ? 'animate-spin' : ''}`} />
              {loadingMarkets ? 'Refreshing...' : 'Refresh Prices'}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="border-b border-slate-200/70 bg-slate-50/70 text-slate-500 dark:border-slate-800/80 dark:bg-slate-950/60 dark:text-slate-400">
              <tr>
                <th className="px-6 py-3 font-medium">Asset</th>
                <th className="px-4 py-3 font-medium">Runtime Layer</th>
                <th className="px-4 py-3 font-medium text-right">Spot Price (USD)</th>
                <th className="px-4 py-3 font-medium text-right">24h Change</th>
                <th className="px-4 py-3 font-medium text-right">24h Volume</th>
                <th className="px-4 py-3 font-medium text-right">Wallet Balance</th>
                <th className="px-6 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
              {loadingMarkets && markets.length === 0
                ? [0, 1, 2, 3].map((idx) => (
                    <tr key={`skel-${idx}`}>
                      <td colSpan={7} className="px-6 py-3">
                        <div className="h-8 rounded-md skeleton-shimmer" />
                      </td>
                    </tr>
                  ))
                : markets.map((asset) => {
                    const bal = cryptoState.balances[asset.symbol] || 0;
                    const positive = asset.change24h >= 0;
                    const flashClass =
                      tickFlash[asset.symbol] === 'up'
                        ? 'tick-up'
                        : tickFlash[asset.symbol] === 'down'
                          ? 'tick-down'
                          : '';
                    const isLiveAsset =
                      (asset.symbol !== 'AGW' &&
                        (marketSource !== 'offline-reference' || streamStatus === 'open')) ||
                      (asset.symbol === 'AGW' && agwBasketLive);
                    return (
                      <tr
                        key={asset.symbol}
                        onClick={() => setSelectedSymbol(asset.symbol)}
                        className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors"
                      >
                        <td className="px-6 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <TokenBadge ticker={asset.symbol} size={24} />
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {asset.symbol}{' '}
                                <span className="font-normal text-slate-500 dark:text-slate-400">
                                  · {asset.name}
                                </span>
                              </div>
                              {asset.symbol === 'AGW' && (
                                <div
                                  className={`text-[11px] ${
                                    agwBasketLive
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {agwBasketLive
                                    ? 'Live basket share NAV (navPerShare) from verified mainnet reserves.'
                                    : 'AGW price is assigned by the app and pegged to ETH — AGW has no real market.'}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-slate-600 dark:text-slate-400">
                          {asset.chain}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                          <div className={`inline-block px-1.5 py-0.5 ${flashClass}`}>
                            ${asset.priceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                          <div className="flex items-center justify-end gap-1.5 text-[10px] font-normal text-slate-500 dark:text-slate-400">
                            {isLiveAsset && <span className="live-glow-dot" aria-hidden="true" />}
                            <span>
                              {asset.symbol === 'AGW'
                                ? agwBasketLive
                                  ? 'Basket NAV'
                                  : 'App-assigned'
                                : isLiveAsset
                                  ? 'Live'
                                  : 'Offline'}
                            </span>
                          </div>
                        </td>
                        <td
                          className={`px-4 py-3.5 text-right font-mono font-medium tabular-nums ${
                            positive
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {positive ? '+' : ''}
                          {asset.change24h.toFixed(2)}%
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                          {formatUsd(asset.volume24hUsd)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                          <div>
                            {bal.toLocaleString('en-US', { maximumFractionDigits: 4 })} {asset.symbol}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">Demo</div>
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenAppSection('claims', asset.symbol);
                            }}
                            className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-400 whitespace-nowrap"
                          >
                            Trade / Swap
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bitunix-Style Trading Workspace: Pair Header + AI Insight Strip + Floating Glass Candlestick Hero + Spot Paper Ticket */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8">
          <CandlestickHeroCard
            markets={markets}
            selectedSymbol={selectedSymbol}
            onSelectSymbol={setSelectedSymbol}
            selectedAsset={selectedAsset}
            currentPrice={currentPrice}
            priceDecimals={priceDecimals}
            marketSource={marketSource}
            streamEnabled={streamEnabled}
            streamStatus={streamStatus}
            isOnline={isOnline}
            lastTickAt={lastTickAt}
            lastGoodCandlesAt={lastGoodCandlesAt}
            tickFlash={tickFlash[selectedSymbol] ?? null}
            heldUnits={heldUnits}
            cashBalance={cryptoState.fiatUsdBalance}
            bars={effectiveBars}
            barsSource={barsSource}
            loadingBars={loadingBars}
            timeframe={timeframe}
            onChangeTimeframe={setTimeframe}
            onRetryFeed={() => {
              void loadCandles(selectedSymbol, timeframe);
              onRetryFeed();
            }}
            riskProfile={riskProfile}
            onChangeRiskProfile={setRiskProfile}
            sma20={sma20}
            sma50={sma50}
            rsi14={rsi14}
            recommendation={recommendation}
            orderSide={orderSide}
            onQuickActionSide={(side) => {
              // Prime the spot paper ticket: side, market type, current price,
              // sensible qty if blank/invalid, visible confirmation, scroll+focus.
              setOrderSide(side);
              setOrderType('MARKET');
              setTimeInForce('GTC');
              if (currentPrice > 0) {
                setOrderLimitPrice(currentPrice.toFixed(priceDecimals));
                setLimitPriceManuallyEdited(false);
              }
              if (!(Number(orderQty) > 0)) setOrderQty(selectedSymbol === 'BTC' ? '0.025' : selectedSymbol === 'ETH' || selectedSymbol === 'AGW' ? '0.5' : '10');
              setOrderNotice({ ok: true, text: `Spot paper ticket primed: ${side} ${selectedSymbol} at $${currentPrice.toLocaleString('en-US', { maximumFractionDigits: priceDecimals })} (${marketSource !== 'offline-reference' && isOnline ? 'LIVE' : 'DELAYED / reference'}). Review quantity, then place paper order.` });
              requestAnimationFrame(() => {
                ticketPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                ticketPanelRef.current?.querySelector<HTMLInputElement>('input[type="number"]')?.focus({ preventScroll: true });
              });
            }}
            onLoadSuggestion={handleLoadSuggestion}
            onOpenDex={() => onOpenAppSection('claims', selectedSymbol)}
            agwBasketLive={agwBasketLive}
          />
        </div>

        {/* Interactive Advanced Spot Order Ticket (No Margin / Futures / Options) */}
        <div
          ref={ticketPanelRef}
          className="lg:col-span-4 glass-panel rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-3 dark:border-slate-800/80">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Paper Order Ticket (Spot Only)
            </h4>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {selectedSymbol}/USD · Paper trade
            </span>
          </div>

          {/* Buy (Spot) & Sell (Spot) */}
          <div className="grid grid-cols-2 gap-2">
            {(['BUY', 'SELL'] as TradeSide[]).map((sideOption) => (
              <button
                key={sideOption}
                type="button"
                onClick={() => {
                  setOrderSide(sideOption);
                  setOrderNotice(null);
                }}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors min-h-[40px] ${
                  orderSide === sideOption
                    ? sideOption === 'BUY'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-rose-600 text-white'
                    : 'border border-slate-300 bg-white/80 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
                }`}
              >
                {sideOption === 'BUY' ? 'Buy (Spot)' : 'Sell (Spot)'}
              </button>
            ))}
          </div>

            {/* Order Type + Time in Force */}
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Order Type
                </label>
                <select
                  value={orderType}
                  onChange={(e) => {
                    setOrderType(e.target.value as AdvancedOrderType);
                    setOrderNotice(null);
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
                >
                  <option value="MARKET">Market</option>
                  <option value="LIMIT">Limit</option>
                  <option value="STOP_LIMIT">Stop-Limit</option>
                  <option value="TRAILING_STOP">Trailing Stop</option>
                  <option value="OCO">OCO (TP + SL)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Time in Force
                </label>
                <select
                  value={timeInForce}
                  onChange={(e) => setTimeInForce(e.target.value as TimeInForce)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
                >
                  <option value="GTC">GTC (Good-Til-Canceled)</option>
                  <option value="IOC">IOC (Immediate-or-Cancel)</option>
                  <option value="FOK">FOK (Fill-or-Kill)</option>
                </select>
              </div>
            </div>

            {/* Plain-language Signals AI Explanation of Order Type */}
            <div className="glass-subpanel rounded-lg p-3 text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-sky-600 dark:text-sky-400">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Signals AI Order Guide</span>
              </div>
              <p>{orderExplanation.summary}</p>
              <p className="opacity-80">{orderExplanation.tifLabel}</p>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Quantity ({selectedSymbol})
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={orderQty}
                  onChange={(e) => setOrderQty(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
                />
              </div>

              {orderType !== 'MARKET' && orderType !== 'TRAILING_STOP' && orderType !== 'OCO' && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-slate-600 dark:text-slate-400">
                      Limit Price (USD)
                    </label>
                    {limitPriceManuallyEdited && (
                      <button
                        type="button"
                        onClick={handleSyncToLive}
                        className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                      >
                        Sync to Live (${currentPrice.toFixed(priceDecimals)})
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={orderLimitPrice}
                    onChange={(e) => {
                      setLimitPriceManuallyEdited(true);
                      setOrderLimitPrice(e.target.value);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
                  />
                  {divergencePct > 0.05 && (
                    <div className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                      Note: Ticket limit is {(divergencePct * 100).toFixed(1)}% away from live spot (${currentPrice.toFixed(priceDecimals)}).
                    </div>
                  )}
                </div>
              )}

              {orderType === 'STOP_LIMIT' && (
                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Stop Trigger Price (USD)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={stopTriggerPrice}
                    onChange={(e) => setStopTriggerPrice(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
                  />
                </div>
              )}

              {orderType === 'TRAILING_STOP' && (
                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Trailing Distance (%)
                  </label>
                  <input
                    type="number"
                    min="0.2"
                    max="25"
                    step="0.1"
                    value={trailPct}
                    onChange={(e) => setTrailPct(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
                  />
                </div>
              )}

              {orderType === 'OCO' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Take-Profit Target ($)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={takeProfitPrice}
                      onChange={(e) => setTakeProfitPrice(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Stop-Loss Guard ($)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={stopLossPriceInput}
                      onChange={(e) => setStopLossPriceInput(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[40px]"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="glass-subpanel rounded-lg p-3 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">
                  Estimated {orderSide === 'BUY' ? 'Cost' : 'Proceeds'}
                </span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  ${estimatedTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Est. Fee (0.10%)</span>
                <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">${(estimatedTotal * 0.001).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Paper Cash / Held</span>
                <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">${cryptoState.fiatUsdBalance.toLocaleString('en-US', { maximumFractionDigits: 2 })} / {heldUnits.toLocaleString('en-US', { maximumFractionDigits: 4 })} {selectedSymbol}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">Spot Quote ({marketSource !== 'offline-reference' && isOnline ? 'LIVE' : 'DELAYED / reference'})</span>
                <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                  ${currentPrice.toLocaleString('en-US', { minimumFractionDigits: priceDecimals, maximumFractionDigits: priceDecimals })}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSubmitTicket}
              className={`w-full rounded-lg px-4 py-2.5 text-xs font-semibold text-white transition-colors whitespace-nowrap min-h-[42px] ${
                orderSide === 'BUY'
                  ? 'bg-emerald-600 hover:bg-emerald-500'
                  : 'bg-rose-600 hover:bg-rose-500'
              }`}
            >
              Review &amp; Execute Paper {orderType.replace('_', ' ')} ({orderSide === 'BUY' ? 'Buy (Spot)' : 'Sell (Spot)'})
            </button>

            {orderNotice && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs ${
                  orderNotice.ok
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                {orderNotice.text}
              </div>
            )}

            {/* Honest Frosted-Glass Paper Trade Result Card (shows losses just as honestly as wins) */}
            {lastTradeResult && (
              <div className="glass-subpanel rounded-xl border border-sky-400/30 p-3.5 space-y-2 text-xs shadow-lg">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                    {lastTradeResult.paperPnlUsd >= 0 ? (
                      <TrendingUp className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <TrendingDown className="h-3.5 w-3.5 text-rose-500" />
                    )}
                    <span>
                      {lastTradeResult.symbol} · {lastTradeResult.side === 'BUY' ? 'Buy (Spot)' : 'Sell (Spot)'}
                    </span>
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky-700 dark:text-sky-300">
                      Paper trade
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLastTradeResult(null)}
                    aria-label="Dismiss paper trade result"
                    className="rounded p-0.5 text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-baseline justify-between gap-2 tabular-nums">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lastTradeResult.isImmediate ? 'Simulated P&L (after est. 0.10% fee)' : 'Armed Notional Value'}
                  </span>
                  <span
                    className={`font-mono text-lg font-extrabold ${
                      lastTradeResult.isImmediate
                        ? lastTradeResult.paperPnlUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {lastTradeResult.isImmediate
                      ? `${lastTradeResult.paperPnlUsd >= 0 ? '+' : '-'}$${Math.abs(lastTradeResult.paperPnlUsd).toFixed(2)}`
                      : `$${lastTradeResult.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-slate-200/60 pt-2 text-[11px] font-mono tabular-nums text-slate-600 dark:border-slate-800/80 dark:text-slate-300">
                  <div>
                    Fill / Target: ${lastTradeResult.fillPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                  <div className="text-right">
                    Est. Fee: ${lastTradeResult.feeUsd.toFixed(2)}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Paper trade result recorded at {lastTradeResult.timestamp}. Not real money or an on-chain fill.
                </p>
              </div>
            )}

            {/* Open Conditional Paper Orders */}
            {openConditionalOrders.length > 0 && (
              <div className="border-t border-slate-200/70 pt-3 space-y-2 dark:border-slate-800/80">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Open Conditional Orders ({openConditionalOrders.length} · Paper)
                </div>
                <div className="space-y-1.5 max-h-36 overflow-y-auto text-xs">
                  {openConditionalOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="glass-subpanel flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 font-mono text-[11px] tabular-nums"
                    >
                      <div className="min-w-0 truncate">
                        <span className={ord.side === 'BUY' ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
                          {ord.side}
                        </span>{' '}
                        {ord.quantity} {ord.symbol} · {ord.orderType} ({ord.timeInForce})
                      </div>
                      <button
                        type="button"
                        onClick={() => onCancelConditionalOrder(ord.id)}
                        aria-label="Cancel conditional order"
                        className="rounded p-1 text-slate-400 hover:text-rose-500 shrink-0"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {executedOrders.length > 0 && (
              <div className="border-t border-slate-200/70 pt-3 space-y-2 dark:border-slate-800/80">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Recent Saved Orders
                </div>
                <div className="space-y-1.5 max-h-32 overflow-y-auto text-xs">
                  {executedOrders.slice(0, 5).map((ord) => (
                    <div
                      key={ord.id}
                      className="flex items-center justify-between font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums"
                    >
                      <span>
                        <span
                          className={
                            ord.side === 'BUY'
                              ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                              : 'font-semibold text-rose-600 dark:text-rose-400'
                          }
                        >
                          {ord.side}
                        </span>{' '}
                        {ord.quantity} {ord.symbol}
                      </span>
                      <span>
                        @ ${Number(ord.limitPrice).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
      </section>

      {/* Section 10: Order Book & Market Depth + Live Price Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-6">
          <OrderBookPanel
            symbol={selectedSymbol}
            midPrice={currentPrice}
            onSelectPrice={(px) => {
              setOrderLimitPrice(px.toFixed(priceDecimals));
              setLimitPriceManuallyEdited(true);
              if (orderType === 'MARKET') setOrderType('LIMIT');
            }}
          />
        </div>
        <div className="lg:col-span-6">
          <PriceAlertsPanel
            alerts={priceAlerts}
            availableSymbols={alertSymbols}
            onAddAlert={onAddPriceAlert}
            onDeleteAlert={onDeletePriceAlert}
          />
        </div>
      </div>

      {/* Section 10: Past Strategy Backtesting + Portfolio P&L Analytics & Trade Export */}
      <BacktestAnalyticsPanel
        selectedSymbol={selectedSymbol}
        bars={effectiveBars}
        riskProfile={riskProfile}
        paperLedger={paperLedger}
      />

      {/* Section 10: Live Public Market News */}
      <MarketNewsPanel filterKeyword={selectedSymbol} />

      {/* Every-Platform Distribution & Protocol Workbenches */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="glass-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Run On Every Platform
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Inspect live capability detection and copyable adapters for every target runtime
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenAppSection('events')}
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 hover:underline dark:text-sky-400 whitespace-nowrap shrink-0"
            >
              Open SDK Hub
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70 text-xs">
            <div className="flex items-start gap-3 py-3">
              <Globe className="h-4 w-4 text-sky-500 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Web &amp; Offline PWA + Browser Extensions
                </div>
                <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                  Installable Service Worker app with EIP-1193 (MetaMask/Rabby), Polkadot.js/Talisman, Phantom (Solana), and Keplr (Cosmos).
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 py-3">
              <Smartphone className="h-4 w-4 text-sky-500 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  iOS &amp; Android (React Native · Capacitor · Enclave Keychain)
                </div>
                <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                  Biometric-gated mnemonic storage via Expo SecureStore / Keychain and BIP-21 / EIP-681 / WalletConnect payment URIs.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 py-3">
              <Cpu className="h-4 w-4 text-sky-500 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Desktop &amp; Hardware Wallets (Electron · Tauri · Ledger WebHID)
                </div>
                <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                  Rust/OS IPC isolation and USB/HID APDU hardware signing transport detection.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 pt-3">
              <Terminal className="h-4 w-4 text-sky-500 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Node.js Backend, CLI Keystore &amp; Smart Contracts
                </div>
                <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                  Express JSON-RPC relayer, Polkadot encrypted keystore scripts, Solidity ERC-20 wrapper, Substrate FRAME pallet, Anchor &amp; CosmWasm.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="glass-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Deep Protocol Workbenches
            </h3>
          </div>
          <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Jump directly into any underlying execution layer powering Alpha Genesis settlements, reserve proofs, and security audits.
          </p>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => onSwitchProtocolLayer('substrate')}
              className="glass-subpanel flex w-full items-center justify-between rounded-lg px-4 py-3 text-left hover:border-sky-500/40 transition-colors"
            >
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Substrate FRAME Pallet (pallet-alpha-genesis)
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Proof-of-Reserve attestation, epoch mint caps, HTLC UserClaims &amp; sr25519 keystore recovery
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onSwitchProtocolLayer('ilp')}
              className="glass-subpanel flex w-full items-center justify-between rounded-lg px-4 py-3 text-left hover:border-sky-500/40 transition-colors"
            >
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Interledger ILP Clearing Router &amp; D3 Flow Graph
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  ILPv4 SHA-256 preimage clearing, T04 hourly circuit breakers &amp; interactive peer topology
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onSwitchProtocolLayer('evm')}
              className="glass-subpanel flex w-full items-center justify-between rounded-lg px-4 py-3 text-left hover:border-sky-500/40 transition-colors"
            >
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  EVM Solidity Wrapper &amp; Audit Workbench
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  ERC-20 decimal scaling invariant PoCs, reserve lock ledger &amp; audited Solidity source viewer
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
