import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Star,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AlphaUser } from '../lib/alphaAuth';
import {
  StockQuoteItem,
  StocksPaperState,
  executeStockPaperTrade,
} from '../engine/stocksPaperEngine';
import { OrderBookPanel } from './OrderBookPanel';
import { StockQuantAdvisorPanel } from './StockQuantAdvisorPanel';
import type { IbkrStatusResponse } from './InteractiveBrokersOwnerCard';
import {
  RiskPolicy,
  evaluateTradeGuardrails,
  loadRiskPolicy,
  saveRiskPolicy,
} from '../engine/tradeGuardrails';
import { fetchJson } from '../services/fetchJson';

interface IbkrContractInfo {
  conid: number;
  symbol: string;
  companyName?: string;
  exchange: string;
  currency: string;
}

interface IbkrSnapshotInfo {
  conid: number;
  lastPrice: number | null;
  bidPrice: number | null;
  askPrice: number | null;
  volume?: number | null;
  updatedAt?: string;
  delayed?: boolean;
}

interface IbkrOrderPreviewData {
  accountId: string;
  paperTrade: boolean;
  symbol: string;
  exchange: string;
  conid: number;
  side: 'BUY' | 'SELL';
  quantity: number;
  orderType: 'MKT' | 'LMT';
  limitPrice?: number;
  estimatedCost: number | null;
  commission: number | null;
  currency: string;
  warningText: string;
}

interface IbkrOrderReceiptData {
  orderId: string;
  orderStatus: string;
  accountId: string;
  paperTrade: boolean;
  symbol: string;
  exchange: string;
  conid: number;
  side: 'BUY' | 'SELL';
  quantity: number;
  orderType: 'MKT' | 'LMT';
  limitPrice?: number;
  submittedAt: string;
  message: string;
}

interface StocksMarketScreenProps {
  quotes: StockQuoteItem[];
  lastFetchedAt: string | null;
  loadingQuotes: boolean;
  paperState: StocksPaperState;
  alphaUser?: AlphaUser | null;
  onRefreshQuotes: (force?: boolean) => void;
  onUpdatePaperState: (next: StocksPaperState) => void;
  onOpenOwnerIbkrSetup?: () => void;
  onRecordError?: (source: string, message: string) => void;
}

