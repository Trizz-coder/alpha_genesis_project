import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiPromise, WsProvider } from '@polkadot/api';
import { web3Accounts, web3Enable, web3FromSource } from '@polkadot/extension-dapp';
import type { InjectedAccountWithMeta } from '@polkadot/extension-inject/types';
import { Plug, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import {
  StockQuoteItem,
  StockPaperTrade,
  StocksPaperState,
  executeStockPaperTrade,
  loadStocksPaperState,
  saveStocksPaperState,
} from '../engine/stocksPaperEngine';
import { validateRpcTunnelUrl } from '../services/AlphaGenesisZoneHop';

const DEFAULT_RPC_ENDPOINT = import.meta.env.VITE_PARACHAIN_WS || 'ws://127.0.0.1:9944';
const ZONE_PAPER_STOCK_FEE_USD = 0;

interface InstrumentState {
  ticker: string;
  assetId: number;
  kind: 'ZoneWrapped' | 'TokenizedEquity';
  oraclePriceUsdc: bigint;
  userBalance: bigint;
  livePriceUsd?: number | null;
  quoteTimestamp?: string | null;
  quoteLive?: boolean;
  paperRegistered?: boolean;
}

interface PoolReserves {
  reserveA: bigint;
  reserveB: bigint;
  lpBalance: bigint;
  exists: boolean;
}

export interface AlphaZoneTerminalProps {
  stockQuotes?: StockQuoteItem[];
  lastStocksFetchedAt?: string | null;
  stocksPaperState?: StocksPaperState;
  onExecuteZoneStockPaperTrade?: (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    price: number;
    feeUsd: number;
  }) => { ok: boolean; message: string; receipt?: StockPaperTrade };
}