export const StocksMarketScreen: React.FC<StocksMarketScreenProps> = ({
  quotes,
  lastFetchedAt,
  loadingQuotes,
  paperState,
  alphaUser,
  onRefreshQuotes,
  onUpdatePaperState,
  onOpenOwnerIbkrSetup,
  onRecordError,
}) => {
  const [selectedSymbol, setSelectedSymbol] = useState<string>('NVDA');
  const [chartRange, setChartRange] = useState<'1d' | '5d' | '1mo'>('5d');
  const [chartPoints, setChartPoints] = useState<Array<{ time: string; price: number }>>([]);
  // Which symbol:range the held points belong to, so the last chart can
  // stay on screen (honestly, for the same symbol/range) while the
  // server wakes or a refresh fails, instead of blanking to an error.
  const [chartPointsKey, setChartPointsKey] = useState<string>('');
  const [chartError, setChartError] = useState<string | null>(null);
  const [chartStatus, setChartStatus] = useState<string | null>(null);
  const [loadingChart, setLoadingChart] = useState(false);

  const [paperSide, setPaperSide] = useState<'BUY' | 'SELL'>('BUY');
  const [paperShares, setPaperShares] = useState('5');
  const [paperNotice, setPaperNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Interactive Brokers (IBKR) Paper Trading State
  const [ibkrStatus, setIbkrStatus] = useState<IbkrStatusResponse | null>(null);
  const [ibkrSymbol, setIbkrSymbol] = useState<string>('NVDA');
  const [ibkrSide, setIbkrSide] = useState<'BUY' | 'SELL'>('BUY');
  const [ibkrQty, setIbkrQty] = useState<string>('1');
  const [ibkrOrderType, setIbkrOrderType] = useState<'MKT' | 'LMT'>('MKT');
  const [ibkrLimitPrice, setIbkrLimitPrice] = useState<string>('');
  const [ibkrContract, setIbkrContract] = useState<IbkrContractInfo | null>(null);
  const [ibkrSnapshot, setIbkrSnapshot] = useState<IbkrSnapshotInfo | null>(null);
  const [loadingIbkrSnapshot, setLoadingIbkrSnapshot] = useState(false);
  const [ibkrSnapshotError, setIbkrSnapshotError] = useState<string | null>(null);
  const [previewingIbkr, setPreviewingIbkr] = useState(false);
  const [placingIbkr, setPlacingIbkr] = useState(false);
  const [ibkrPreview, setIbkrPreview] = useState<IbkrOrderPreviewData | null>(null);
  const [ibkrReceipt, setIbkrReceipt] = useState<IbkrOrderReceiptData | null>(null);
  const [ibkrOrderError, setIbkrOrderError] = useState<string | null>(null);
  const [riskPolicy, setRiskPolicy] = useState<RiskPolicy>(() => loadRiskPolicy());
  const [showRiskControls, setShowRiskControls] = useState(false);
  const [searchSymbol, setSearchSymbol] = useState('');
  const [extraQuotes, setExtraQuotes] = useState<StockQuoteItem[]>([]);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const marketStatus = useMemo(() => {
    const now = new Date(nowTick);
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
    const get = (t: string) => parts.find((x) => x.type === t)?.value || '';
    const mins = Number(get('hour')) * 60 + Number(get('minute'));
    const day = get('weekday');
    let state = 'Market Closed';
    if (!['Sat', 'Sun'].includes(day)) {
      if (mins >= 570 && mins < 960) state = 'Market Open';
      else if (mins >= 240 && mins < 570) state = 'Pre-Market';
      else if (mins >= 960 && mins < 1200) state = 'Post-Market';
    }
    const et = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
    return { state, et };
  }, [nowTick]);
  const allQuotes = useMemo(() => {
    const seen = new Set<string>();
    return [...quotes, ...extraQuotes].filter((q) => (seen.has(q.symbol) ? false : (seen.add(q.symbol), true)));
  }, [quotes, extraQuotes]);
  const refreshExtraQuotes = useCallback(async () => {
    setExtraQuotes((prev) => {
      const syms = prev.map((q) => q.symbol);
      if (!syms.length) return prev;
      void fetchJson<{ quotes?: StockQuoteItem[] }>(`/api/stocks/quotes?force=1&symbols=${encodeURIComponent(syms.join(','))}`)
        .then((d) => {
          if (Array.isArray(d.quotes)) setExtraQuotes(d.quotes.filter((q) => syms.includes(q.symbol)));
        })
        .catch(() => undefined);
      return prev;
    });
  }, []);
  const handleSymbolSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const sym = searchSymbol.trim().toUpperCase();
    if (!/^[A-Z]{1,5}([.-][A-Z]{1,2})?$/.test(sym)) {
      setSearchNotice('Enter a US-listed ticker, e.g. AMD, PLTR, BRK.B');
      return;
    }
    setSearchNotice(`Loading ${sym}…`);
    try {
      const d = await fetchJson<{ quotes?: StockQuoteItem[] }>(`/api/stocks/quotes?force=1&symbols=${encodeURIComponent(sym)}`);
      const found = d.quotes?.find((q) => q.symbol === sym);
      if (!found || found.price === null) {
        setSearchNotice(`No quote found for ${sym}. Check the ticker (US listings only).`);
        return;
      }
      setExtraQuotes((prev) => [...prev.filter((q) => q.symbol !== sym), found]);
      setSelectedSymbol(sym);
      setIbkrSymbol(sym);
      if (!paperState.watchlist.includes(sym)) {
        onUpdatePaperState({ ...paperState, watchlist: [...paperState.watchlist, sym] });
      }
      setSearchNotice(`${sym} added to watchlist — Yahoo delayed/indicative quote; IBKR snapshot is real-time when connected.`);
      setSearchSymbol('');
    } catch (err) {
      setSearchNotice(err instanceof Error ? err.message : `Quote lookup failed for ${sym}.`);
    }
  };

  const updateRiskPolicy = useCallback((patch: Partial<RiskPolicy>) => {
    setRiskPolicy((prev) => {
      const next = { ...prev, ...patch };
      saveRiskPolicy(next);
      return next;
    });
  }, []);

  const loadIbkrStatus = useCallback(async () => {
    try {
      const data = await fetchJson<IbkrStatusResponse>('/api/ibkr/status');
      if (data.ok) {
        setIbkrStatus(data);
      }
    } catch {
      // keep existing state
    }
  }, []);

  const ibkrSymbolRef = useRef(ibkrSymbol);
  ibkrSymbolRef.current = ibkrSymbol;

  const loadIbkrSnapshot = useCallback(async (symbolToFetch?: string) => {
    const clean = (symbolToFetch ?? ibkrSymbolRef.current).trim().toUpperCase() || 'NVDA';
    setLoadingIbkrSnapshot(true);
    setIbkrSnapshotError(null);
    try {
      const data = await fetchJson<{
        ok?: boolean;
        contract?: IbkrContractInfo;
        snapshot?: IbkrSnapshotInfo | null;
        error?: string;
      }>(`/api/ibkr/nvda-snapshot?symbol=${encodeURIComponent(clean)}`);
      if (!data.ok || !data.contract) {
        setIbkrContract(null);
        setIbkrSnapshot(null);
        setIbkrSnapshotError(data.error || `Unable to fetch IBKR snapshot for ${clean}.`);
        return;
      }
      setIbkrContract(data.contract);
      setIbkrSnapshot(data.snapshot || null);
    } catch (err) {
      setIbkrSnapshotError(
        err instanceof Error ? err.message : 'Unable to fetch IBKR market data snapshot.'
      );
    } finally {
      setLoadingIbkrSnapshot(false);
    }
  }, []);

  useEffect(() => {
    void loadIbkrStatus();
  }, [loadIbkrStatus]);

  useEffect(() => {
    if (ibkrStatus?.readyForConnection) {
      void loadIbkrSnapshot('NVDA');
    }
  }, [ibkrStatus?.readyForConnection, loadIbkrSnapshot]);

  const buildAuthHeaders = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (alphaUser) {
      try {
        const token = await alphaUser.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // continue
      }
    }
    return headers;
  };

  const handleIbkrPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    setIbkrOrderError(null);
    setIbkrPreview(null);
    setIbkrReceipt(null);

    const sym = ibkrSymbol.trim().toUpperCase();
    if (!sym) {
      setIbkrOrderError('Enter a US equity ticker (e.g. NVDA).');
      return;
    }
    if (/\.(TO|V|CN|NE)$/.test(sym)) {
      setIbkrOrderError(
        `Refused: Canadian-market listing ("${sym}") is blocked. Only US listings (e.g. NVDA on NASDAQ) are permitted.`
      );
      return;
    }

    const qtyNum = Number(ibkrQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setIbkrOrderError('Quantity must be greater than zero.');
      return;
    }
    if (ibkrOrderType === 'LMT' && (!Number.isFinite(Number(ibkrLimitPrice)) || Number(ibkrLimitPrice) <= 0)) {
      setIbkrOrderError('Enter a valid positive limit price for LMT orders.');
      return;
    }

    const estIbkrPx =
      ibkrOrderType === 'LMT'
        ? Number(ibkrLimitPrice)
        : ibkrSnapshot?.lastPrice ?? quotes.find((q) => q.symbol === sym)?.price ?? 0;
    if (estIbkrPx > 0) {
      const ibkrPos = paperState.holdings[sym];
      const ibkrPosExposure = ibkrPos ? ibkrPos.shares * estIbkrPx : 0;
      const eqTotal =
        paperState.paperCashUsd +
        Object.entries(paperState.holdings).reduce(
          (acc, [s, pos]) => acc + pos.shares * (quotes.find((q) => q.symbol === s)?.price ?? pos.avgCost),
          0
        );
      const quoteObj = quotes.find((q) => q.symbol === sym);
      const ibkrVerdict = evaluateTradeGuardrails(
        {
          orderId: `ibkr-${Date.now()}`,
          symbol: sym,
          side: ibkrSide,
          quantity: qtyNum,
          estimatedPriceUsd: estIbkrPx,
          source: 'USER_MANUAL',
          userExplicitlyConfirmed: true,
          isMarketOpen: quoteObj?.marketState ? quoteObj.marketState === 'REGULAR' : true,
        },
        {
          totalEquityUsd: eqTotal,
          settledBuyingPowerUsd: paperState.paperCashUsd,
          realizedPnlTodayUsd: 0,
          currentSymbolExposureUsd: ibkrPosExposure,
          kycVerified: true,
          isDemoEnvironment: !ibkrStatus?.allowLive,
        },
        riskPolicy
      );
      if (!ibkrVerdict.approved) {
        setIbkrOrderError(`Risk Guardrail Blocked: ${ibkrVerdict.reasons.join(' ')}`);
        return;
      }
    }

    setPreviewingIbkr(true);
    try {
      const headers = await buildAuthHeaders();
      const data = await fetchJson<{
        ok?: boolean;
        preview?: IbkrOrderPreviewData;
        error?: string;
      }>('/api/ibkr/preview-order', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          symbol: sym,
          exchange: ibkrContract?.symbol === sym ? ibkrContract.exchange : 'NASDAQ',
          conid: ibkrContract?.symbol === sym ? ibkrContract.conid : undefined,
          side: ibkrSide,
          quantity: qtyNum,
          orderType: ibkrOrderType,
          limitPrice: ibkrOrderType === 'LMT' ? Number(ibkrLimitPrice) : undefined,
        }),
      });
      if (!data.ok || !data.preview) {
        setIbkrOrderError(data.error || 'IBKR order preview failed.');
        return;
      }
      setIbkrPreview(data.preview);
    } catch (err) {
      setIbkrOrderError(err instanceof Error ? err.message : 'Unable to preview IBKR order.');
    } finally {
      setPreviewingIbkr(false);
    }
  };

  const handleIbkrConfirmPlace = async () => {
    if (!ibkrPreview) return;
    const estPrice =
      ibkrPreview.limitPrice ??
      ibkrSnapshot?.lastPrice ??
      quotes.find((q) => q.symbol === ibkrPreview.symbol)?.price ??
      (ibkrPreview.estimatedCost && ibkrPreview.quantity > 0
        ? ibkrPreview.estimatedCost / ibkrPreview.quantity
        : 0);
    const quoteObj = quotes.find((q) => q.symbol === ibkrPreview.symbol);
    const isMktOpen = quoteObj?.marketState ? quoteObj.marketState === 'REGULAR' : true;

    if (estPrice > 0) {
      const pos = paperState.holdings[ibkrPreview.symbol];
      const eqTotal =
        paperState.paperCashUsd +
        Object.entries(paperState.holdings).reduce(
          (acc, [s, p]) => acc + p.shares * (quotes.find((q) => q.symbol === s)?.price ?? p.avgCost),
          0
        );
      const placeVerdict = evaluateTradeGuardrails(
        {
          orderId: `ibkr-place-${Date.now()}`,
          symbol: ibkrPreview.symbol,
          side: ibkrPreview.side,
          quantity: ibkrPreview.quantity,
          estimatedPriceUsd: estPrice,
          source: 'USER_MANUAL',
          userExplicitlyConfirmed: true,
          isMarketOpen: isMktOpen,
        },
        {
          totalEquityUsd: eqTotal,
          settledBuyingPowerUsd: paperState.paperCashUsd,
          realizedPnlTodayUsd: 0,
          currentSymbolExposureUsd: pos ? pos.shares * estPrice : 0,
          kycVerified: true,
          isDemoEnvironment: !ibkrStatus?.allowLive,
        },
        riskPolicy
      );
      if (!placeVerdict.approved) {
        setIbkrOrderError(`Risk Guardrail Blocked: ${placeVerdict.reasons.join(' ')}`);
        return;
      }
    }

    setPlacingIbkr(true);
    setIbkrOrderError(null);
    try {
      const headers = await buildAuthHeaders();
      const data = await fetchJson<{
        ok?: boolean;
        receipt?: IbkrOrderReceiptData;
        error?: string;
      }>('/api/ibkr/place-order', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          symbol: ibkrPreview.symbol,
          exchange: ibkrPreview.exchange,
          conid: ibkrPreview.conid,
          side: ibkrPreview.side,
          quantity: ibkrPreview.quantity,
          orderType: ibkrPreview.orderType,
          limitPrice: ibkrPreview.limitPrice,
          accountId: ibkrPreview.accountId,
          confirmedOnScreen: true,
          estimatedPriceUsd: estPrice > 0 ? estPrice : undefined,
          isMarketOpen: isMktOpen,
          source: 'USER_MANUAL',
          riskPolicy,
        }),
      });
      if (!data.ok || !data.receipt) {
        setIbkrOrderError(data.error || 'IBKR order submission failed.');
        return;
      }

      setIbkrReceipt(data.receipt);
      setIbkrPreview(null);

      // Keep local paper stock receipt ledger synchronized when on IBKR paper
      if (data.receipt.paperTrade) {
        const estPrice =
          ibkrSnapshot?.lastPrice ??
          quotes.find((q) => q.symbol === data.receipt?.symbol)?.price ??
          ibkrPreview.limitPrice ??
          (ibkrPreview.estimatedCost && ibkrPreview.quantity > 0
            ? ibkrPreview.estimatedCost / ibkrPreview.quantity
            : 0);
        if (estPrice > 0) {
          const tradeRes = executeStockPaperTrade(paperState, {
            symbol: data.receipt.symbol,
            side: data.receipt.side,
            shares: data.receipt.quantity,
            price: estPrice,
            feeUsd: ibkrPreview.commission ?? 0,
            source: `IBKR Paper (${data.receipt.orderId})`,
          });
          if (tradeRes.ok) {
            onUpdatePaperState(tradeRes.next);
          }
        }
      }
    } catch (err) {
      setIbkrOrderError(err instanceof Error ? err.message : 'Unable to submit IBKR order.');
    } finally {
      setPlacingIbkr(false);
    }
  };

  // Auto-refresh every 15s while screen open; pause when tab hidden
  useEffect(() => {
    if (!paperState.autoRefresh) return;
    const id = setInterval(() => {
      if (document.hidden) return;
      onRefreshQuotes(true);
      void refreshExtraQuotes();
    }, 15_000);
    return () => clearInterval(id);
  }, [paperState.autoRefresh, onRefreshQuotes, refreshExtraQuotes]);

  // IBKR real-time snapshot polling for selected symbol when connected
  useEffect(() => {
    if (!ibkrStatus?.readyForConnection) return;
    const id = setInterval(() => {
      if (document.hidden) return;
      void loadIbkrSnapshot(ibkrSymbolRef.current);
    }, 15_000);
    return () => clearInterval(id);
  }, [ibkrStatus?.readyForConnection, loadIbkrSnapshot]);

  useEffect(() => {
    let cancelled = false;
    const chartKey = `${selectedSymbol}:${chartRange}`;
    const loadChart = async () => {
      setLoadingChart(true);
      setChartError(null);
      setChartStatus(null);
      try {
        // Through the one retrying helper (fetchJson -> apiRequest) with
        // a wake-up budget that covers a free Render cold start/deploy
        // (~75s), per-attempt timeout, and visible progress. Wake-up
        // HTML is retried here, never surfaced as "Expected JSON".
        const json = await fetchJson<{
          ok?: boolean;
          points?: Array<{ time: string; price: number }>;
          error?: string;
        }>(`/api/stocks/chart/${encodeURIComponent(selectedSymbol)}?range=${chartRange}`, {
          wakeUpDelaysMs: [1500, 3000, 5000, 8000, 12000, 15000, 15000, 15000],
          timeoutMs: 20_000,
          onWakeUpRetry: ({ attempt, elapsedMs }) => {
            if (!cancelled) {
              setChartStatus(
                `Server is waking up… keeping the last chart if available (retry ${attempt}, ${Math.round(elapsedMs / 1000)}s)`,
              );
            }
          },
          wakeUpMessage:
            'Server is waking up or redeploying — chart did not load yet. Showing the last chart if available; it will retry on the next refresh.',
        });
        if (!cancelled) {
          if (!json.ok) {
            const msg = json.error || `Chart unavailable for ${selectedSymbol}`;
            setChartError(msg);
            // Keep the last chart for this symbol/range; only clear when
            // the held points belong to a different symbol/range.
            setChartPoints((prev) => (chartPointsKey === chartKey ? prev : []));
            onRecordError?.('Stocks Chart', msg);
          } else {
            setChartPoints(json.points || []);
            setChartPointsKey(chartKey);
          }
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Stock chart request failed';
          setChartError(msg);
          onRecordError?.('Stocks Chart', msg);
        }
      } finally {
        if (!cancelled) {
          setLoadingChart(false);
          setChartStatus(null);
        }
      }
    };
    void loadChart();
    return () => {
      cancelled = true;
    };
    // chartPointsKey is read for keep-last decisions only; refetching on
    // its change would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSymbol, chartRange]);

  const indices = useMemo(() => allQuotes.filter((q) => q.kind === 'index'), [allQuotes]);
  const equities = useMemo(() => allQuotes.filter((q) => q.kind === 'equity'), [allQuotes]);

  const movers = useMemo(() => {
    const valid = equities.filter((q) => typeof q.changePct === 'number' && (q.available ?? q.price !== null));
    const gainers = [...valid].sort((a, b) => (b.changePct ?? 0) - (a.changePct ?? 0)).slice(0, 3);
    const losers = [...valid].sort((a, b) => (a.changePct ?? 0) - (b.changePct ?? 0)).slice(0, 3);
    return { gainers, losers };
  }, [equities]);

  const selectedQuote = allQuotes.find((q) => q.symbol === selectedSymbol) || equities[0] || allQuotes[0];

  const toggleWatch = (symbol: string) => {
    const exists = paperState.watchlist.includes(symbol);
    onUpdatePaperState({
      ...paperState,
      watchlist: exists
        ? paperState.watchlist.filter((s) => s !== symbol)
        : [...paperState.watchlist, symbol],
    });
  };

  const handlePaperSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQuote || !(selectedQuote.available ?? selectedQuote.price !== null) || selectedQuote.price === null) {
      setPaperNotice({ ok: false, text: `Cannot place Paper trade: no quote available for ${selectedSymbol}.` });
      return;
    }
    if (selectedQuote.kind === 'index') {
      setPaperNotice({ ok: false, text: 'Select an individual equity symbol (e.g. AAPL, NVDA) to submit a stock Paper trade.' });
      return;
    }

    const parsedShares = Number(paperShares);
    const totalPaperEquity =
      paperState.paperCashUsd +
      Object.entries(paperState.holdings).reduce((sum, [sym, pos]) => {
        const px = quotes.find((q) => q.symbol === sym)?.price ?? pos.avgCost;
        return sum + pos.shares * px;
      }, 0);
    const currentPos = paperState.holdings[selectedQuote.symbol];
    const currentExposureUsd = currentPos ? currentPos.shares * selectedQuote.price : 0;

    const verdict = evaluateTradeGuardrails(
      {
        orderId: `paper-${Date.now()}`,
        symbol: selectedQuote.symbol,
        side: paperSide,
        quantity: Number.isFinite(parsedShares) ? parsedShares : 0,
        estimatedPriceUsd: selectedQuote.price,
        source: 'USER_MANUAL',
        userExplicitlyConfirmed: true,
        isMarketOpen: selectedQuote.marketState ? selectedQuote.marketState === 'REGULAR' : true,
      },
      {
        totalEquityUsd: totalPaperEquity,
        settledBuyingPowerUsd: paperState.paperCashUsd,
        realizedPnlTodayUsd: 0,
        currentSymbolExposureUsd: currentExposureUsd,
        kycVerified: true,
        isDemoEnvironment: true,
      },
      riskPolicy
    );

    if (!verdict.approved) {
      setPaperNotice({
        ok: false,
        text: `Guardrail Blocked: ${verdict.reasons.join(' ')}`,
      });
      return;
    }

    const res = executeStockPaperTrade(paperState, {
      symbol: selectedQuote.symbol,
      side: paperSide,
      shares: parsedShares,
      price: selectedQuote.price,
    });
    if (res.ok) {
      onUpdatePaperState(res.next);
    }
    setPaperNotice({ ok: res.ok, text: res.message });
  };

  const holdingsValue = Object.entries(paperState.holdings).reduce((sum, [sym, pos]) => {
    const px = quotes.find((q) => q.symbol === sym)?.price ?? pos.avgCost;
    return sum + pos.shares * px;
  }, 0);

  const livePaperGuardrail = useMemo(() => {
    if (!selectedQuote || selectedQuote.price === null || selectedQuote.kind === 'index') return null;
    const qty = Number(paperShares) || 0;
    const totalEq = paperState.paperCashUsd + holdingsValue;
    const pos = paperState.holdings[selectedQuote.symbol];
    return evaluateTradeGuardrails(
      {
        orderId: 'preview',
        symbol: selectedQuote.symbol,
        side: paperSide,
        quantity: qty,
        estimatedPriceUsd: selectedQuote.price,
        source: 'USER_MANUAL',
        userExplicitlyConfirmed: true,
        isMarketOpen: selectedQuote.marketState ? selectedQuote.marketState === 'REGULAR' : true,
      },
      {
        totalEquityUsd: totalEq,
        settledBuyingPowerUsd: paperState.paperCashUsd,
        realizedPnlTodayUsd: 0,
        currentSymbolExposureUsd: pos ? pos.shares * selectedQuote.price : 0,
        kycVerified: true,
        isDemoEnvironment: true,
      },
      riskPolicy
    );
  }, [holdingsValue, paperShares, paperSide, paperState.holdings, paperState.paperCashUsd, riskPolicy, selectedQuote]);

  return (
    <div className="space-y-6">
      {/* Mandatory Verbatim Stock Disclaimer + IBKR Paper-Only Badge */}
      <div className="glass-panel rounded-xl border-sky-500/35 p-4 text-xs text-sky-950 dark:text-sky-100 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                ibkrStatus?.allowLive
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
              }`}
            >
              {ibkrStatus?.allowLive ? 'IBKR Live Override Armed' : 'Paper only'}
            </span>
            <div className="font-semibold text-sm">
              Live market data and paper trading — IBKR real-time when connected, Yahoo delayed otherwise (US listings only).
            </div>
          </div>
          <p className="opacity-85 tabular-nums">
            <span className={marketStatus.state === 'Market Open' ? 'font-semibold text-emerald-700 dark:text-emerald-300' : 'font-semibold'}>
              {marketStatus.state} · {marketStatus.et} ET
            </span>{' '}
            · Yahoo quotes are delayed/indicative; IBKR snapshot is real-time only with a connected account + market-data subscription.
            {lastFetchedAt ? ` Last updated: ${new Date(lastFetchedAt).toLocaleTimeString('en-US', { hour12: false })}` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onUpdatePaperState({ ...paperState, autoRefresh: !paperState.autoRefresh })
            }
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap min-h-[38px] ${
              paperState.autoRefresh
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-300 bg-white/80 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200'
            }`}
          >
            Auto-Refresh (15s): {paperState.autoRefresh ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            disabled={loadingQuotes}
            onClick={() => onRefreshQuotes(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white/80 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 whitespace-nowrap min-h-[38px]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingQuotes ? 'animate-spin' : ''}`} />
            Refresh Quotes
          </button>
        </div>
      </div>

      <form onSubmit={(e) => void handleSymbolSearch(e)} className="glass-panel rounded-xl p-4 flex flex-wrap items-end gap-3 text-xs">
        <div className="flex-1 min-w-[180px]">
          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Search any US-listed symbol</label>
          <input value={searchSymbol} onChange={(e) => setSearchSymbol(e.target.value.toUpperCase())} placeholder="e.g. AMD, PLTR, COST, BRK.B" className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100" />
        </div>
        <button type="submit" className="rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500">Add &amp; View</button>
        <span className="rounded px-2 py-1 font-mono text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">Yahoo: DELAYED</span>
        <span className={`rounded px-2 py-1 font-mono text-[11px] font-semibold ${ibkrStatus?.readyForConnection && ibkrSnapshot && !ibkrSnapshot.delayed ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'}`}>
          IBKR: {ibkrStatus?.readyForConnection ? (ibkrSnapshot?.delayed ? 'DELAYED' : 'LIVE') : 'NOT CONNECTED'}
        </span>
        {searchNotice && <p className="w-full text-[11px] text-slate-600 dark:text-slate-300">{searchNotice}</p>}
      </form>

      {/* Interactive Brokers (IBKR) Paper Order Desk (NVDA NASDAQ Test Symbol + US Listings Only) */}
      <section className="glass-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-3 dark:border-slate-800/80">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Interactive Brokers (IBKR) Stock Trading Desk
              </h3>
              <span
                className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                  ibkrStatus?.allowLive
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                }`}
              >
                {ibkrStatus?.allowLive ? 'Live Allowed (U...)' : 'Paper only'}
              </span>
              <span className="rounded border border-slate-300/70 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300">
                US listings only · NVDA NASDAQ test symbol
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {ibkrStatus?.readyForConnection
                ? `Server secrets configured (${ibkrStatus.accountIdMasked || 'DU paper account'}). Preview any US order before sending.`
                : ibkrStatus?.missingSecret
                  ? `IBKR not yet active (Missing IBKR secret: ${ibkrStatus.missingSecret}). Set up keys in Owner Controls.`
                  : 'Connect IBKR OAuth credentials in Owner Controls to send paper orders through Interactive Brokers.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadIbkrSnapshot(ibkrSymbol)}
              disabled={loadingIbkrSnapshot}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingIbkrSnapshot ? 'animate-spin' : ''}`} />
              {loadingIbkrSnapshot ? 'Loading IBKR Snapshot...' : `Fetch IBKR ${ibkrSymbol} Snapshot`}
            </button>
            {onOpenOwnerIbkrSetup && (
              <button
                type="button"
                onClick={onOpenOwnerIbkrSetup}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-500/20 dark:text-sky-300 whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                IBKR Owner Setup
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* IBKR Contract + Live Snapshot Box */}
          <div className="lg:col-span-5 rounded-lg border border-slate-200/80 bg-slate-50/70 p-4 space-y-3 text-xs dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                IBKR Contract &amp; Snapshot ({ibkrContract?.symbol || ibkrSymbol})
              </span>
              {ibkrContract && (
                <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                  conid {ibkrContract.conid} · {ibkrContract.exchange}
                </span>
              )}
            </div>

            {ibkrContract && ibkrSnapshot ? (
              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                <div className="rounded border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-[10px] text-slate-500">Last {ibkrSnapshot.delayed ? '(Delayed)' : ''}</div>
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {ibkrSnapshot.lastPrice !== null ? `$${ibkrSnapshot.lastPrice.toFixed(2)}` : '—'}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-[10px] text-slate-500">Bid / Ask</div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {ibkrSnapshot.bidPrice !== null ? `$${ibkrSnapshot.bidPrice.toFixed(2)}` : '—'} /{' '}
                    {ibkrSnapshot.askPrice !== null ? `$${ibkrSnapshot.askPrice.toFixed(2)}` : '—'}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded border border-slate-200/80 bg-white/70 p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                {ibkrSnapshotError ? (
                  <span>{ibkrSnapshotError}</span>
                ) : (
                  <span>
                    Click &ldquo;Fetch IBKR NVDA Snapshot&rdquo; to register {ibkrSymbol} via{' '}
                    <span className="font-mono">searchContract(&quot;NVDA&quot;)</span> and fetch{' '}
                    <span className="font-mono">marketDataSnapshot</span>. Yahoo Finance quote:{' '}
                    <span className="font-mono font-semibold">
                      {quotes.find((q) => q.symbol === ibkrSymbol)?.price !== null &&
                      quotes.find((q) => q.symbol === ibkrSymbol)?.price !== undefined
                        ? `$${quotes.find((q) => q.symbol === ibkrSymbol)?.price?.toFixed(2)}`
                        : 'Loading...'}
                    </span>
                  </span>
                )}
              </div>
            )}
          </div>

          {/* IBKR Order Form + Preview Confirmation + Order ID Receipt */}
          <div className="lg:col-span-7 space-y-3">
            <form onSubmit={(e) => void handleIbkrPreview(e)} className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs items-end">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  US Symbol
                </label>
                <input
                  type="text"
                  value={ibkrSymbol}
                  onChange={(e) => {
                    setIbkrSymbol(e.target.value.toUpperCase());
                    setIbkrPreview(null);
                  }}
                  placeholder="NVDA"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Side
                </label>
                <div className="grid grid-cols-2 gap-1">
                  {(['BUY', 'SELL'] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      onClick={() => {
                        setIbkrSide(side);
                        setIbkrPreview(null);
                      }}
                      className={`rounded-md py-2 text-xs font-semibold ${
                        ibkrSide === side
                          ? side === 'BUY'
                            ? 'bg-emerald-700 text-white'
                            : 'bg-rose-700 text-white'
                          : 'border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {side}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Quantity
                </label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={ibkrQty}
                  onChange={(e) => {
                    setIbkrQty(e.target.value);
                    setIbkrPreview(null);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Order Type
                </label>
                <select
                  value={ibkrOrderType}
                  onChange={(e) => {
                    setIbkrOrderType(e.target.value as 'MKT' | 'LMT');
                    setIbkrPreview(null);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  <option value="MKT">MKT</option>
                  <option value="LMT">LMT</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={previewingIbkr}
                className="rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap"
              >
                {previewingIbkr ? 'Previewing...' : 'Preview IBKR Order'}
              </button>
            </form>

            {ibkrOrderType === 'LMT' && (
              <div className="max-w-xs text-xs">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Limit Price (USD)
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={ibkrLimitPrice}
                  onChange={(e) => {
                    setIbkrLimitPrice(e.target.value);
                    setIbkrPreview(null);
                  }}
                  placeholder="e.g. 135.00"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            )}

            {ibkrOrderError && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span>{ibkrOrderError}</span>
              </div>
            )}

            {/* Mandatory On-Screen Confirmation before sending */}
            {ibkrPreview && (
              <div className="rounded-lg border border-amber-400/70 bg-amber-50/90 p-4 text-xs text-amber-950 space-y-3 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-sm flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                    Confirm Interactive Brokers Order
                  </div>
                  <span className="rounded bg-amber-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold">
                    {ibkrPreview.paperTrade ? 'Paper trade — no real money' : 'LIVE ACCOUNT — REAL MONEY'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono text-[11px]">
                  <div>
                    <div className="opacity-70">Symbol</div>
                    <div className="font-semibold">{ibkrPreview.symbol} ({ibkrPreview.exchange})</div>
                  </div>
                  <div>
                    <div className="opacity-70">Side</div>
                    <div className="font-semibold">{ibkrPreview.side}</div>
                  </div>
                  <div>
                    <div className="opacity-70">Quantity</div>
                    <div className="font-semibold">{ibkrPreview.quantity}</div>
                  </div>
                  <div>
                    <div className="opacity-70">Order Type</div>
                    <div className="font-semibold">
                      {ibkrPreview.orderType}
                      {ibkrPreview.limitPrice ? ` @ $${ibkrPreview.limitPrice.toFixed(2)}` : ''}
                    </div>
                  </div>
                  <div>
                    <div className="opacity-70">Estimated Cost</div>
                    <div className="font-semibold">
                      {ibkrPreview.estimatedCost !== null
                        ? `${ibkrPreview.currency} $${ibkrPreview.estimatedCost.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                        : 'Pending IBKR estimate'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={placingIbkr}
                    onClick={() => void handleIbkrConfirmPlace()}
                    className="rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {placingIbkr ? 'Submitting to IBKR...' : 'Confirm & Send IBKR Order'}
                  </button>
                  <button
                    type="button"
                    disabled={placingIbkr}
                    onClick={() => setIbkrPreview(null)}
                    className="rounded-md border border-amber-400/70 px-3 py-2 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/40"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* IBKR Order Receipt */}
            {ibkrReceipt && (
              <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-xs text-emerald-950 space-y-1.5 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
                <div className="flex items-center gap-1.5 font-semibold text-sm">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <span>IBKR Order Accepted · Order ID: {ibkrReceipt.orderId}</span>
                </div>
                <div className="font-mono text-[11px]">
                  {ibkrReceipt.paperTrade ? 'Paper trade — no real money' : 'Live'} · {ibkrReceipt.side}{' '}
                  {ibkrReceipt.quantity} {ibkrReceipt.symbol} ({ibkrReceipt.orderType}) · Account{' '}
                  {ibkrReceipt.accountId} · Status: {ibkrReceipt.orderStatus}
                </div>
                <p className="text-[11px] opacity-90">{ibkrReceipt.message}</p>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Major Indices Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {indices.map((idx) => {
          const up = (idx.changePct ?? 0) >= 0;
          return (
            <button
              key={idx.symbol}
              type="button"
              onClick={() => setSelectedSymbol(idx.symbol)}
              className={`glass-panel text-left rounded-xl p-4 transition-colors ${
                selectedSymbol === idx.symbol
                  ? 'border-sky-500/70 ring-1 ring-sky-500/30'
                  : 'hover:border-slate-400/50 dark:hover:border-slate-600/60'
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900 dark:text-slate-100">{idx.label}</span>
                <span className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${(idx.available ?? idx.price !== null) ? 'text-slate-600 dark:text-slate-300' : 'text-amber-700 dark:text-amber-400'}`}>
                  {idx.live && <span className="live-glow-dot" aria-hidden="true" />}
                  {idx.live ? 'Live' : (idx.available ?? idx.price !== null) ? 'Delayed' : 'Error'}
                </span>
              </div>
              <div className="mt-2 font-mono text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {idx.price !== null ? idx.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : 'Unavailable'}
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums">
                <span className={up ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                  {idx.changePct !== null ? `${up ? '+' : ''}${idx.changePct.toFixed(2)}%` : idx.error || 'No change data'}
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {new Date(idx.fetchedAt).toLocaleTimeString('en-US', { hour12: false })}
                </span>
              </div>
            </button>
          );
        })}
      </section>

      {/* Chart + Paper Trade Ticket */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 min-w-0 glass-panel rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-3 dark:border-slate-800/80">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {selectedQuote?.label || selectedSymbol} ({selectedSymbol})
                </h3>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                  {selectedQuote?.live && <span className="live-glow-dot" aria-hidden="true" />}
                  {selectedQuote?.live ? 'Live' : (selectedQuote?.available ?? selectedQuote?.price != null) ? 'Delayed' : 'Offline'}
                </span>
              </div>
              <div className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {selectedQuote?.price !== null && selectedQuote?.price !== undefined
                  ? `${selectedQuote.currency} ${selectedQuote.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · Quote time ${new Date(selectedQuote.fetchedAt).toLocaleTimeString('en-US', { hour12: false })}`
                  : selectedQuote?.error || 'Live quote unavailable'}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {(['1d', '5d', '1mo'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setChartRange(r)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-mono font-medium uppercase ${
                    chartRange === r
                      ? 'border-sky-500 bg-sky-600 text-white'
                      : 'border-slate-300 bg-white/80 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {(chartStatus || (chartError && chartPoints.length > 0 && chartPointsKey === `${selectedSymbol}:${chartRange}`)) && (
            <div className="mb-2 flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{chartStatus || chartError}</span>
            </div>
          )}
          <div className="h-64 w-full min-w-0">
            {loadingChart && !(chartPoints.length > 0 && chartPointsKey === `${selectedSymbol}:${chartRange}`) ? (
              <div className="h-full flex flex-col gap-2">
                <div className="flex-1 rounded-xl skeleton-shimmer" />
                {chartStatus && <div className="text-xs text-slate-500 dark:text-slate-400">{chartStatus}</div>}
              </div>
            ) : chartError && !(chartPoints.length > 0 && chartPointsKey === `${selectedSymbol}:${chartRange}`) ? (
              <div className="h-full flex items-center justify-center gap-2 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="h-4 w-4" />
                <span>{chartError}</span>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={256} debounce={50}>
                <AreaChart data={chartPoints} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="stockChartFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.16} vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} minTickGap={24} />
                  <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} width={58} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'rgba(15, 23, 42, 0.92)',
                      borderColor: 'rgba(148, 163, 184, 0.25)',
                      borderRadius: '8px',
                      fontSize: '11px',
                    }}
                    formatter={(val) => [`$${Number(val ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`, selectedSymbol]}
                  />
                  {selectedQuote?.price && (
                    <ReferenceLine y={selectedQuote.price} stroke="#10b981" strokeDasharray="4 4" strokeOpacity={0.75} />
                  )}
                  <Area type="monotone" dataKey="price" stroke="#38bdf8" strokeWidth={2} fill="url(#stockChartFill)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Paper-Only Equity Ticket */}
        <div className="lg:col-span-4 glass-panel rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Paper Stock Order Ticket
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Paper trade only · Simulated cash balance
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
              ${paperState.paperCashUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
          </div>

          <form onSubmit={handlePaperSubmit} className="space-y-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Equity</label>
              <select
                value={selectedQuote?.kind === 'equity' ? selectedQuote.symbol : 'AAPL'}
                onChange={(e) => setSelectedSymbol(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {equities.map((eq) => (
                  <option key={eq.symbol} value={eq.symbol}>
                    {eq.symbol} — {eq.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(['BUY', 'SELL'] as const).map((side) => (
                <button
                  key={side}
                  type="button"
                  onClick={() => setPaperSide(side)}
                  className={`rounded-md py-2 font-semibold ${
                    paperSide === side
                      ? side === 'BUY'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-rose-700 text-white'
                      : 'border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  Paper {side}
                </button>
              ))}
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Shares</label>
              <input
                type="number"
                min="0.01"
                step="any"
                value={paperShares}
                onChange={(e) => setPaperShares(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            {livePaperGuardrail && (
              <div
                className={`rounded-md border px-2.5 py-2 text-[11px] space-y-1 ${
                  livePaperGuardrail.approved
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300'
                    : 'border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>
                    {livePaperGuardrail.approved ? 'Pre-Trade Guardrails Passed' : 'Guardrail Hold'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowRiskControls((v) => !v)}
                    className="underline font-normal text-[10px]"
                  >
                    {showRiskControls ? 'Hide Policy' : 'Policy Limits'}
                  </button>
                </div>
                {!livePaperGuardrail.approved && (
                  <p>{livePaperGuardrail.reasons.join(' ')}</p>
                )}
              </div>
            )}

            {showRiskControls && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-2 text-[11px] dark:border-slate-800 dark:bg-slate-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={riskPolicy.globalKillSwitchActive}
                      onChange={(e) => updateRiskPolicy({ globalKillSwitchActive: e.target.checked })}
                    />
                    Kill Switch Active
                  </label>
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={riskPolicy.allowExtendedHours}
                      onChange={(e) => updateRiskPolicy({ allowExtendedHours: e.target.checked })}
                    />
                    Extended Hours
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[10px] text-slate-500">Max Order ($)</span>
                    <input
                      type="number"
                      min="100"
                      value={riskPolicy.maxSingleOrderUsd}
                      onChange={(e) =>
                        updateRiskPolicy({ maxSingleOrderUsd: Math.max(100, Number(e.target.value) || 1000) })
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-slate-500">Max Position (%)</span>
                    <input
                      type="number"
                      min="5"
                      max="100"
                      value={Math.round(riskPolicy.maxSinglePositionPct * 100)}
                      onChange={(e) =>
                        updateRiskPolicy({
                          maxSinglePositionPct: Math.min(1, Math.max(0.05, (Number(e.target.value) || 25) / 100)),
                        })
                      }
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
                    />
                  </label>
                </div>
              </div>
            )}

            <button
              type="submit"
              className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
            >
              Execute Paper Trade ({paperSide} {selectedQuote?.kind === 'equity' ? selectedQuote.symbol : 'AAPL'})
            </button>
          </form>

          {paperNotice && (
            <div
              className={`rounded-md border px-3 py-2 text-xs ${
                paperNotice.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
              }`}
            >
              {paperNotice.text}
            </div>
          )}

          <div className="border-t border-slate-100 pt-3 space-y-2 text-xs dark:border-slate-800">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Paper Equities Value (Demo)</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                ${holdingsValue.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>
            {Object.entries(paperState.holdings).map(([sym, pos]) => (
              <div key={sym} className="flex justify-between font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums">
                <span>
                  {sym} · {pos.shares} sh (Paper)
                </span>
                <span>Avg ${pos.avgCost.toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Top Movers + Equities / Watchlist Table */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 glass-panel rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Top Movers (Live)</h3>
          <div className="space-y-3 text-xs">
            <div>
              <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400 mb-1.5">
                <TrendingUp className="h-3.5 w-3.5" />
                Top Gainers
              </div>
              {movers.gainers.map((g) => (
                <div key={g.symbol} className="flex justify-between py-1 font-mono tabular-nums">
                  <span>{g.symbol}</span>
                  <span className="text-emerald-700 dark:text-emerald-400">
                    +{(g.changePct ?? 0).toFixed(2)}%
                  </span>
                </div>
              ))}
            </div>
            <div className="border-t border-slate-200/70 pt-3 dark:border-slate-800/80">
              <div className="flex items-center gap-1.5 font-semibold text-rose-600 dark:text-rose-400 mb-1.5">
                <TrendingDown className="h-3.5 w-3.5" />
                Top Losers
              </div>
              {movers.losers.map((l) => (
                <div key={l.symbol} className="flex justify-between py-1 font-mono tabular-nums">
                  <span>{l.symbol}</span>
                  <span className="text-rose-600 dark:text-rose-400">
                    {(l.changePct ?? 0).toFixed(2)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-8 glass-panel rounded-xl overflow-hidden">
          <div className="border-b border-slate-200/70 px-5 py-3.5 dark:border-slate-800/80 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tracked Equities &amp; Custom Watchlist
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Watchlist saved: {paperState.watchlist.length}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="border-b border-slate-200/70 bg-slate-50/70 text-slate-500 dark:border-slate-800/80 dark:bg-slate-950/60 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Watch</th>
                  <th className="px-3 py-2.5 font-medium">Symbol</th>
                  <th className="px-3 py-2.5 font-medium text-right">Last Price</th>
                  <th className="px-3 py-2.5 font-medium text-right">Change %</th>
                  <th className="px-5 py-2.5 font-medium text-right">Quote Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
                {equities.map((eq) => {
                  const watched = paperState.watchlist.includes(eq.symbol);
                  const up = (eq.changePct ?? 0) >= 0;
                  return (
                    <tr
                      key={eq.symbol}
                      onClick={() => setSelectedSymbol(eq.symbol)}
                      className="cursor-pointer hover:bg-slate-50/70 dark:hover:bg-slate-800/35"
                    >
                      <td className="px-5 py-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleWatch(eq.symbol);
                          }}
                          aria-label={`Toggle watchlist for ${eq.symbol}`}
                          className="text-slate-400 hover:text-amber-500"
                        >
                          <Star className={`h-4 w-4 ${watched ? 'fill-amber-400 text-amber-500' : ''}`} />
                        </button>
                      </td>
                      <td className="px-3 py-3 font-semibold text-slate-900 dark:text-slate-100">
                        {eq.symbol} <span className="font-normal text-slate-500 dark:text-slate-400">· {eq.label}</span>
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums">
                        {eq.price !== null ? `$${eq.price.toFixed(2)}` : 'Unavailable'}
                      </td>
                      <td
                        className={`px-3 py-3 text-right font-mono font-medium tabular-nums ${
                          up ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {eq.changePct !== null ? `${up ? '+' : ''}${eq.changePct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {eq.live ? 'Live · ' : (eq.available ?? eq.price !== null) ? 'Delayed · ' : 'Error · '}
                        {new Date(eq.fetchedAt).toLocaleTimeString('en-US', { hour12: false })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* AI Quantitative Strategist & 7-Algorithm Paper Copilot */}
      <StockQuantAdvisorPanel
        quotes={quotes}
        selectedSymbol={selectedQuote?.kind === 'equity' ? selectedQuote.symbol : selectedSymbol}
        onSelectSymbol={(sym) => setSelectedSymbol(sym)}
        paperState={paperState}
        onUpdatePaperState={onUpdatePaperState}
        onRecordError={onRecordError}
      />

      {/* Equity Market Depth Ladder (Simulated around Live Quote) */}
      <OrderBookPanel
        symbol={selectedQuote?.symbol || selectedSymbol}
        midPrice={selectedQuote?.price ?? 100}
        isStock
      />
    </div>
  );
};