export const AlphaZoneTerminal: React.FC<AlphaZoneTerminalProps> = ({
  stockQuotes,
  lastStocksFetchedAt,
  stocksPaperState,
  onExecuteZoneStockPaperTrade,
}) => {
  const [rpcEndpoint, setRpcEndpoint] = useState<string>(DEFAULT_RPC_ENDPOINT);
  const [api, setApi] = useState<ApiPromise | null>(null);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [connectionState, setConnectionState] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>(
    'disconnected'
  );
  const providerRef = useRef<WsProvider | null>(null);
  const apiRef = useRef<ApiPromise | null>(null);

  const [accounts, setAccounts] = useState<InjectedAccountWithMeta[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<InjectedAccountWithMeta | null>(null);
  const [instruments, setInstruments] = useState<InstrumentState[]>([]);
  const [pool, setPool] = useState<PoolReserves>({
    reserveA: 0n,
    reserveB: 0n,
    lpBalance: 0n,
    exists: false,
  });

  // Fallback local stock quotes & paper state if mounted standalone without parent props
  const [localStockQuotes, setLocalStockQuotes] = useState<StockQuoteItem[]>([]);
  const [localStocksFetchedAt, setLocalStocksFetchedAt] = useState<string | null>(null);
  const [localPaperState, setLocalPaperState] = useState<StocksPaperState>(() => loadStocksPaperState());
  const [loadingNvdaQuote, setLoadingNvdaQuote] = useState<boolean>(false);

  const [selectedTicker, setSelectedTicker] = useState<string>('NVDA');
  const [tradeAmount, setTradeAmount] = useState<string>('');
  const [lpDepositAmount, setLpDepositAmount] = useState<string>('');
  const [aiPrompt, setAiPrompt] = useState<string>('');
  const [aiAnalysis, setAiAnalysis] = useState<string>('');
  const [txStatus, setTxStatus] = useState<string>('');
  const [paperFeedback, setPaperFeedback] = useState<{
    ok: boolean;
    text: string;
    receipt?: StockPaperTrade;
  } | null>(null);

  const activeQuotes = stockQuotes && stockQuotes.length > 0 ? stockQuotes : localStockQuotes;
  const activePaperState = stocksPaperState || localPaperState;

  const fetchZoneStockQuotes = useCallback(async () => {
    setLoadingNvdaQuote(true);
    try {
      const resp = await fetch('/api/stocks/quotes?force=0', {
        headers: { Accept: 'application/json' },
      });
      const contentType = resp.headers.get('content-type') || '';
      if (!resp.ok || !contentType.toLowerCase().includes('application/json')) return;
      const data = (await resp.json()) as { fetchedAt?: string; quotes?: StockQuoteItem[] };
      if (Array.isArray(data.quotes)) {
        setLocalStockQuotes(data.quotes);
        setLocalStocksFetchedAt(data.fetchedAt || new Date().toISOString());
      }
    } catch {
      // ignore transient fetch errors
    } finally {
      setLoadingNvdaQuote(false);
    }
  }, []);

  const didFetchLocalQuotesRef = useRef(false);
  useEffect(() => {
    if ((!stockQuotes || stockQuotes.length === 0) && !didFetchLocalQuotesRef.current) {
      didFetchLocalQuotesRef.current = true;
      void fetchZoneStockQuotes();
    }
  }, [stockQuotes, fetchZoneStockQuotes]);

  const nvdaQuote = useMemo(
    () => activeQuotes.find((q) => q.symbol === 'NVDA') || null,
    [activeQuotes]
  );

  const nvdaLivePrice = nvdaQuote?.live && typeof nvdaQuote.price === 'number' && nvdaQuote.price > 0
    ? nvdaQuote.price
    : null;
  const nvdaQuoteTimeIso = nvdaQuote?.fetchedAt || lastStocksFetchedAt || localStocksFetchedAt || null;
  const nvdaQuoteTimeLabel = nvdaQuoteTimeIso
    ? new Date(nvdaQuoteTimeIso).toLocaleTimeString('en-US', { hour12: false })
    : 'Syncing...';

  const nvdaPaperShares = activePaperState.holdings['NVDA']?.shares ?? 0;

  // Registered NVDA zone market instrument merged with any external on-chain instruments
  const displayedInstruments = useMemo<InstrumentState[]>(() => {
    const nvdaInstrument: InstrumentState = {
      ticker: 'NVDA',
      assetId: 201,
      kind: 'TokenizedEquity',
      oraclePriceUsdc: BigInt(Math.round((nvdaLivePrice ?? 0) * 1_000_000)),
      userBalance: BigInt(Math.round(nvdaPaperShares * 1_000_000)),
      livePriceUsd: nvdaLivePrice,
      quoteTimestamp: nvdaQuoteTimeIso,
      quoteLive: Boolean(nvdaQuote?.live && nvdaLivePrice !== null),
      paperRegistered: true,
    };
    const otherChainInstruments = instruments.filter((i) => i.ticker.toUpperCase() !== 'NVDA');
    return [nvdaInstrument, ...otherChainInstruments];
  }, [instruments, nvdaLivePrice, nvdaPaperShares, nvdaQuote?.live, nvdaQuoteTimeIso]);

  const activeInstrument = useMemo(
    () => displayedInstruments.find((i) => i.ticker === selectedTicker) || displayedInstruments[0],
    [displayedInstruments, selectedTicker]
  );

  const disconnectNode = useCallback(async () => {
    try {
      if (apiRef.current) {
        await apiRef.current.disconnect();
        apiRef.current = null;
      } else if (providerRef.current) {
        await providerRef.current.disconnect();
      }
    } catch {
      // ignore cleanup errors
    } finally {
      providerRef.current = null;
      setApi(null);
      setConnectionState('disconnected');
    }
  }, []);

  // 1. Connect to live Parachain node
  const connectNode = useCallback(async () => {
    await disconnectNode();
    setConnecting(true);
    setConnectionState('connecting');
    setTxStatus('');
    const urlCheck = validateRpcTunnelUrl(rpcEndpoint);
    if (!urlCheck.valid) {
      setConnecting(false);
      setConnectionState('error');
      setApi(null);
      setTxStatus(urlCheck.error || 'Invalid Substrate RPC / tunnel URL.');
      return;
    }
    const normalizedWsUrl = urlCheck.cleanUrl
      .replace(/^https:\/\//i, 'wss://')
      .replace(/^http:\/\//i, 'ws://');

    try {
      // autoConnectMs = false prevents infinite background reconnect spam if no local node is running
      const provider = new WsProvider(normalizedWsUrl, false);
      providerRef.current = provider;
      await provider.connect();
      const chainApi = await ApiPromise.create({ provider, throwOnConnect: true });
      apiRef.current = chainApi;
      setApi(chainApi);
      setConnectionState('connected');
      setTxStatus(`Connected to live Substrate RPC (${normalizedWsUrl})`);
    } catch (err) {
      setConnectionState('error');
      setApi(null);
      setTxStatus(
        err instanceof Error
          ? `Node unreachable at ${normalizedWsUrl}: ${err.message}`
          : `Unable to reach Substrate node at ${normalizedWsUrl}.`
      );
    } finally {
      setConnecting(false);
    }
  }, [disconnectNode, rpcEndpoint]);

  useEffect(() => {
    return () => {
      void disconnectNode();
    };
  }, [disconnectNode]);

  // 2. Connect real Substrate wallet extension
  const connectWallet = async () => {
    try {
      const extensions = await web3Enable('Alpha Grid Zone');
      if (extensions.length === 0) {
        setTxStatus('No Polkadot/Substrate wallet extension found in this browser.');
        return;
      }
      const allAccounts = await web3Accounts();
      setAccounts(allAccounts);
      if (allAccounts.length > 0) {
        setSelectedAccount(allAccounts[0]);
        setTxStatus(`Loaded ${allAccounts.length} Polkadot extension account(s).`);
      } else {
        setTxStatus('Polkadot extension authorized, but no accounts are visible.');
      }
    } catch (err) {
      setTxStatus(err instanceof Error ? err.message : 'Failed to connect wallet extension.');
    }
  };

  // 3. Query / subscribe to live on-chain instruments, balances, and AMM pool reserves
  const refreshChainState = useCallback(async () => {
    if (!api) return;
    try {
      const marketQuery = (api.query as Record<string, any>).alphaZoneMarket;
      if (marketQuery?.instruments?.entries) {
        const entries = await marketQuery.instruments.entries();
        const loaded: InstrumentState[] = [];

        for (const [key, value] of entries) {
          if (value?.isSome) {
            const raw = value.unwrap();
            const ticker = String(key.args[0].toHuman() ?? '');
            const assetId = Number(raw.assetId.toString());
            let userBalance = 0n;

            if (selectedAccount && (api.query as Record<string, any>).assets?.account) {
              const acct = await (api.query as Record<string, any>).assets.account(
                assetId,
                selectedAccount.address
              );
              if (acct?.isSome) {
                userBalance = BigInt(acct.unwrap().balance.toString());
              }
            }

            loaded.push({
              ticker,
              assetId,
              kind: raw.kind.toString() as InstrumentState['kind'],
              oraclePriceUsdc: BigInt(raw.oraclePriceUsdc.toString()),
              userBalance,
            });
          }
        }
        setInstruments(loaded);
      } else {
        setInstruments([]);
      }

      const convQuery = (api.query as Record<string, any>).assetConversion;
      if (convQuery?.pools) {
        const poolInfo = await convQuery.pools([
          { parents: 0, interior: 'Here' },
          { parents: 0, interior: { X2: [{ PalletInstance: 50 }, { GeneralIndex: 1 }] } },
        ]);

        if (poolInfo?.isSome) {
          const lpAssetId = Number(poolInfo.unwrap().lpToken.toString());
          let lpBal = 0n;
          if (selectedAccount && (api.query as Record<string, any>).poolAssets?.account) {
            const lpAcct = await (api.query as Record<string, any>).poolAssets.account(
              lpAssetId,
              selectedAccount.address
            );
            if (lpAcct?.isSome) lpBal = BigInt(lpAcct.unwrap().balance.toString());
          }
          setPool((prev) => ({ ...prev, lpBalance: lpBal, exists: true }));
        } else {
          setPool({ reserveA: 0n, reserveB: 0n, lpBalance: 0n, exists: false });
        }
      }
    } catch (err) {
      setTxStatus(err instanceof Error ? `Query failed: ${err.message}` : 'On-chain query failed.');
    }
  }, [api, selectedAccount]);

  useEffect(() => {
    if (!api) return;
    void refreshChainState();
  }, [api, selectedAccount, refreshChainState]);

  // 4. Execute Paper Trade for Stock & Zone Market Execution (never executes on-chain or moves real money)
  const parsedQty = Number(tradeAmount);
  const validQty = Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 0;
  const activeExecutionPrice = useMemo(() => {
    if (selectedTicker === 'NVDA') return nvdaLivePrice;
    if (activeInstrument?.livePriceUsd && activeInstrument.livePriceUsd > 0) {
      return activeInstrument.livePriceUsd;
    }
    const oraclePx = Number(activeInstrument?.oraclePriceUsdc || 0n) / 1_000_000;
    return oraclePx > 0 ? oraclePx : null;
  }, [selectedTicker, nvdaLivePrice, activeInstrument]);

  const estimatedGrossUsd = activeExecutionPrice !== null && validQty > 0
    ? Number((validQty * activeExecutionPrice).toFixed(2))
    : 0;
  const estimatedFeeUsd = ZONE_PAPER_STOCK_FEE_USD;

  const executePaperZoneTrade = (side: 'BUY' | 'SELL') => {
    const qtyNum = Number(tradeAmount);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setPaperFeedback({ ok: false, text: 'Enter a valid positive quantity before confirming.' });
      return;
    }
    if (activeExecutionPrice === null || activeExecutionPrice <= 0) {
      setPaperFeedback({
        ok: false,
        text: `Live quote for ${selectedTicker} is unavailable right now. Try refreshing quotes before placing a paper trade.`,
      });
      return;
    }

    if (onExecuteZoneStockPaperTrade) {
      const res = onExecuteZoneStockPaperTrade({
        symbol: selectedTicker,
        side,
        shares: qtyNum,
        price: activeExecutionPrice,
        feeUsd: ZONE_PAPER_STOCK_FEE_USD,
      });
      setPaperFeedback({
        ok: res.ok,
        text: res.message,
        receipt: res.receipt,
      });
      return;
    }

    const res = executeStockPaperTrade(localPaperState, {
      symbol: selectedTicker,
      side,
      shares: qtyNum,
      price: activeExecutionPrice,
      feeUsd: ZONE_PAPER_STOCK_FEE_USD,
      source: 'Zone Market Paper',
    });
    if (res.ok) {
      setLocalPaperState(res.next);
      saveStocksPaperState(res.next);
    }
    setPaperFeedback({
      ok: res.ok,
      text: res.message,
      receipt: res.receipt,
    });
  };

  // 5. Create Pool or Add Real Liquidity on-chain
  const handleProvideLiquidity = async () => {
    if (!api || !selectedAccount) return;
    try {
      const injector = await web3FromSource(selectedAccount.meta.source);
      const convTx = (api.tx as Record<string, any>).assetConversion;
      if (!convTx) {
        setTxStatus('Connected runtime does not expose pallet_asset_conversion.');
        return;
      }

      const nativeAsset = { parents: 0, interior: 'Here' };
      const usdcAsset = {
        parents: 0,
        interior: { X2: [{ PalletInstance: 50 }, { GeneralIndex: 1 }] },
      };

      if (!pool.exists) {
        setTxStatus('Pool has 0 reserves. Initializing pool on-chain...');
        await convTx
          .createPool(nativeAsset, usdcAsset)
          .signAndSend(
            selectedAccount.address,
            { signer: injector.signer },
            ({ status, dispatchError }: { status: any; dispatchError: any }) => {
              if (dispatchError) {
                setTxStatus(`Reverted: ${dispatchError.toString()}`);
              } else if (status.isInBlock) {
                setTxStatus(`Pool initialized in ${status.asInBlock.toHex()}`);
                void refreshChainState();
              }
            }
          );
        return;
      }

      const depositNum = Number(lpDepositAmount);
      if (!Number.isFinite(depositNum) || depositNum <= 0) {
        setTxStatus('Enter a valid positive liquidity deposit amount.');
        return;
      }

      const amount1 = BigInt(Math.floor(depositNum * 1e12));
      const amount2 = BigInt(Math.floor(depositNum * 3300 * 1e6));

      setTxStatus('Submitting addLiquidity extrinsic...');
      await convTx
        .addLiquidity(
          nativeAsset,
          usdcAsset,
          amount1,
          amount2,
          (amount1 * 99n) / 100n,
          (amount2 * 99n) / 100n,
          selectedAccount.address
        )
        .signAndSend(
          selectedAccount.address,
          { signer: injector.signer },
          ({ status, dispatchError }: { status: any; dispatchError: any }) => {
            if (dispatchError) {
              setTxStatus(`Reverted: ${dispatchError.toString()}`);
            } else if (status.isInBlock) {
              setTxStatus(`Liquidity added in ${status.asInBlock.toHex()}`);
              void refreshChainState();
            }
          }
        );
    } catch (err) {
      setTxStatus(err instanceof Error ? err.message : 'Liquidity operation failed.');
    }
  };

  // 6. Risk & Order Audit grounded strictly in live state
  const runRiskAudit = () => {
    const target = displayedInstruments.find((i) => i.ticker === selectedTicker);
    if (!target) {
      setAiAnalysis('No registered instrument found for selected ticker.');
      return;
    }
    const price = target.livePriceUsd ?? Number(target.oraclePriceUsdc) / 1_000_000;
    const bal = Number(target.userBalance) / 1_000_000;
    const qty = Number(tradeAmount || 0);
    const notional = qty * price;

    setAiAnalysis(
      `[Zone Paper Audit] ${target.ticker} (${target.kind}) | Live Quote: $${price.toFixed(2)} USD | ` +
        `Paper Holdings: ${bal.toFixed(4)} sh | Order Notional: $${notional.toFixed(2)} USD | ` +
        `Pool Status: ${pool.exists ? 'Active' : 'Uninitialized (0 reserves)'}` +
        (aiPrompt.trim() ? ` | Query: ${aiPrompt.trim()}` : '')
    );
  };

  const recentPaperReceipts = activePaperState.trades.filter((t) => t.symbol === selectedTicker).slice(0, 6);

  return (
    <div className="space-y-5">
      {/* Node RPC & Extension Wallet Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Live Polkadot.js Parachain Terminal
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Connect directly to a Substrate WebSocket node via @polkadot/api and Polkadot browser extension
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!selectedAccount ? (
            <button
              type="button"
              onClick={connectWallet}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap"
            >
              <Wallet className="h-3.5 w-3.5" />
              Connect Extension Wallet
            </button>
          ) : (
            <select
              value={selectedAccount.address}
              onChange={(e) => {
                const found = accounts.find((a) => a.address === e.target.value) || null;
                setSelectedAccount(found);
              }}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {accounts.map((acc) => (
                <option key={acc.address} value={acc.address}>
                  {acc.meta.name || 'Account'} ({acc.address.slice(0, 6)}...{acc.address.slice(-4)})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* RPC Endpoint Connection Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={rpcEndpoint}
          onChange={(e) => setRpcEndpoint(e.target.value)}
          placeholder="ws://127.0.0.1:9944"
          className="flex-1 min-w-[220px] rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />
        {connectionState === 'connected' ? (
          <>
            <button
              type="button"
              onClick={() => void refreshChainState()}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Chain
            </button>
            <button
              type="button"
              onClick={() => void disconnectNode()}
              className="rounded-md border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300 whitespace-nowrap"
            >
              Disconnect
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={connecting}
            onClick={() => void connectNode()}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap"
          >
            <Plug className="h-3.5 w-3.5" />
            {connecting ? 'Connecting...' : 'Connect RPC'}
          </button>
        )}
      </div>

      {/* Registered Zone Market Instruments & On-Chain Assets */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            Zone Market Assets &amp; Equities ({displayedInstruments.length})
          </span>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            RPC: {connectionState} · Paper quote feed: {nvdaQuote?.live ? 'live' : loadingNvdaQuote ? 'syncing' : 'offline'}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {displayedInstruments.map((inst) => {
            const displayPrice = inst.livePriceUsd ?? Number(inst.oraclePriceUsdc) / 1_000_000;
            const quoteTimeStr = inst.quoteTimestamp
              ? new Date(inst.quoteTimestamp).toLocaleTimeString('en-US', { hour12: false })
              : null;
            return (
              <button
                key={inst.ticker}
                type="button"
                onClick={() => setSelectedTicker(inst.ticker)}
                className={`rounded-md border p-3 text-left transition-colors ${
                  selectedTicker === inst.ticker
                    ? 'border-sky-600 bg-sky-50/70 dark:border-sky-500 dark:bg-sky-950/30'
                    : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-xs text-slate-900 dark:text-slate-100">
                    {inst.ticker}
                  </span>
                  {inst.paperRegistered && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:bg-amber-950/70 dark:text-amber-300">
                      Paper
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {inst.paperRegistered ? 'NVIDIA Corp. · Zone Instrument' : inst.kind}
                </div>
                <div className="mt-1 font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {displayPrice > 0 ? `$${displayPrice.toFixed(2)}` : 'Quote unavailable'}
                </div>
                {quoteTimeStr && (
                  <div className="mt-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                    Last quote: {quoteTimeStr}
                  </div>
                )}
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Bal: {(Number(inst.userBalance) / 1_000_000).toFixed(4)} sh (Paper)
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Stock & Zone Market Execution */}
      <section className="rounded-md border border-slate-200 p-4 space-y-3 text-xs dark:border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            Stock &amp; Zone Market Execution ({selectedTicker})
          </div>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Paper cash: ${activePaperState.paperCashUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
          </span>
        </div>

        <div className="rounded border border-sky-200 bg-sky-50/70 px-3 py-2 text-[11px] text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
          Paper trading only — real stocks cannot be bought or sold in this app, that needs a licensed broker. Orders fill against your simulated ledger at the live quote and never attempt on-chain execution or move real money.
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-700 border border-slate-200 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 tabular-nums">
          <span>
            Live {selectedTicker} quote:{' '}
            <strong className="text-emerald-600 dark:text-emerald-400">
              {activeExecutionPrice !== null ? `$${activeExecutionPrice.toFixed(2)}` : 'Unavailable'}
            </strong>
          </span>
          <span>Last quote: {nvdaQuoteTimeLabel}</span>
          <span>Paper held: {nvdaPaperShares.toFixed(4)} sh</span>
        </div>

        <input
          type="number"
          min="0.01"
          step="any"
          placeholder="Quantity (e.g. 1.5)"
          value={tradeAmount}
          onChange={(e) => setTradeAmount(e.target.value)}
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />

        {/* Fee & order summary shown before confirming */}
        <div className="grid grid-cols-3 gap-2 rounded bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-600 border border-slate-200 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 tabular-nums">
          <div>
            <div className="text-[10px] text-slate-500">Fill Price</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {activeExecutionPrice !== null ? `$${activeExecutionPrice.toFixed(2)}` : '—'}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Paper Fee (0%)</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              ${estimatedFeeUsd.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Est. Total</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              ${estimatedGrossUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={activeExecutionPrice === null}
            onClick={() => executePaperZoneTrade('BUY')}
            className="rounded-md bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            Buy {selectedTicker}
          </button>
          <button
            type="button"
            disabled={activeExecutionPrice === null}
            onClick={() => executePaperZoneTrade('SELL')}
            className="rounded-md bg-rose-600 py-2 font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
          >
            Sell {selectedTicker}
          </button>
        </div>

        {paperFeedback && (
          <div
            className={`rounded-md border px-3 py-2.5 font-mono text-[11px] space-y-1 ${
              paperFeedback.ok
                ? 'border-emerald-200 bg-emerald-50/80 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-rose-200 bg-rose-50/80 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
            }`}
          >
            <div className="font-semibold">
              {paperFeedback.receipt ? `${paperFeedback.receipt.mode} receipt · ${paperFeedback.receipt.id}` : paperFeedback.ok ? 'Paper trade' : 'Order rejected'}
            </div>
            <div>{paperFeedback.text}</div>
          </div>
        )}

        {recentPaperReceipts.length > 0 && (
          <div className="border-t border-slate-200 pt-2.5 space-y-1.5 dark:border-slate-800">
            <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
              Paper Trade History ({recentPaperReceipts.length})
            </div>
            <div className="space-y-1">
              {recentPaperReceipts.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 border border-slate-200/80 dark:border-slate-800 dark:bg-slate-950/50 dark:text-slate-300 tabular-nums"
                >
                  <span>
                    <strong className="text-sky-700 dark:text-sky-400">{r.mode}</strong> · {r.side} {r.shares} {r.symbol} @ ${r.price.toFixed(2)}
                  </span>
                  <span>
                    Fee: ${(r.feeUsd ?? 0).toFixed(2)} · Total: ${r.totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })} · {r.timestamp}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Live AMM Pool Liquidity */}
      <section className="rounded-md border border-slate-200 p-4 space-y-3 text-xs dark:border-slate-800">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            pallet_asset_conversion Pool Liquidity
          </span>
          <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            Your LP: {pool.lpBalance.toString()} shares
          </span>
        </div>
        <div className="rounded bg-slate-50 p-2.5 font-mono text-slate-700 border border-slate-200 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
          {pool.exists
            ? `Reserve A: ${pool.reserveA.toString()} | Reserve B: ${pool.reserveB.toString()}`
            : 'Pool uninitialized (0 reserves on-chain)'}
        </div>
        <div className="flex gap-2">
          <input
            type="number"
            placeholder="Deposit amount"
            value={lpDepositAmount}
            onChange={(e) => setLpDepositAmount(e.target.value)}
            className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={!api || !selectedAccount}
            onClick={() => void handleProvideLiquidity()}
            className="rounded-md bg-slate-900 px-3.5 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
          >
            {pool.exists ? 'Deposit Liquidity' : 'Initialize Pool'}
          </button>
        </div>
      </section>

      {/* On-Chain Position & Spread Audit */}
      <section className="rounded-md border border-slate-200 p-4 space-y-3 text-xs dark:border-slate-800">
        <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
          <ShieldCheck className="h-4 w-4 text-sky-600 dark:text-sky-400" />
          <span>On-Chain Order &amp; Risk Check</span>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            placeholder="Check position sizing, oracle spread, or pool status..."
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={runRiskAudit}
            className="rounded-md bg-sky-600 px-3.5 py-2 font-semibold text-white hover:bg-sky-700 whitespace-nowrap"
          >
            Analyze
          </button>
        </div>
        {aiAnalysis && (
          <p className="rounded border border-slate-200 bg-slate-50 p-2.5 font-mono text-sky-700 dark:border-slate-800 dark:bg-slate-950 dark:text-sky-300">
            {aiAnalysis}
          </p>
        )}
      </section>

      {txStatus && (
        <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 font-mono text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
          {txStatus}
        </div>
      )}
    </div>
  );
};
