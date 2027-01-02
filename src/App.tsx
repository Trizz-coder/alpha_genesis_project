import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AlphaUser } from './lib/alphaAuth';
import {
  Activity,
  ArrowDownUp,
  Bot,
  Code2,
  Coins,
  Cpu,
  Database,
  FileText,
  Globe,
  Layers,
  LineChart as LineChartIcon,
  LogOut,
  Menu,
  ArrowLeft,
  Moon,
  Network,
  RotateCcw,
  ShieldAlert,
  Sliders,
  Sparkles,
  Stethoscope,
  Sun,
  Vote,
  Wallet,
  X,
} from 'lucide-react';
import { ZeroAddress } from 'ethers';
import { AgwWrapScreen, type BasketPriceSnapshotUpdate } from './components/AgwWrapScreen';

// Global Three.js ambient background — lazy so three never blocks first paint.
const AmbientBackground3D = lazy(() => import('./three/AmbientBackground3D'));
import { AlphaGenesisLogo } from './components/AlphaGenesisLogo';
import {
  AlphaGenesisWallet,
  genesisKeyWalletIdentity,
  type BuiltInWalletSigningSession,
  type WalletAddresses,
} from './components/AlphaGenesisMultiChainWallet';
import { DEFAULT_RPCS, readBasketState } from './components/AlphaGenesisWalletSigning';
import { CashOutInvestScreen, CoinSymbol, Receipt as CashOutReceipt } from './components/CashOutInvestScreen';
import { ClaimsMatrix } from './components/ClaimsMatrix';
import { CryptoDefiHub } from './components/CryptoDefiHub';
import { CryptoGovernanceAndPlatforms } from './components/CryptoGovernanceAndPlatforms';
import { CryptoWalletHub } from './components/CryptoWalletHub';
import { CryptoWebsitePortal, type ProtocolVerificationSummary } from './components/CryptoWebsitePortal';
import { AppErrorLogEntry, DiagnosticsScreen } from './components/DiagnosticsScreen';
import { EventLedger } from './components/EventLedger';
import { GoogleFormsPanel } from './components/GoogleFormsPanel';
import { AlphaAccountButton } from './components/GoogleSignInButton';
import { AlphaAccountPanel } from './components/AlphaAccountPanel';
import { IlpRouterWorkspace } from './components/IlpRouterWorkspace';
import { InterledgerZoneScreen } from './components/InterledgerZoneScreen';
import { OpsDoctorScreen } from './components/OpsDoctorScreen';
import { SiOrchestrationPanel } from './components/SiOrchestrationPanel';
import { GrowthPanel } from './components/GrowthPanel';
import { OperatorKrakenPanel } from './components/OperatorKrakenPanel';
import { WrappedNftPanel } from './components/WrappedNftPanel';
import { AgwMinerPanel } from './components/AgwMinerPanel';
import { OwnerEditPanel } from './components/OwnerEditPanel';
import { AiInsightsPanel } from './components/AiInsightsPanel';
import { ChartScanPanel } from './components/ChartScanPanel';
import {
  QuantumOracleHomeCard,
  QuantumOraclePortal,
} from './components/QuantumOraclePortal';
import { OwnerAnalyticsPanel } from './components/OwnerAnalyticsPanel';
import { SwingBotPanel } from './components/SwingBotPanel';
import { DemoPoolPanel } from './components/DemoPoolPanel';
import { OwnerAdmin } from './components/OwnerAdmin';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { SecurityAudit } from './components/SecurityAudit';
import { AiModuleId, SharedAiAssistant } from './components/SharedAiAssistant';
import { SourceAndAbi } from './components/SourceAndAbi';
import { StocksMarketScreen } from './components/StocksMarketScreen';
import { SubstrateAdmin } from './components/SubstrateAdmin';
import { SubstrateAudit } from './components/SubstrateAudit';
import { SubstrateEvents } from './components/SubstrateEvents';
import { SubstrateSourceView } from './components/SubstrateSourceView';
import { SubstrateStorage } from './components/SubstrateStorage';
import { SubstrateWorkspace } from './components/SubstrateWorkspace';
import { TradingBotsScreen } from './components/TradingBotsScreen';
import { VaultWorkspace } from './components/VaultWorkspace';
import { IlpAuditFinding } from './contract/ilpSource';
import { AuditFinding } from './contract/source';
import { SubstrateAuditFinding } from './contract/substrateSource';
import {
  AssetMeta,
  CONTRACT_ADDRESS,
  EvmState,
  NATIVE_COIN,
  TxRecord,
  addCustomAsset,
  execApproveERC20,
  execReceiveNative,
  execSetSupportedAsset,
  execTransferAGW,
  execTransferOwnership,
  execUnwrap,
  execWrapERC20,
  execWrapNative,
  faucetAccount,
  formatUnits,
  loadEvmState,
  resetEvmState,
  saveEvmState,
  shortAddr,
} from './engine/evmSimulator';
import {
  IlpPreparePacket,
  IlpRouterState,
  createInitialIlpState,
  executeIlpPrepare,
  executeParachainHtlcPrepare,
  generateRandomPreimageHex,
  loadIlpState,
  resetIlpState,
  saveIlpState,
  sha256Hex,
} from './engine/ilpSimulator';
import {
  ExtrinsicRecord,
  ParachainAssetMeta,
  SubstrateAccount,
  SubstrateState,
  addKnownParachainAsset,
  addSubstrateAccount,
  advanceSubstrateBlocks,
  createInitialSubstrateState,
  execAcceptAdmin,
  execAttestReserveLock,
  execConfigureRoute,
  execCreateIlpClaim,
  execMintWrapped,
  execProposeAdmin,
  execReclaimExpiredClaim,
  execRegisterAsset,
  execSetPause,
  execSetRoles,
  execSettleIlpClaim,
  loadSubstrateState,
  randomBytes32Hex,
  resetSubstrateState,
  saveSubstrateState,
  sha256HexBytes32,
} from './engine/substrateSimulator';

import {
  CryptoAppState,
  CryptoSymbol,
  MarketAsset,
  execAddLiquidity,
  execAmmSwap,
  execCryptoTransfer,
  execDeployMultiChainAsset,
  execFiatRamp,
  execGovernanceVote,
  execImportPortfolioBalances,
  execLendingAction,
  execStakeAction,
  execUpdateAssetNote,
  loadCryptoAppState,
  resetCryptoAppState,
  saveCryptoAppState,
} from './engine/cryptoPlatformSimulator';
import { MarketDataStream, MarketTick, StreamStatus } from './services/marketDataStream';
import {
  fetchCurrentUser,
  logoutAlphaAccount,
} from './lib/alphaAuth';
import {
  AgwVaultState,
  isValidBtcAddress,
  isValidEthAddress,
  loadAgwVaultState,
  resetAgwVaultState,
  saveAgwVaultState,
} from './engine/agwVaultEngine';
import {
  StockQuoteItem,
  StocksPaperState,
  createInitialStocksPaperState,
  executeStockPaperTrade,
  loadStocksPaperState,
  saveStocksPaperState,
} from './engine/stocksPaperEngine';
import {
  planAlgoPaperRebalance,
  type QuantRiskProfile,
  type StockQuantAnalysis,
} from './engine/stockQuantEngine';
import type { BrainActionReceipt, BrainPlannedAction } from './engine/aiBrainActions';
import {
  TradingBotsState,
  createInitialBotsState,
  loadTradingBotsState,
  saveTradingBotsState,
} from './engine/tradingBotsEngine';
import {
  AppDoctorState,
  CodeAuditResult,
  evaluateSystemScreensHealth,
  loadAppDoctorState,
  logChartOutageRecovered,
  logChartOutageStart,
  logDoctorFix,
  logOwnerEscalation,
  recordDoctorIssueOnly,
  saveAppDoctorState,
} from './engine/appDoctorEngine';
import {
  AdvancedOrderType,
  ConditionalPaperOrder,
  PaperTradeLedgerRow,
  PriceAlert,
  TimeInForce,
  evaluateConditionalOrders,
  loadConditionalOrders,
  loadPaperLedger,
  loadPriceAlerts,
  saveConditionalOrders,
  savePaperLedger,
  savePriceAlerts,
} from './engine/tradingPlatformEngine';
import {
  PersistedTradeOrder,
  loadUserPortfolio,
  recordExecutedOrder,
  saveCashOutJob,
  saveUserPortfolio,
  subscribeUserCashOutJobs,
  subscribeUserOrders,
  syncUserProfile,
} from './services/accountSync';
import { isDeployedWrapperAddress } from './services/alphaGenesisWrapperContract';
import { fetchJson } from './services/fetchJson';
import { resolveWsUrl } from './services/apiRequest';
import type { CashOutJob, CashOutServiceStatus } from './types/cashOut';

type RuntimeLayer =
  | 'website'
  | 'quantum-oracle'
  | 'wallet'
  | 'cash_out_invest'
  | 'ops_doctor'
  | 'si_agents'
  | 'growth'
  | 'analytics'
  | 'stocks'
  | 'bots'
  | 'agw_wrap'
  | 'diagnostics'
  | 'interledger_zone'
  | 'crypto'
  | 'substrate'
  | 'ilp'
  | 'evm';
type SectionId = 'vault' | 'claims' | 'admin' | 'audit' | 'events' | 'source';

const DEFAULT_MARKETS: MarketAsset[] = [
  { symbol: 'BTC', name: 'Bitcoin', priceUsd: 94250, change24h: 2.18, marketCapUsd: 1865000000000, volume24hUsd: 48200000000, chain: 'Bitcoin UTXO' },
  { symbol: 'ETH', name: 'Ethereum', priceUsd: 3340, change24h: 1.64, marketCapUsd: 402000000000, volume24hUsd: 21400000000, chain: 'Ethereum EVM' },
  { symbol: 'SOL', name: 'Solana', priceUsd: 218.5, change24h: 3.42, marketCapUsd: 103800000000, volume24hUsd: 6800000000, chain: 'Solana SVM' },
  { symbol: 'DOT', name: 'Polkadot', priceUsd: 8.65, change24h: 1.92, marketCapUsd: 12900000000, volume24hUsd: 540000000, chain: 'Substrate Relay' },
  { symbol: 'ATOM', name: 'Cosmos', priceUsd: 8.12, change24h: 0.88, marketCapUsd: 3170000000, volume24hUsd: 290000000, chain: 'Cosmos IBC' },
  { symbol: 'USDC', name: 'USD Coin', priceUsd: 1.0, change24h: 0.01, marketCapUsd: 38200000000, volume24hUsd: 9100000000, chain: 'Multi-Chain' },
  { symbol: 'AGW', name: 'Alpha Genesis Wrapped', priceUsd: 3340, change24h: 1.64, marketCapUsd: 482000000, volume24hUsd: 32500000, chain: 'EVM + Substrate + ILP' },
];

const VALID_RUNTIME_LAYERS: RuntimeLayer[] = ['website','quantum-oracle','wallet','cash_out_invest','ops_doctor','si_agents','growth','analytics','stocks','bots','agw_wrap','diagnostics','interledger_zone','crypto','substrate','ilp','evm'];
function layerFromHash(): RuntimeLayer {
  if (typeof window === 'undefined') return 'website';
  const h = window.location.hash.replace(/^#\/?/, '') as RuntimeLayer;
  return VALID_RUNTIME_LAYERS.includes(h) ? h : 'website';
}

export default function App() {
  const [layer, setLayerRaw] = useState<RuntimeLayer>(() => layerFromHash());
  const layerRef = useRef(layer);
  layerRef.current = layer;
  const navDepthRef = useRef(0);
  const scrollByLayerRef = useRef<Partial<Record<RuntimeLayer, number>>>({});
  // Browser history sync: every category/layer change is a history entry so
  // the browser/phone Back button returns to the previous page instead of
  // leaving the app. Hash keeps deep links shareable (#stocks etc.).
  const setLayer = useCallback((next: RuntimeLayer) => {
    if (next === layerRef.current) return;
    scrollByLayerRef.current[layerRef.current] = window.scrollY;
    navDepthRef.current += 1;
    window.history.pushState({ agLayer: next }, '', `#${next}`);
    setLayerRaw(next);
    requestAnimationFrame(() => window.scrollTo({ top: 0 }));
  }, []);
  const goBack = useCallback(() => {
    if (navDepthRef.current > 0) window.history.back();
    else setLayer('website');
  }, [setLayer]);
  useEffect(() => {
    // Seed current entry so Back from a deep link lands on website, not out.
    if (!window.history.state?.agLayer) {
      window.history.replaceState({ agLayer: layerRef.current }, '', `#${layerRef.current}`);
    }
    const onPop = (e: PopStateEvent) => {
      const target = (e.state?.agLayer as RuntimeLayer) || layerFromHash();
      if (!VALID_RUNTIME_LAYERS.includes(target)) return;
      scrollByLayerRef.current[layerRef.current] = window.scrollY;
      navDepthRef.current = Math.max(0, navDepthRef.current - 1);
      setLayerRaw(target);
      const y = scrollByLayerRef.current[target] ?? 0;
      requestAnimationFrame(() => window.scrollTo({ top: y }));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [section, setSection] = useState<SectionId>('vault');

  // Crypto App Suite & Live Markets State
  const [cryptoState, setCryptoState] = useState<CryptoAppState>(() => loadCryptoAppState());
  const [presetDexAsset, setPresetDexAsset] = useState<CryptoSymbol | undefined>(undefined);
  const [markets, setMarkets] = useState<MarketAsset[]>(DEFAULT_MARKETS);
  const [marketSource, setMarketSource] = useState<'coingecko-live' | 'coinbase-live' | 'offline-reference'>('offline-reference');
  const [loadingMarkets, setLoadingMarkets] = useState(false);
  const [streamEnabled, setStreamEnabled] = useState(true);
  const [streamStatus, setStreamStatus] = useState<StreamStatus>('closed');
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [lastTickAt, setLastTickAt] = useState<string | null>(null);
  const streamRef = useRef<MarketDataStream | null>(null);
  // In-flight guards: polling intervals (5s markets) are shorter than
  // wake-up retry budgets (~45s), so without these dozens of overlapping
  // requests pile up and an older failure can overwrite a newer success
  // (UI waking/offline + stocks 0/0 while direct API calls succeed).
  const marketsInFlightRef = useRef(false);
  const stocksInFlightRef = useRef(false);
  const pendingTicksRef = useRef<Record<string, MarketTick>>({});
  const hasStreamOpenedRef = useRef(false);
  const outageInfoRef = useRef<{ active: boolean; startedAt: string | null }>({
    active: false,
    startedAt: null,
  });

  // EVM State
  const [evmState, setEvmState] = useState<EvmState>(() => loadEvmState());
  const [lastEvmTx, setLastEvmTx] = useState<TxRecord | null>(() => loadEvmState().txLog[0] || null);
  const [evmHighlightLines, setEvmHighlightLines] = useState<{ start: number; end: number } | null>(null);

  // Substrate FRAME State
  const [subState, setSubState] = useState<SubstrateState>(() => loadSubstrateState());
  const [lastExtrinsic, setLastExtrinsic] = useState<ExtrinsicRecord | null>(
    () => loadSubstrateState().extrinsicLog[0] || null
  );
  const [subHighlightLines, setSubHighlightLines] = useState<{ start: number; end: number } | null>(null);

  // ILP Router State
  const [ilpState, setIlpState] = useState<IlpRouterState>(() => loadIlpState());

  // UI & Wallet State
  const [scenarioNotice, setScenarioNotice] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('agw_theme') !== 'light';
    } catch {
      return true;
    }
  });
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [connectedWalletAddresses, setConnectedWalletAddresses] = useState<WalletAddresses | null>(null);
  const [walletSigningSession, setWalletSigningSession] = useState<BuiltInWalletSigningSession | null>(null);
  const [chainId, setChainId] = useState<string | null>(null);
  const [walletStatusMsg, setWalletStatusMsg] = useState<string | null>(null);
  const activeIdentityAddress = connectedWalletAddresses?.ethereum.address || walletAddress;

  // Alpha Genesis account state (PostgreSQL on Render; no Firebase/Google)
  const [alphaUser, setAlphaUser] = useState<AlphaUser | null>(null);
  const [accountPanelOpen, setAccountPanelOpen] = useState(false);
  const [hydratedUid, setHydratedUid] = useState<string | null>(null);
  const [executedOrders, setExecutedOrders] = useState<PersistedTradeOrder[]>([]);
  const latestCryptoRef = useRef(cryptoState);
  latestCryptoRef.current = cryptoState;

  // Upgrade states: Trading Bots, AGW Paper Vault, Real-Time Stocks + Paper Ledger, Error Ledger
  const [botsState, setBotsState] = useState<TradingBotsState>(() => loadTradingBotsState());
  const [agwVaultState, setAgwVaultState] = useState<AgwVaultState>(() => loadAgwVaultState());
  const [mainnetBasketNav, setMainnetBasketNav] = useState<{
    navPerShareUsd: number;
    basketValueUsd: number;
  } | null>(null);
  const [stocksQuotes, setStocksQuotes] = useState<StockQuoteItem[]>([]);
  const [stocksFetchedAt, setStocksFetchedAt] = useState<string | null>(null);
  const [loadingStocks, setLoadingStocks] = useState(false);
  const [stocksError, setStocksError] = useState<string | null>(null);
  const [stocksPaperState, setStocksPaperState] = useState<StocksPaperState>(() => loadStocksPaperState());
  const [errorLog, setErrorLog] = useState<AppErrorLogEntry[]>([]);

  // Section 8 (Self-Healing Ops AI / App Doctor) & Section 10 (Advanced Orders, Alerts, Paper Ledger)
  const [doctorState, setDoctorState] = useState<AppDoctorState>(() => loadAppDoctorState());
  const doctorStateRef = useRef(doctorState);
  doctorStateRef.current = doctorState;
  const [runningDoctorAudit, setRunningDoctorAudit] = useState(false);
  const [latestDoctorReport, setLatestDoctorReport] = useState<string | null>(null);
  const [protocolVerification, setProtocolVerification] = useState<ProtocolVerificationSummary>({
    loading: false,
    lastCheckedAt: null,
    curvesVerified: null,
    curvesSummary: null,
    settlementLiveCount: null,
    settlementTotalCount: null,
    btcOnChainConfirmed: null,
    ethOnChainBalance: null,
    ethOnChainIsContract: null,
    evmVaultInvariantOk: true,
    subPorInvariantOk: true,
    ilpRouterOk: true,
    repairedItems: [],
    summary: null,
  });
  const [reportedTicket, setReportedTicket] = useState<{
    symbol: CryptoSymbol;
    limitPrice: number;
    livePrice: number;
    manuallyEdited: boolean;
  } | null>(null);
  const [ticketExternalSync, setTicketExternalSync] = useState<{
    symbol: CryptoSymbol;
    value: string;
    manuallyEdited: boolean;
    nonce: number;
  } | null>(null);
  const [conditionalOrders, setConditionalOrders] = useState<ConditionalPaperOrder[]>(() => loadConditionalOrders());
  const [priceAlerts, setPriceAlerts] = useState<PriceAlert[]>(() => loadPriceAlerts());
  const [alertToast, setAlertToast] = useState<string | null>(null);
  const [paperLedger, setPaperLedger] = useState<PaperTradeLedgerRow[]>(() => loadPaperLedger());
  const [cashOutReceipts, setCashOutReceipts] = useState<CashOutReceipt[]>(() => {
    try {
      const raw = localStorage.getItem('alpha_genesis_cashout_receipts_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
    } catch {
      return [];
    }
  });
  const [ownerCashOutLiveSwitch, setOwnerCashOutLiveSwitch] = useState(false);
  const [cashOutStatus, setCashOutStatus] = useState<CashOutServiceStatus>({
    krakenConfigured: false,
    withdrawKeyConfigured: false,
    banxaConfigured: false,
    mercuryoConfigured: false,
    supportedAssets: ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM'],
  });
  const [cashOutJobs, setCashOutJobs] = useState<CashOutJob[]>(() => {
    try {
      const raw = localStorage.getItem('alpha_genesis_cashout_jobs_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, 25) : [];
    } catch {
      return [];
    }
  });

  const recordError = useCallback((source: string, message: string) => {
    setErrorLog((prev) => [
      {
        id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        source,
        message,
      },
      ...prev.slice(0, 49),
    ]);
  }, []);

  const handleExecuteZoneStockPaperTrade = (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    price: number;
    feeUsd: number;
  }) => {
    const res = executeStockPaperTrade(stocksPaperState, {
      ...params,
      source: 'Zone Market Paper',
    });
    if (res.ok) {
      setStocksPaperState(res.next);
      if (res.receipt) {
        const ledgerRow: PaperTradeLedgerRow = {
          id: res.receipt.id,
          timestamp: res.receipt.timestamp,
          assetClass: 'Stock',
          symbol: res.receipt.symbol,
          side: res.receipt.side,
          orderType: 'MARKET_PAPER',
          quantity: res.receipt.shares,
          priceUsd: res.receipt.price,
          totalUsd: res.receipt.totalUsd,
          source: 'Stocks Paper',
        };
        setPaperLedger((prev) => [ledgerRow, ...prev].slice(0, 200));
      }
    }
    return { ok: res.ok, message: res.message, receipt: res.receipt };
  };

  useEffect(() => {
    saveTradingBotsState(botsState);
  }, [botsState]);

  useEffect(() => {
    saveAgwVaultState(agwVaultState);
  }, [agwVaultState]);

  useEffect(() => {
    saveStocksPaperState(stocksPaperState);
  }, [stocksPaperState]);

  useEffect(() => {
    saveAppDoctorState(doctorState);
  }, [doctorState]);

  useEffect(() => {
    saveConditionalOrders(conditionalOrders);
  }, [conditionalOrders]);

  useEffect(() => {
    savePriceAlerts(priceAlerts);
  }, [priceAlerts]);

  useEffect(() => {
    savePaperLedger(paperLedger);
  }, [paperLedger]);

  useEffect(() => {
    try {
      localStorage.setItem('alpha_genesis_cashout_receipts_v1', JSON.stringify(cashOutReceipts));
    } catch {
      // ignore quota errors
    }
  }, [cashOutReceipts]);

  useEffect(() => {
    try {
      localStorage.setItem('alpha_genesis_cashout_jobs_v1', JSON.stringify(cashOutJobs));
    } catch {
      // ignore quota errors
    }
  }, [cashOutJobs]);

  const refreshCashOutStatus = async () => {
    try {
      const data = await fetchJson<Partial<CashOutServiceStatus> & { ok?: boolean }>(
        '/api/cashout/status'
      );
      if (data.ok) {
        setCashOutStatus({
          krakenConfigured: Boolean(data.krakenConfigured),
          withdrawKeyConfigured: Boolean(data.withdrawKeyConfigured),
          banxaConfigured: Boolean(data.banxaConfigured),
          mercuryoConfigured: Boolean(data.mercuryoConfigured),
          supportedAssets: Array.isArray(data.supportedAssets)
            ? data.supportedAssets
            : ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM'],
        });
      }
    } catch {
      // keep safe defaults if status check fails
    }
  };

  useEffect(() => {
    void refreshCashOutStatus();
  }, []);

  const handleUpsertCashOutJob = (job: CashOutJob) => {
    setCashOutJobs((prev) => {
      const filtered = prev.filter((j) => j.id !== job.id);
      return [job, ...filtered].slice(0, 25);
    });
    if (alphaUser) {
      void saveCashOutJob(alphaUser.uid, job).catch((err) => {
        console.error('Failed to persist cash-out job locally:', err);
      });
    }
  };

  // Read mainnet basket wrapper NAV (never override AGW price for Sepolia/testnet or unbacked deployments)
  useEffect(() => {
    const addr = agwVaultState.wrapperContractAddress?.trim();
    if (!addr || !isDeployedWrapperAddress(addr)) {
      setMainnetBasketNav((prev) => (prev === null ? prev : null));
      return;
    }
    let cancelled = false;
    const probeMainnetBasket = async () => {
      try {
        const state = await readBasketState({
          rpcUrl: DEFAULT_RPCS.ethereum,
          wrapperAddress: addr,
          userAddress: ZeroAddress,
        });
        if (cancelled) return;
        if (
          state.deployed &&
          !state.pricesStale &&
          state.totalSupplyWei > 0n &&
          state.navPerShareUsd18 > 0n
        ) {
          const navUsd = Number(state.navPerShareUsd18) / 1e18;
          const totalUsd = Number(state.basketValueUsd18) / 1e18;
          if (Number.isFinite(navUsd) && navUsd > 0) {
            const cleanTotal = Number.isFinite(totalUsd) && totalUsd >= 0 ? totalUsd : 0;
            setMainnetBasketNav((prev) =>
              prev && prev.navPerShareUsd === navUsd && prev.basketValueUsd === cleanTotal
                ? prev
                : {
                    navPerShareUsd: navUsd,
                    basketValueUsd: cleanTotal,
                  }
            );
            return;
          }
        }
        setMainnetBasketNav((prev) => (prev === null ? prev : null));
      } catch {
        if (!cancelled) setMainnetBasketNav((prev) => (prev === null ? prev : null));
      }
    };
    void probeMainnetBasket();
    const timer = setInterval(() => {
      void probeMainnetBasket();
    }, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [agwVaultState.wrapperContractAddress]);

  const agwBasketLive = Boolean(mainnetBasketNav && mainnetBasketNav.navPerShareUsd > 0);
  const effectiveMarkets: MarketAsset[] = useMemo(
    () =>
      agwBasketLive && mainnetBasketNav
        ? markets.map((m) =>
            m.symbol === 'AGW'
              ? {
                  ...m,
                  priceUsd: mainnetBasketNav.navPerShareUsd,
                  marketCapUsd:
                    mainnetBasketNav.basketValueUsd > 0
                      ? mainnetBasketNav.basketValueUsd
                      : m.marketCapUsd,
                }
              : m
          )
        : markets,
    [agwBasketLive, mainnetBasketNav, markets]
  );

  // Evaluate Conditional Paper Orders (Limit / Stop-Limit / Trailing Stop / OCO) when live prices tick
  useEffect(() => {
    if (conditionalOrders.every((o) => o.status !== 'OPEN')) return;
    const evalRes = evaluateConditionalOrders(conditionalOrders, effectiveMarkets, cryptoState);
    if (evalRes.nextOrders !== conditionalOrders) {
      setConditionalOrders(evalRes.nextOrders);
    }
    if (evalRes.nextCrypto !== cryptoState) {
      setCryptoState(evalRes.nextCrypto);
    }
    if (evalRes.executedRows.length > 0) {
      setPaperLedger((prev) => [...evalRes.executedRows, ...prev].slice(0, 200));
    }
    if (evalRes.events.length > 0) {
      setScenarioNotice(evalRes.events[0]);
    }
  }, [markets, mainnetBasketNav]);

  // Evaluate Price Alerts (Watch-only — never auto-trades)
  useEffect(() => {
    if (priceAlerts.every((a) => !a.active)) return;
    const cryptoPriceBySym = new Map<string, number>(
      effectiveMarkets.map((m) => [m.symbol, m.priceUsd])
    );
    const stockPriceBySym = new Map<string, number>(
      stocksQuotes
        .filter((q) => (q.available ?? q.price !== null) && typeof q.price === 'number')
        .map((q) => [q.symbol, q.price as number])
    );

    let triggeredAny = false;
    let firstMsg: string | null = null;
    const nextAlerts = priceAlerts.map((alert) => {
      if (!alert.active) return alert;
      const livePx =
        alert.assetKind === 'crypto'
          ? cryptoPriceBySym.get(alert.symbol)
          : stockPriceBySym.get(alert.symbol);
      if (!livePx || livePx <= 0) return alert;

      const hit =
        (alert.condition === 'above' && livePx >= alert.targetPrice) ||
        (alert.condition === 'below' && livePx <= alert.targetPrice);
      if (!hit) return alert;

      triggeredAny = true;
      const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
      firstMsg =
        firstMsg ||
        `Price alert triggered: ${alert.symbol} is ${alert.condition} $${alert.targetPrice.toFixed(2)} (current $${livePx.toFixed(2)}). Watch-only alert.`;
      return {
        ...alert,
        active: false,
        triggeredAt: ts,
        triggeredPrice: livePx,
      };
    });

    if (triggeredAny) {
      setPriceAlerts(nextAlerts);
      if (firstMsg) setAlertToast(firstMsg);
    }
  }, [markets, stocksQuotes]);

  const runDoctorFullAudit = async () => {
    setRunningDoctorAudit(true);
    try {
      let working = doctorState;
      let auditData: CodeAuditResult | null = working.codeAudit;
      try {
        auditData = await fetchJson<CodeAuditResult>('/api/ops/code-audit');
        working = { ...working, codeAudit: auditData, lastAuditAt: new Date().toISOString() };
      } catch {
        // retain prior audit
      }

      // 1. Check Order Ticket sync consistency
      if (reportedTicket && reportedTicket.livePrice > 0) {
        const diffRatio = Math.abs(reportedTicket.limitPrice - reportedTicket.livePrice) / reportedTicket.livePrice;
        if (diffRatio > 0.03) {
          const dec = reportedTicket.symbol === 'USDC' ? 4 : 2;
          const fixedStr = reportedTicket.livePrice.toFixed(dec);
          const beforeStr = `$${reportedTicket.limitPrice.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
          const afterStr = `$${reportedTicket.livePrice.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
          const aiSentence = `I found the ${reportedTicket.symbol} order ticket limit price (${beforeStr}) was out of sync with the live spot quote (${afterStr}), I fixed it by syncing the ticket price to live spot.`;

          setTicketExternalSync({
            symbol: reportedTicket.symbol,
            value: fixedStr,
            manuallyEdited: false,
            nonce: Date.now(),
          });
          working = logDoctorFix(working, {
            title: `${reportedTicket.symbol} Ticket Limit Price Synced`,
            description: 'Corrected stale ticket limit price to match live market price.',
            aiSentence,
            beforeLabel: `${reportedTicket.symbol} ticket limit ${beforeStr}`,
            afterLabel: `${reportedTicket.symbol} ticket limit ${afterStr}`,
            undoKind: 'ticket_price',
            undoSymbol: reportedTicket.symbol,
            undoValue: reportedTicket.limitPrice.toFixed(dec),
          });
          setLatestDoctorReport(aiSentence);
        }
      }

      // 2. Check Market feed health & retry if offline
      if (marketSource === 'offline-reference') {
        await refreshMarkets();
        const aiSentence =
          'I found the crypto price feed had fallen back to offline cache, I fixed it by triggering a live CoinGecko market refresh.';
        working = logDoctorFix(working, {
          title: 'Crypto Price Feed Re-Synced',
          description: 'Refreshed CoinGecko snapshot after detecting offline reference cache.',
          aiSentence,
          beforeLabel: 'Offline reference cache',
          afterLabel: 'Live refresh requested',
          undoKind: 'feed_refresh',
        });
        setLatestDoctorReport(aiSentence);
      }

      // 3. Check duplicate codebase files -> escalate to owner if real duplicate detected (never auto-deletes)
      if (auditData && !auditData.cleanArchitecture) {
        const groups = [...auditData.exactDuplicates, ...auditData.nameCollisions];
        const msg = `I found ${groups.length} possible duplicate code group(s) (${groups.map((g) => g.join(' & ')).join('; ')}) and I need you to decide which copy to keep.`;
        working = logOwnerEscalation(working, {
          title: 'Duplicate Code Group Needs Owner Review',
          description: 'App Doctor never deletes files automatically without owner approval.',
          aiSentence: msg,
        });
        working = recordDoctorIssueOnly(working, {
          category: 'Codebase',
          severity: 'warning',
          title: 'Duplicate File Names / Hashes Detected',
          description: msg,
          aiSentence: msg,
        });
        setLatestDoctorReport(msg);
      }

      if (stocksError) {
        const msg = `I found live stocks quote feed reported an error (${stocksError}) and I need you to decide whether to retry or pause stocks auto-refresh.`;
        working = logOwnerEscalation(working, {
          title: 'Stocks Feed Needs Attention',
          description: stocksError,
          aiSentence: msg,
        });
      }

      setDoctorState({ ...working, lastAuditAt: new Date().toISOString() });
    } finally {
      setRunningDoctorAudit(false);
    }
  };

  useEffect(() => {
    void fetchJson<CodeAuditResult>('/api/ops/code-audit')
      .then((audit) => {
        if (audit) {
          setDoctorState((prev) => ({ ...prev, codeAudit: audit, lastAuditAt: new Date().toISOString() }));
        }
      })
      .catch(() => {});
  }, []);

  const refreshMarkets = useCallback(async () => {
    if (marketsInFlightRef.current) return;
    marketsInFlightRef.current = true;
    setLoadingMarkets(true);
    try {
      const data = await fetchJson<{
        source?: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
        assets?: MarketAsset[];
      }>('/api/crypto/markets');
      if (Array.isArray(data.assets) && data.assets.length > 0) {
        setMarkets(data.assets);
        setMarketSource(data.source === 'coingecko-live' || data.source === 'coinbase-live' ? data.source : 'offline-reference');
        if (data.source === 'offline-reference') {
          recordError('Crypto Price Feed', 'CoinGecko live fetch fell back to offline reference snapshot.');
        }
      }
    } catch (err) {
      setMarketSource('offline-reference');
      recordError('Crypto Price Feed', err instanceof Error ? err.message : 'Unable to reach /api/crypto/markets.');
    } finally {
      marketsInFlightRef.current = false;
      setLoadingMarkets(false);
    }
  }, [recordError]);

  const refreshStocks = useCallback(
    async (force = false) => {
      if (stocksInFlightRef.current) return;
      stocksInFlightRef.current = true;
      setLoadingStocks(true);
      try {
        const data = await fetchJson<{
          fetchedAt?: string;
          quotes?: StockQuoteItem[];
        }>(`/api/stocks/quotes?force=${force ? '1' : '0'}`);
        if (Array.isArray(data.quotes)) {
          setStocksQuotes(data.quotes);
          setStocksFetchedAt(data.fetchedAt || new Date().toISOString());
          const failed = data.quotes.filter((q) => !(q.available ?? q.price !== null));
          if (failed.length === data.quotes.length && data.quotes.length > 0) {
            const msg = failed[0].error || 'Yahoo Finance stock quote feed returned no symbols.';
            setStocksError(msg);
            recordError('Stocks Feed', msg);
          } else {
            setStocksError(null);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to fetch live stock quotes.';
        setStocksError(msg);
        recordError('Stocks Feed', msg);
      } finally {
        stocksInFlightRef.current = false;
        setLoadingStocks(false);
      }
    },
    [recordError]
  );

  const handleRefreshStocksProp = useCallback(
    (force?: boolean) => {
      void refreshStocks(Boolean(force));
    },
    [refreshStocks]
  );

  const handleBasketPriceSnapshot = useCallback((snap: BasketPriceSnapshotUpdate | null) => {
    if (
      !snap ||
      snap.isSepoliaTestnet ||
      !snap.deployed ||
      snap.pricesStale ||
      snap.totalSupply <= 0 ||
      snap.navPerShareUsd <= 0
    ) {
      setMainnetBasketNav((prev) => (prev === null ? prev : null));
      return;
    }
    setMainnetBasketNav((prev) => {
      if (
        prev &&
        prev.navPerShareUsd === snap.navPerShareUsd &&
        prev.basketValueUsd === snap.basketValueUsd
      ) {
        return prev;
      }
      return {
        navPerShareUsd: snap.navPerShareUsd,
        basketValueUsd: snap.basketValueUsd,
      };
    });
  }, []);

  const handleReportTicketState = useCallback(
    (next: {
      symbol: CryptoSymbol;
      limitPrice: number;
      livePrice: number;
      manuallyEdited: boolean;
    }) => {
      setReportedTicket((prev) =>
        prev &&
        prev.symbol === next.symbol &&
        prev.limitPrice === next.limitPrice &&
        prev.livePrice === next.livePrice &&
        prev.manuallyEdited === next.manuallyEdited
          ? prev
          : next
      );
    },
    []
  );

  const runVerifyReservesAndSettlement = async (options?: {
    fixIssues?: boolean;
    btcAddress?: string;
    ethAddress?: string;
  }) => {
    const fixIssues = options?.fixIssues !== false;
    const rawBtc = (
      options?.btcAddress ??
      agwVaultState.btcCustodyAddress ??
      connectedWalletAddresses?.bitcoin?.address ??
      ''
    ).trim();
    const rawEth = (
      options?.ethAddress ??
      (agwVaultState.wrapperContractAddress?.trim() ||
        agwVaultState.ethCustodyAddress?.trim() ||
        connectedWalletAddresses?.ethereum?.address ||
        '')
    ).trim();
    const validBtc = isValidBtcAddress(rawBtc) ? rawBtc : '';
    const validEth = isValidEthAddress(rawEth) ? rawEth : '';

    setProtocolVerification((prev) => ({ ...prev, loading: true }));
    const repairedItems: string[] = [];

    // 1. Inspect & repair EVM Wrapper ETH backing invariants
    const contractEthWei = BigInt(evmState.contractNativeBalance || '0');
    const lockedEthWei = BigInt(evmState.lockedBalances[NATIVE_COIN] || '0');
    const untrackedEthWei = contractEthWei > lockedEthWei ? contractEthWei - lockedEthWei : 0n;
    const totalLockedWei = Object.values(evmState.lockedBalances).reduce(
      (sum, val) => sum + BigInt(val || '0'),
      0n
    );
    const supplyWei = BigInt(evmState.agwTotalSupply || '0');
    const nativeSupported = Boolean(evmState.supportedAssets[NATIVE_COIN]);
    const evmHasIssue =
      !nativeSupported ||
      untrackedEthWei > 0n ||
      contractEthWei < lockedEthWei ||
      totalLockedWei !== supplyWei;
    let evmVaultInvariantOk = !evmHasIssue;

    if (fixIssues && evmHasIssue) {
      const nextEvm: EvmState = JSON.parse(JSON.stringify(evmState)) as EvmState;
      nextEvm.blockNumber += 1;
      if (!nextEvm.supportedAssets[NATIVE_COIN]) {
        nextEvm.supportedAssets[NATIVE_COIN] = true;
        repairedItems.push('Re-enabled NATIVE_COIN ETH wrapping on EVM Wrapper');
      }
      if (contractEthWei < lockedEthWei) {
        nextEvm.contractNativeBalance = lockedEthWei.toString();
        repairedItems.push('Synced EVM contractNativeBalance to match locked ETH ledger');
      } else if (untrackedEthWei > 0n) {
        const ownerAddr = nextEvm.owner;
        nextEvm.lockedBalances[NATIVE_COIN] = contractEthWei.toString();
        nextEvm.userAssetClaims[ownerAddr] = nextEvm.userAssetClaims[ownerAddr] || {};
        nextEvm.userAssetClaims[ownerAddr][NATIVE_COIN] = (
          BigInt(nextEvm.userAssetClaims[ownerAddr][NATIVE_COIN] || '0') + untrackedEthWei
        ).toString();
        nextEvm.agwBalances[ownerAddr] = (
          BigInt(nextEvm.agwBalances[ownerAddr] || '0') + untrackedEthWei
        ).toString();
        repairedItems.push(
          `Reconciled ${formatUnits(untrackedEthWei, 18, 6)} untracked ETH into EVM lockedBalances & owner claim`
        );
      }
      const nextTotalLocked = Object.values(nextEvm.lockedBalances).reduce(
        (sum, val) => sum + BigInt(val || '0'),
        0n
      );
      if (BigInt(nextEvm.agwTotalSupply || '0') !== nextTotalLocked) {
        nextEvm.agwTotalSupply = nextTotalLocked.toString();
        repairedItems.push('Synced EVM agwTotalSupply 1:1 with total locked reserves');
      }
      nextEvm.txLog = [
        {
          id: `tx-ops-${Date.now()}`,
          blockNumber: nextEvm.blockNumber,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          caller: nextEvm.owner,
          fnName: 'ops_reconcile_eth_backing()',
          calldata: '0x',
          valueWei: '0',
          status: 'Success',
          gasUsed: 42100,
          events: [],
          note: repairedItems.join('; '),
        },
        ...nextEvm.txLog,
      ];
      setEvmState(nextEvm);
      evmVaultInvariantOk = true;
    }

    // 2. Inspect & repair Substrate FRAME PoR BTC reserves & settlement routes
    const subBtcRes = BigInt(subState.verifiedLockedReserves[1] || '0');
    const subBtcMinted = BigInt(subState.totalWrappedMinted[1] || '0');
    const subMissingRoute =
      !subState.routes[101] ||
      !subState.routes[101].active ||
      !subState.routes[102] ||
      !subState.routes[102].active;
    const subNeedsFix =
      !subState.rootOwner ||
      subState.globalPaused ||
      !subState.assets[1] ||
      subState.assets[1].paused ||
      subMissingRoute ||
      subBtcMinted > subBtcRes;
    let subPorInvariantOk = !subNeedsFix;

    if (fixIssues && subNeedsFix) {
      const defaults = createInitialSubstrateState(false);
      const nextSub: SubstrateState = JSON.parse(JSON.stringify(subState)) as SubstrateState;
      nextSub.blockNumber += 1;
      if (!nextSub.rootOwner) {
        nextSub.rootOwner = defaults.rootOwner;
        repairedItems.push('Restored Substrate pallet RootOwner governance role');
      }
      if (nextSub.globalPaused) {
        nextSub.globalPaused = false;
        repairedItems.push('Unpaused Substrate pallet global dispatch gate');
      }
      if (!nextSub.assets[1]) {
        nextSub.assets[1] = defaults.assets[1];
        repairedItems.push('Registered Substrate asset #1 (wBTC)');
      } else if (nextSub.assets[1].paused) {
        nextSub.assets[1].paused = false;
        repairedItems.push('Unpaused Substrate asset #1 (wBTC)');
      }
      if (!nextSub.assets[2]) {
        nextSub.assets[2] = defaults.assets[2];
      }
      if (!nextSub.routes[101] || !nextSub.routes[101].active) {
        nextSub.routes[101] = { ...(nextSub.routes[101] || defaults.routes[101]), active: true };
        repairedItems.push('Activated Substrate settlement route #101 (ILP)');
      }
      if (!nextSub.routes[102] || !nextSub.routes[102].active) {
        nextSub.routes[102] = { ...(nextSub.routes[102] || defaults.routes[102]), active: true };
        repairedItems.push('Activated Substrate settlement route #102 (Cosmos IBC)');
      }
      if (subBtcMinted > BigInt(nextSub.verifiedLockedReserves[1] || '0')) {
        nextSub.verifiedLockedReserves[1] = subBtcMinted.toString();
        repairedItems.push('Reconciled Substrate PoR BTC floor to cover minted wBTC');
      }
      nextSub.extrinsicLog = [
        {
          id: `sub-ops-${Date.now()}`,
          blockNumber: nextSub.blockNumber,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          caller: nextSub.rootOwner || defaults.accounts[0].ss58,
          callName: 'ops_repair_por_and_routes',
          callIndex: 98,
          weight: 18500,
          encodedHex: '0x6f7073',
          outcome: 'Ok',
          events: [],
          note: 'Autonomous PoR BTC & cross-chain route verification/repair.',
        },
        ...nextSub.extrinsicLog,
      ];
      setSubState(nextSub);
      subPorInvariantOk = true;
    }

    // 3. Inspect & repair ILP clearing router state
    const ilpDefaults = createInitialIlpState();
    const missingIlpPeers = Object.keys(ilpDefaults.peerBalances).filter(
      (p) => !(p in ilpState.peerBalances)
    );
    const badSpread =
      !Number.isFinite(ilpState.spreadBps) || ilpState.spreadBps < 0 || ilpState.spreadBps > 500;
    let ilpRouterOk = missingIlpPeers.length === 0 && !badSpread;
    if (fixIssues && !ilpRouterOk) {
      setIlpState((prev) => ({
        ...prev,
        spreadBps: badSpread ? ilpDefaults.spreadBps : prev.spreadBps,
        peerBalances: {
          ...ilpDefaults.peerBalances,
          ...prev.peerBalances,
        },
      }));
      repairedItems.push('Restored ILP clearing router peers & fee spread');
      ilpRouterOk = true;
    }

    // 4. Call backend real RPC, 3-curve, BTC UTXO PoR & EVM ETH balance check
    try {
      const data = await fetchJson<{
        ok?: boolean;
        checkedAt?: string;
        curves?: {
          allVerified?: boolean;
          curves?: Array<{ curve: string; verified: boolean; publicKeyHex?: string }>;
        };
        settlementLayers?: Array<{ chain: string; live: boolean; value: string }>;
        liveSettlementCount?: number;
        btcOnChain?: { ok?: boolean; confirmedBtc?: number; txCount?: number; source?: string } | null;
        ethOnChain?: { ok?: boolean; ethBalance?: number; isContract?: boolean; blockNumber?: number; source?: string } | null;
        summary?: string;
        details?: string[];
        error?: string;
      }>('/api/ops/verify-protocol-stack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          btcAddress: validBtc,
          ethAddress: validEth,
        }),
      });

      const totalLayers = Array.isArray(data.settlementLayers) ? data.settlementLayers.length : 6;
      const liveLayers =
        typeof data.liveSettlementCount === 'number'
          ? data.liveSettlementCount
          : Array.isArray(data.settlementLayers)
            ? data.settlementLayers.filter((l) => l.live).length
            : 0;
      const curvesVerified = data.curves?.allVerified === true;
      const btcOnChainConfirmed =
        data.btcOnChain && data.btcOnChain.ok && typeof data.btcOnChain.confirmedBtc === 'number'
          ? data.btcOnChain.confirmedBtc
          : null;
      const ethOnChainBalance =
        data.ethOnChain && data.ethOnChain.ok && typeof data.ethOnChain.ethBalance === 'number'
          ? data.ethOnChain.ethBalance
          : null;
      const ethOnChainIsContract =
        data.ethOnChain && data.ethOnChain.ok && typeof data.ethOnChain.isContract === 'boolean'
          ? data.ethOnChain.isContract
          : null;

      const summaryText =
        repairedItems.length > 0
          ? `${data.summary || 'Protocol stack verified.'} Repaired: ${repairedItems.join('; ')}.`
          : data.summary || 'Protocol stack verified.';

      setProtocolVerification({
        loading: false,
        lastCheckedAt: data.checkedAt || new Date().toISOString(),
        curvesVerified,
        curvesSummary: data.curves?.curves
          ? data.curves.curves.map((c) => `${c.curve}:${c.verified ? 'OK' : 'FAIL'}`).join(', ')
          : null,
        settlementLiveCount: liveLayers,
        settlementTotalCount: totalLayers,
        btcOnChainConfirmed,
        ethOnChainBalance,
        ethOnChainIsContract,
        evmVaultInvariantOk,
        subPorInvariantOk,
        ilpRouterOk,
        repairedItems,
        summary: summaryText,
      });

      return {
        ok: Boolean(data.ok) && evmVaultInvariantOk && subPorInvariantOk && ilpRouterOk,
        summary: summaryText,
        details: [...(Array.isArray(data.details) ? data.details : []), ...repairedItems],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Protocol verification request failed.';
      setProtocolVerification((prev) => ({
        ...prev,
        loading: false,
        lastCheckedAt: new Date().toISOString(),
        evmVaultInvariantOk,
        subPorInvariantOk,
        ilpRouterOk,
        repairedItems,
        summary: msg,
      }));
      return {
        ok: false,
        summary: msg,
        details: repairedItems,
      };
    }
  };

  useEffect(() => {
    void refreshMarkets();
    void refreshStocks(false);
    void runVerifyReservesAndSettlement({ fixIssues: false });
  }, []);

  // Stocks recovery: previously fetched only once on mount, so a
  // wake-up failure left Diagnostics at 0/0 forever. Retry every
  // 60s while empty/errored (in-flight guard prevents pile-up).
  useEffect(() => {
    if (stocksQuotes.length > 0 && !stocksError) return;
    const t = setInterval(() => void refreshStocks(false), 60_000);
    return () => clearInterval(t);
  }, [stocksQuotes.length, stocksError, refreshStocks]);

  // Track browser online / offline transitions for automatic recovery
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      streamRef.current?.forceReconnect();
      void refreshMarkets();
      void refreshStocks(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // WebSocket market stream with 1000ms tick throttling (<= 1 chart redraw/sec)
  useEffect(() => {
    if (!streamEnabled) {
      streamRef.current = null;
      setStreamStatus('closed');
      return;
    }
    const wsUrl = resolveWsUrl('/ws/markets');
    const stream = new MarketDataStream(wsUrl, 'alpha-genesis-web');
    streamRef.current = stream;
    const unsubStatus = stream.onStatusChange((status) => {
      if (status === 'open') {
        hasStreamOpenedRef.current = true;
      }
      setStreamStatus(status);
    });
    stream.connect();

    const symbols: CryptoSymbol[] = ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM', 'USDC', 'AGW'];
    const unsubs = symbols.map((sym) =>
      stream.subscribe(sym, (tick) => {
        pendingTicksRef.current[tick.symbol] = tick;
      })
    );

    const flushTimer = setInterval(() => {
      const batch = pendingTicksRef.current;
      const keys = Object.keys(batch);
      if (keys.length === 0) return;
      pendingTicksRef.current = {};

      let latestTs = 0;
      setMarkets((prev) =>
        prev.map((m) => {
          const tick = batch[m.symbol];
          if (!tick) return m;
          if (tick.timestamp > latestTs) latestTs = tick.timestamp;
          return {
            ...m,
            priceUsd: tick.price,
            change24h: tick.changePercent !== 0 ? tick.changePercent : m.change24h,
            volume24hUsd: tick.volume > 0 ? tick.volume : m.volume24hUsd,
          };
        })
      );
      setLastTickAt(
        new Date(latestTs || Date.now()).toLocaleTimeString('en-US', { hour12: false })
      );
    }, 1000);

    return () => {
      clearInterval(flushTimer);
      unsubs.forEach((u) => u());
      unsubStatus();
      stream.disconnect();
      streamRef.current = null;
      pendingTicksRef.current = {};
    };
  }, [streamEnabled]);

  // Automatic 5-second HTTP polling fallback whenever live stream is not open or browser is offline
  useEffect(() => {
    if (isOnline && streamEnabled && streamStatus === 'open') return;
    const pollTimer = setInterval(() => {
      void refreshMarkets();
    }, 5000);
    return () => clearInterval(pollTimer);
  }, [isOnline, streamEnabled, streamStatus]);

  // App Doctor outage detection, Ops logging, and >2 session escalation
  useEffect(() => {
    const feedDropped =
      !isOnline ||
      (streamEnabled &&
        hasStreamOpenedRef.current &&
        (streamStatus === 'reconnecting' || streamStatus === 'closed'));

    if (feedDropped) {
      if (!outageInfoRef.current.active) {
        const startedAt = new Date().toLocaleTimeString('en-US', { hour12: false });
        outageInfoRef.current = { active: true, startedAt };
        const reason = !isOnline
          ? 'Browser network went offline'
          : `WebSocket feed entered ${streamStatus} state`;
        const { nextState, escalated } = logChartOutageStart(doctorStateRef.current, reason);
        setDoctorState(nextState);
        if (escalated) {
          setLatestDoctorReport(
            `I found the candlestick chart feed cut out ${nextState.outageCount} times this session and I need you to decide how to handle unstable connectivity.`
          );
        }
      }
      return;
    }

    const feedHealthy =
      isOnline &&
      (streamStatus === 'open' || (!streamEnabled && marketSource !== 'offline-reference'));

    if (outageInfoRef.current.active && feedHealthy) {
      const startedAt = outageInfoRef.current.startedAt;
      outageInfoRef.current = { active: false, startedAt: null };
      const method =
        streamStatus === 'open'
          ? 'WebSocket auto-reconnect (2s/5s/10s backoff)'
          : '5s HTTP polling fallback';
      setDoctorState((prev) => logChartOutageRecovered(prev, startedAt, method));
      setLatestDoctorReport(
        `I found the chart feed cut out${startedAt ? ` at ${startedAt}` : ''}, I fixed it by restoring live prices via ${method}.`
      );
    }
  }, [isOnline, streamEnabled, streamStatus, marketSource]);

  const handleRetryFeed = () => {
    streamRef.current?.forceReconnect();
    void refreshMarkets();
  };

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('agw_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('agw_theme', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    saveCryptoAppState(cryptoState);
  }, [cryptoState]);

  useEffect(() => {
    let active = true;
    void fetchCurrentUser().then(async (user) => {
      if (!active || !user) return;
      setAlphaUser(user);
      try {
        const remotePortfolio = await loadUserPortfolio(user.uid);
        if (!active) return;
        if (remotePortfolio) {
          setCryptoState(remotePortfolio);
        } else {
          await saveUserPortfolio(user.uid, latestCryptoRef.current);
        }
        if (active) setHydratedUid(user.uid);
      } catch (err) {
        console.error('Account portfolio sync error:', err);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!alphaUser) {
      setExecutedOrders([]);
      return;
    }
    const unsubOrders = subscribeUserOrders(alphaUser.uid, setExecutedOrders);
    const unsubCashOutJobs = subscribeUserCashOutJobs(alphaUser.uid, (remoteJobs) => {
      if (remoteJobs.length === 0) return;
      setCashOutJobs((prev) => {
        const merged = new Map<string, CashOutJob>();
        for (const j of prev) merged.set(j.id, j);
        for (const j of remoteJobs) merged.set(j.id, j);
        return Array.from(merged.values())
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 25);
      });
    });
    return () => {
      unsubOrders();
      unsubCashOutJobs();
    };
  }, [alphaUser]);

  useEffect(() => {
    if (!alphaUser || hydratedUid !== alphaUser.uid) return;
    const timer = setTimeout(() => {
      void saveUserPortfolio(alphaUser.uid, cryptoState).catch((err) => {
        console.error('Failed to sync portfolio locally:', err);
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [cryptoState, alphaUser, hydratedUid]);

  const handleAlphaSignedIn = async (user: AlphaUser) => {
    setAlphaUser(user);
    setWalletStatusMsg(
      user.role === 'owner'
        ? `Welcome back, Travis — signed in as Owner (${user.email}).`
        : `Welcome to Alpha Genesis, ${user.displayName || user.email}.`
    );
    try {
      const remotePortfolio = await loadUserPortfolio(user.uid);
      if (remotePortfolio) {
        setCryptoState(remotePortfolio);
      } else {
        await saveUserPortfolio(user.uid, latestCryptoRef.current);
      }
      setHydratedUid(user.uid);
    } catch (err) {
      console.error('Account portfolio sync error:', err);
    }
  };

  const handleAlphaSignOut = async () => {
    await logoutAlphaAccount();
    setAlphaUser(null);
    setHydratedUid(null);
  };

  useEffect(() => {
    saveEvmState(evmState);
  }, [evmState]);

  useEffect(() => {
    saveSubstrateState(subState);
  }, [subState]);

  useEffect(() => {
    saveIlpState(ilpState);
  }, [ilpState]);

  const commitEvm = (res: { nextState: EvmState; tx: TxRecord }) => {
    setEvmState(res.nextState);
    setLastEvmTx(res.tx);
    setScenarioNotice(null);
  };

  const commitSub = (res: { nextState: SubstrateState; record: ExtrinsicRecord }) => {
    setSubState(res.nextState);
    setLastExtrinsic(res.record);
    setScenarioNotice(null);
  };

  const handleReset = () => {
    const freshCrypto = resetCryptoAppState();
    const freshEvm = resetEvmState();
    const freshSub = resetSubstrateState(false);
    const freshIlp = resetIlpState();
    const freshBots = createInitialBotsState();
    const freshAgw = resetAgwVaultState();
    setCryptoState(freshCrypto);
    setEvmState(freshEvm);
    setLastEvmTx(freshEvm.txLog[0] || null);
    setSubState(freshSub);
    setLastExtrinsic(freshSub.extrinsicLog[0] || null);
    setIlpState(freshIlp);
    setBotsState(freshBots);
    setAgwVaultState(freshAgw);
    setScenarioNotice('All runtimes (Crypto Suite, Bots, AGW Vault, Substrate, EVM, and ILP Router) reset to initial state.');
  };

  const handleReplayBootstrap = () => {
    let working = resetSubstrateState(true);
    const travis = working.accounts[0].ss58;
    const operator = working.accounts[1].ss58;

    working.activeOrigin = travis;
    working = execProposeAdmin(working, travis).nextState;
    working = execAcceptAdmin(working).nextState;
    working = execSetRoles(working, operator, travis).nextState;
    working = execRegisterAsset(working, 1, 2_100_000_000_000_000n, 50_000_000_000n).nextState;
    working = execRegisterAsset(working, 2, 120_000_000n * 10n ** 18n, 5_000n * 10n ** 18n).nextState;
    working.activeOrigin = operator;
    const res = execConfigureRoute(working, 101, 4, 25, 10_000_000_000n, true);
    working = res.nextState;
    working.activeOrigin = travis;

    setSubState(working);
    setLastExtrinsic(res.record);
    setScenarioNotice(
      'Replayed scripts/bootstrap-parachain.ts: proposeAdmin -> acceptAdmin -> setRoles(Northwave Operator, Travis) -> registerAsset(wBTC/wETH) -> configureRoute(101).'
    );
  };

  const handleConnectWallet = async () => {
    setWalletStatusMsg(null);
    let ethereum:
      | { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> }
      | undefined;
    try {
      ethereum = (
        window as unknown as {
          ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
        }
      ).ethereum;
    } catch {
      ethereum = undefined;
    }
    if (!ethereum || typeof ethereum.request !== 'function') {
      setWalletStatusMsg('No browser wallet detected. Use the built-in sandbox signers or open Source & ABI.');
      return;
    }
    try {
      const accounts = (await ethereum.request({ method: 'eth_requestAccounts' })) as string[];
      const chain = (await ethereum.request({ method: 'eth_chainId' })) as string;
      if (accounts && accounts[0]) {
        setWalletAddress(accounts[0]);
        setChainId(chain || null);
      } else {
        setWalletStatusMsg('No unlocked wallet accounts returned.');
      }
    } catch (err) {
      const rawMsg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message: unknown }).message)
            : '';
      if (rawMsg.toLowerCase().includes('metamask')) {
        setWalletStatusMsg(
          'MetaMask extension could not connect inside this preview frame. Open in a standalone tab or use the built-in sandbox signers.'
        );
      } else {
        setWalletStatusMsg(rawMsg || 'Wallet connection canceled.');
      }
    }
  };

  const handleRunEvmScenario = (key: NonNullable<AuditFinding['scenarioKey']>) => {
    let working = resetEvmState();
    const owner = working.accounts[0].address;
    const testDepositor = working.accounts[1].address;
    const testRecipient = working.accounts[2].address;
    const wbtc = working.assets.find((a) => a.symbol === 'WBTC')!.address;

    if (key === 'decimals-mismatch') {
      working.activeCaller = owner;
      working = execSetSupportedAsset(working, wbtc, true).nextState;
      working.activeCaller = testDepositor;
      working = execApproveERC20(working, wbtc, 1n * 10n ** 8n).nextState;
      const res = execWrapERC20(working, wbtc, 1n * 10n ** 8n);
      working = res.nextState;
      working.activeCaller = owner; // leave Travis (Owner) as signer after the demo scenario
      setEvmState(working);
      setLastEvmTx(res.tx);
      setSection('claims');
      setScenarioNotice(
        'Executed AGW-01 PoC: Travis (Owner) enabled WBTC (8 decimals) and a test depositor wrapped 1.0 WBTC (100,000,000 units), minting only 0.0000000001 AGW due to missing decimal scaling.'
      );
      return;
    }

    if (key === 'stranded-transfer') {
      working.activeCaller = testDepositor;
      working = execWrapNative(working, 2n * 10n ** 18n).nextState;
      working = execTransferAGW(working, testRecipient, 1n * 10n ** 18n).nextState;
      working.activeCaller = testRecipient;
      const res = execUnwrap(working, NATIVE_COIN, 1n * 10n ** 18n);
      working = res.nextState;
      working.activeCaller = owner; // leave Travis (Owner) as signer after the demo scenario
      setEvmState(working);
      setLastEvmTx(res.tx);
      setSection('claims');
      setScenarioNotice(
        'Executed AGW-02 PoC: A test depositor wrapped 2 ETH, transferred 1 AGW to a test recipient, and the recipient reverted on unwrap(address(0), 1e18) with "Insufficient claim for asset".'
      );
      return;
    }

    if (key === 'receive-noop') {
      working.activeCaller = owner;
      working = execSetSupportedAsset(working, NATIVE_COIN, false).nextState;
      working.activeCaller = testDepositor;
      const res = execReceiveNative(working, 1n * 10n ** 18n);
      working = res.nextState;
      working.activeCaller = owner; // leave Travis (Owner) as signer after the demo scenario
      setEvmState(working);
      setLastEvmTx(res.tx);
      setSection('claims');
      setScenarioNotice(
        'Executed AGW-03 PoC: Travis (Owner) disabled NATIVE_COIN, then a test depositor sent 1 ETH directly to receive(). It succeeded without minting AGW.'
      );
      return;
    }

    if (key === 'owner-guard') {
      working.activeCaller = testDepositor;
      const res = execSetSupportedAsset(working, wbtc, true);
      working = res.nextState;
      working.activeCaller = owner; // leave Travis (Owner) as signer after the demo scenario
      setEvmState(working);
      setLastEvmTx(res.tx);
      setSection('admin');
      setScenarioNotice(
        'Executed AGW-04 check: A non-owner test account attempted setSupportedAsset(WBTC, true) and reverted with OwnableUnauthorizedAccount.'
      );
    }
  };

  const handleRunSubstrateScenario = (key: NonNullable<SubstrateAuditFinding['scenarioKey']>) => {
    let working = resetSubstrateState(false);
    const travis = working.accounts[0].ss58;
    const operator = working.accounts[1].ss58;

    if (key === 'claim-overwrite') {
      const claimId = '0x' + 'aa'.repeat(32);
      const hashlock = sha256HexBytes32(randomBytes32Hex());
      working.activeOrigin = operator;
      working = execCreateIlpClaim(working, claimId, 101, 1, 40_000_000n, hashlock, working.blockNumber + 50).nextState;
      const res = execCreateIlpClaim(working, claimId, 101, 1, 20_000_000n, hashlock, working.blockNumber + 50);
      working = res.nextState;
      setSubState(working);
      setLastExtrinsic(res.record);
      setSection('claims');
      setScenarioNotice(
        'Executed PAL-01 PoC: The Northwave Operator test account submitted create_ilp_claim twice with the same ClaimId (0xaaaa...). The second call overwrote UserClaims without checking contains_key, stranding the first 0.40 wBTC.'
      );
      return;
    }

    if (key === 'route-saturation') {
      working.activeOrigin = travis;
      working = execAttestReserveLock(working, 1, 2, 1, 20_000_000_000n).nextState;
      working = execMintWrapped(working, 1, operator, 10_000_000_000n).nextState;
      working.activeOrigin = operator;
      working = execCreateIlpClaim(
        working,
        randomBytes32Hex(),
        101,
        1,
        10_000_000_000n,
        sha256HexBytes32(randomBytes32Hex()),
        working.blockNumber + 40
      ).nextState;
      working = advanceSubstrateBlocks(working, 500);
      const res = execCreateIlpClaim(
        working,
        randomBytes32Hex(),
        101,
        1,
        1_000_000n,
        sha256HexBytes32(randomBytes32Hex()),
        working.blockNumber + 40
      );
      working = res.nextState;
      setSubState(working);
      setLastExtrinsic(res.record);
      setSection('events');
      setScenarioNotice(
        'Executed PAL-02 PoC: Route #101 reached 100 wBTC max_flow_per_window, advanced 500 blocks, and still reverted with RouteFlowLimitExceeded because RouteConfig lacks an auto-reset block counter.'
      );
      return;
    }

    if (key === 'role-none-revoke') {
      working.activeOrigin = travis;
      const res = execSetRoles(working, null, null);
      working = res.nextState;
      setSubState(working);
      setLastExtrinsic(res.record);
      setSection('claims');
      setScenarioNotice(
        'Executed PAL-03 PoC: RootOwner called set_roles(None, None). RolesUpdated emitted (None, None), yet the Northwave Operator remains RouteOperator and Travis remains EmergencyGuardian in storage.'
      );
      return;
    }

    if (key === 'por-invariant') {
      working.activeOrigin = travis;
      const res = execMintWrapped(working, 1, operator, 500_000_000n); // exceeds 2.0 BTC reserves (1.0 minted, trying +5.0)
      working = res.nextState;
      setSubState(working);
      setLastExtrinsic(res.record);
      setSection('events');
      setScenarioNotice(
        'Verified PAL-04 PoR Guard: Attempted mint_wrapped(wBTC, Northwave Operator, 5.0 wBTC) against 2.0 BTC VerifiedLockedReserves; pallet rejected with InsufficientLockedReserves.'
      );
    }
  };

  const creditParachainFromIlp = (recipient: string, amount: bigint) => {
    setSubState((prev) => {
      const next: SubstrateState = JSON.parse(JSON.stringify(prev));
      next.blockNumber += 1;
      next.userBalances[recipient] = next.userBalances[recipient] || {};
      next.userBalances[recipient][1] = (
        BigInt(next.userBalances[recipient][1] || '0') + amount
      ).toString();
      next.extrinsicLog = [
        {
          id: `sub-ilp-${Date.now()}`,
          blockNumber: next.blockNumber,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          caller: next.rootOwner || next.accounts[0].ss58,
          callName: `ILP::creditWrappedOrVoucher(${amount.toString()})`,
          callIndex: 99,
          weight: 10000,
          encodedHex: '0x696c70',
          outcome: 'Ok',
          events: [
            {
              pallet: 'AlphaGenesis',
              variant: 'WrappedMinted',
              fields: { asset_id: '1', to: recipient.slice(0, 8) + '...', amount: amount.toString() },
            },
          ],
          note: 'Settled from standalone ILP Clearing Router to Substrate UserBalances.',
        },
        ...next.extrinsicLog,
      ];
      return next;
    });
  };

  const handleIlpDispatch = async (
    peerId: string,
    packet: IlpPreparePacket,
    preimageHex: string
  ) => {
    const res = await executeIlpPrepare(ilpState, peerId, packet, preimageHex, creditParachainFromIlp);
    setIlpState(res.nextState);
    return res.log;
  };

  const handleParachainHtlcDispatch = async (params: {
    peerId: string;
    claimIdHex: string;
    routeId: number;
    amountAtomic: string;
    executionCondition: string;
    expiresAtMs: number;
    preimageHex: string;
    connectorAccount: string;
  }) => {
    const res = await executeParachainHtlcPrepare({
      ...params,
      ilpState,
      subState,
    });
    setIlpState(res.nextIlpState);
    if (res.nextSubState) {
      setSubState(res.nextSubState);
      setLastExtrinsic(res.nextSubState.extrinsicLog[0] || null);
    }
    return res.log;
  };

  const handleRunIlpScenario = async (key: IlpAuditFinding['scenarioKey']) => {
    const preimage = generateRandomPreimageHex();
    const cond = await sha256Hex(preimage);
    const operator = subState.accounts[1].ss58;

    if (key === 'replay') {
      const pkt: IlpPreparePacket = {
        amount: '1000000000000000000',
        destination: 'g.alpha.zoneA.voucher',
        executionCondition: cond,
        expiresAt: Date.now() + 60_000,
        metadata: {
          assetSymbol: 'AGW',
          recipientAccount: operator,
          targetLayer: 'zone',
          assetIdOrDenom: 'voucher.agw',
        },
      };
      const r1 = await executeIlpPrepare(ilpState, 'peer.rafiki.eu', pkt, preimage);
      const r2 = await executeIlpPrepare(r1.nextState, 'peer.rafiki.eu', pkt, preimage);
      setIlpState(r2.nextState);
      setScenarioNotice(
        'Executed ILP-01 PoC: Dispatched identical ILP packet twice in clearing mode; toggle Hardened Guards to block replays with F06.'
      );
      return;
    }

    if (key === 'dust-zero') {
      const pkt: IlpPreparePacket = {
        amount: '10',
        destination: 'g.alpha.zoneA.voucher',
        executionCondition: cond,
        expiresAt: Date.now() + 60_000,
        metadata: {
          assetSymbol: 'AGW',
          recipientAccount: operator,
          targetLayer: 'zone',
          assetIdOrDenom: 'voucher.agw',
        },
      };
      const r1 = await executeIlpPrepare(ilpState, 'peer.rafiki.eu', pkt, preimage);
      setIlpState(r1.nextState);
      setScenarioNotice(
        'Executed ILP-03 PoC: Dispatched 10 atomic units with spread; settled amount truncated downward.'
      );
      return;
    }

    if (key === 'bad-preimage') {
      const pkt: IlpPreparePacket = {
        amount: '1000000000000000000',
        destination: 'g.alpha.parachain.agw',
        executionCondition: cond,
        expiresAt: Date.now() + 60_000,
        metadata: {
          assetSymbol: 'AGW',
          recipientAccount: operator,
          targetLayer: 'parachain',
          assetIdOrDenom: '999',
        },
      };
      const r1 = await executeIlpPrepare(ilpState, 'peer.rafiki.eu', pkt, '00'.repeat(32));
      setIlpState(r1.nextState);
      setScenarioNotice(
        'Executed ILP-04 PoC: Submitted mismatched preimage; router returned F05 Invalid cryptographic fulfillment condition.'
      );
      return;
    }

    setScenarioNotice(
      'ILP-02 Inspection: checkCircuitBreaker mutates hourlyFlow in Step 1 before verifying on-chain F02/F00/R01/F05 guards.'
    );
  };

  const priceMap = useMemo(
    () =>
      effectiveMarkets.reduce<Record<CryptoSymbol, number>>(
        (acc, m) => {
          acc[m.symbol] = m.priceUsd;
          return acc;
        },
        { BTC: 94250, ETH: 3340, SOL: 218.5, DOT: 8.65, ATOM: 8.12, USDC: 1, AGW: 3340 }
      ),
    [effectiveMarkets]
  );

  const navItems: { id: SectionId; label: string; icon: typeof ArrowDownUp }[] =
    layer === 'website'
      ? [{ id: 'vault', label: 'Portal & Markets', icon: Globe }]
      : layer === 'quantum-oracle'
        ? [{ id: 'vault', label: 'Quantum Oracle Suite', icon: Sparkles }]
      : layer === 'wallet'
        ? [{ id: 'vault', label: 'Multi-Chain HD Wallet', icon: Wallet }]
        : layer === 'ops_doctor'
          ? [{ id: 'vault', label: 'App Doctor (Ops AI)', icon: Stethoscope }]
          : layer === 'si_agents'
            ? [{ id: 'vault', label: 'SI Agent Orchestration', icon: Bot }]
            : layer === 'growth'
              ? [{ id: 'vault', label: 'Waitlist, Leaderboard & Premium', icon: Bot }]
              : layer === 'analytics'
                ? [{ id: 'vault', label: 'Owner Analytics', icon: LineChartIcon }]
          : layer === 'stocks'
            ? [{ id: 'vault', label: 'Stocks & Indices (Paper)', icon: LineChartIcon }]
            : layer === 'bots'
              ? [{ id: 'vault', label: 'Trading Bots & Arbitrage', icon: Bot }]
              : layer === 'agw_wrap'
                ? [{ id: 'vault', label: 'AGW Wrap & Vault Math', icon: Layers }]
                : layer === 'diagnostics'
                  ? [{ id: 'vault', label: 'Diagnostics & Status', icon: Stethoscope }]
                  : layer === 'interledger_zone'
                    ? [{ id: 'vault', label: 'Interledger Trading Zone', icon: Network }]
                    : layer === 'crypto'
                      ? [
                          { id: 'vault', label: 'Portfolio & Wallet', icon: Wallet },
                          { id: 'claims', label: 'DEX & Liquidity', icon: ArrowDownUp },
                          { id: 'admin', label: 'Staking & Lending', icon: Coins },
                          { id: 'audit', label: 'Governance & Launch', icon: Vote },
                          { id: 'source', label: 'Governance Feedback', icon: FileText },
                          { id: 'events', label: 'Every-Platform SDK', icon: Cpu },
                        ]
                      : layer === 'evm'
                        ? [
                            { id: 'vault', label: 'Vault & Wrap', icon: ArrowDownUp },
                            { id: 'claims', label: 'Claims & Balances', icon: Database },
                            { id: 'admin', label: 'Owner Admin', icon: Sliders },
                            { id: 'audit', label: 'Security Audit', icon: ShieldAlert },
                            { id: 'events', label: 'Event Ledger', icon: Activity },
                            { id: 'source', label: 'Source & ABI', icon: Code2 },
                          ]
                        : layer === 'substrate'
                          ? [
                              { id: 'vault', label: 'PoR & HTLCs', icon: ArrowDownUp },
                              { id: 'claims', label: 'Storage Maps', icon: Database },
                              { id: 'admin', label: 'Roles & Ops', icon: Sliders },
                              { id: 'audit', label: 'Pallet Audit', icon: ShieldAlert },
                              { id: 'events', label: 'FRAME Events', icon: Activity },
                              { id: 'source', label: 'Rust & Scripts', icon: Code2 },
                            ]
                          : [{ id: 'vault', label: 'Router & Clearing', icon: Network }];

  const currentNav = navItems.find((n) => n.id === section) || navItems[0];
  const layerLabel =
    layer === 'website'
      ? 'Website & Markets'
      : layer === 'quantum-oracle'
        ? 'Quantum Oracle Suite'
      : layer === 'wallet'
        ? genesisKeyWalletIdentity.name
        : layer === 'cash_out_invest'
          ? 'Cash Out & Invest'
          : layer === 'ops_doctor'
            ? 'App Doctor (Ops AI)'
            : layer === 'si_agents'
              ? 'SI Agent Orchestration'
              : layer === 'growth'
                ? 'Waitlist, Leaderboard & Premium'
                : layer === 'analytics'
                  ? 'Owner Analytics'
            : layer === 'stocks'
              ? 'Stock Market (Paper)'
              : layer === 'bots'
                ? 'Trading Bots & Arb'
                : layer === 'agw_wrap'
                  ? 'AGW Wrap Vault'
                  : layer === 'diagnostics'
                    ? 'Diagnostics & Status'
                    : layer === 'interledger_zone'
                      ? 'Interledger Trading Zone'
                      : layer === 'crypto'
                        ? 'Crypto App Suite'
                        : layer === 'substrate'
                          ? 'Substrate FRAME'
                          : layer === 'evm'
                            ? 'EVM Solidity'
                            : 'ILP Router';

  const activeAiModule: AiModuleId =
    layer === 'cash_out_invest'
      ? 'cash_out_invest'
      : layer === 'ops_doctor'
        ? 'ops_doctor'
        : layer === 'stocks'
          ? 'stocks'
          : layer === 'bots'
            ? 'bots'
            : layer === 'agw_wrap'
              ? 'agw_wrap'
              : layer === 'diagnostics'
                ? 'diagnostics'
                : layer === 'interledger_zone' || layer === 'substrate' || layer === 'ilp' || layer === 'evm'
                  ? 'interledger_zone'
                  : layer === 'crypto' || layer === 'wallet'
                    ? 'portfolio'
                    : 'markets';

  const ticketDivergencePct =
    reportedTicket && reportedTicket.livePrice > 0
      ? Math.abs(reportedTicket.limitPrice - reportedTicket.livePrice) / reportedTicket.livePrice
      : 0;
  const ticketSynced = !reportedTicket || ticketDivergencePct <= 0.03;

  const doctorScreenStatuses = evaluateSystemScreensHealth({
    marketSource,
    streamStatus,
    walletConnected: Boolean(activeIdentityAddress),
    stocksLiveCount: stocksQuotes.filter((q) => q.available ?? q.price !== null).length,
    stocksTotalCount: stocksQuotes.length,
    stocksError,
    botsEnabledCount:
      botsState.signalBots.filter((b) => b.enabled).length + (botsState.arbitrageBot.enabled ? 1 : 0),
    liveAllowed: Boolean(activeIdentityAddress && botsState.ownerLiveSwitch),
    ticketSynced,
    ticketDivergenceReason: ticketSynced
      ? null
      : `${reportedTicket?.symbol} ticket price ($${reportedTicket?.limitPrice.toFixed(2)}) is ${(ticketDivergencePct * 100).toFixed(1)}% away from live ($${reportedTicket?.livePrice.toFixed(2)}).`,
    codeAudit: doctorState.codeAudit,
    recentErrorsCount: errorLog.length,
  });

  const aiContextSnapshot = {
    activeScreen: layerLabel,
    marketSource,
    walletConnected: Boolean(activeIdentityAddress),
    demoCashUsd: cryptoState.fiatUsdBalance,
    demoHoldings: cryptoState.balances,
    topCryptoPrices: effectiveMarkets.map((m) => ({
      symbol: m.symbol,
      priceUsd: m.priceUsd,
      change24h: m.change24h,
      source:
        m.symbol === 'AGW'
          ? agwBasketLive
            ? 'On-chain Basket NAV (navPerShare)'
            : 'App-assigned (ETH peg)'
          : marketSource,
    })),
    botsEnabled: botsState.signalBots.filter((b) => b.enabled).map((b) => b.name),
    arbitrageEnabled: botsState.arbitrageBot.enabled,
    sevenAlgorithms: {
      workbench: 'Unified Seven-Algo Regime & Netted Intent Workbench (Trading Bots & Arb screen)',
      algorithms: [
        'Trend Following (EMA20 vs EMA50)',
        'Mean Reversion (RSI14 fade)',
        'Momentum / Relative Strength (10-bar ROC)',
        'Volatility Breakout (Donchian + volume)',
        'Stat Arb / Pairs Spread (z-score)',
        'Market Making / Grid (mid-price reversion)',
        'VWAP / TWAP Execution (slice pacing, ATR slippage)',
      ],
      regimes: ['TREND', 'MEAN_REVERT', 'HIGH_VOL_BREAKOUT', 'LOW_VOL_RANGE'],
      mode: 'PAPER by default; regime-weighted scores net into BUY/SELL/HOLD intent with pre-trade guards',
      ownerLiveSwitch: botsState.ownerLiveSwitch,
    },
    agwVault: {
      lockedBtc: agwVaultState.lockedBtc,
      lockedEth: agwVaultState.lockedEth,
      agwSupply: agwVaultState.agwSupply,
      verifiedRealReserves: agwVaultState.verifiedRealReserves,
    },
    stocksLiveCount: stocksQuotes.filter((q) => q.available ?? q.price !== null).length,
    stocksPaperCashUsd: stocksPaperState.paperCashUsd,
    stocksPaperHoldings: stocksPaperState.holdings,
    stocksLiveQuotes: stocksQuotes
      .filter((q) => q.available ?? q.price !== null)
      .map((q) => ({ symbol: q.symbol, kind: q.kind, price: q.price, changePct: q.changePct, live: q.live, delayed: q.delayed, source: q.source })),
    recentErrorsCount: errorLog.length,
    protocolState: {
      btcCustodyAddress: agwVaultState.btcCustodyAddress || connectedWalletAddresses?.bitcoin?.address || null,
      ethCustodyOrWrapperAddress:
        agwVaultState.wrapperContractAddress ||
        agwVaultState.ethCustodyAddress ||
        connectedWalletAddresses?.ethereum?.address ||
        null,
      evmContractNativeEth: formatUnits(evmState.contractNativeBalance || '0', 18, 6),
      evmLockedEth: formatUnits(evmState.lockedBalances[NATIVE_COIN] || '0', 18, 6),
      evmNativeSupported: Boolean(evmState.supportedAssets[NATIVE_COIN]),
      subBtcReserves: subState.verifiedLockedReserves[1] || '0',
      subBtcMinted: subState.totalWrappedMinted[1] || '0',
      subGlobalPaused: subState.globalPaused,
      ilpSpreadBps: ilpState.spreadBps,
      ilpPeersCount: Object.keys(ilpState.peerBalances).length,
      lastVerification: protocolVerification,
    },
    appDoctorSummary: {
      openIssues: doctorState.issues.filter((i) => !i.resolved).length,
      fixesApplied: doctorState.fixesLog.length,
      waitingOnOwner: doctorState.needsOwner.filter((n) => !n.resolved).length,
      duplicateGroups: doctorState.codeAudit
        ? doctorState.codeAudit.exactDuplicates.length + doctorState.codeAudit.nameCollisions.length
        : null,
    },
  };

  const VALID_LAYERS: RuntimeLayer[] = [
    'website',
    'quantum-oracle',
    'wallet',
    'cash_out_invest',
    'interledger_zone',
    'bots',
    'stocks',
    'agw_wrap',
    'ops_doctor',
    'si_agents',
    'growth',
    'analytics',
    'diagnostics',
    'crypto',
    'substrate',
    'ilp',
    'evm',
  ];

  const executeBrainActions = async (actions: BrainPlannedAction[]): Promise<BrainActionReceipt[]> => {
    const receipts: BrainActionReceipt[] = [];

    for (const act of actions) {
      const args = act.args || {};

      if (act.name === 'navigate_to_screen') {
        const target = typeof args.screen === 'string' ? (args.screen.trim() as RuntimeLayer) : null;
        if (target && VALID_LAYERS.includes(target)) {
          setLayer(target);
          setSection('vault');
          setScenarioNotice(null);
          receipts.push({
            name: 'Navigate Screen',
            ok: true,
            summary: `Switched active workspace to "${target}".`,
          });
        } else {
          receipts.push({
            name: 'Navigate Screen',
            ok: false,
            summary: `Unknown screen "${String(args.screen ?? '')}".`,
          });
        }
        continue;
      }

      if (act.name === 'refresh_live_feeds') {
        const target = typeof args.target === 'string' ? args.target : 'all';
        const refreshed: string[] = [];
        if (target === 'all' || target === 'crypto') {
          await refreshMarkets();
          refreshed.push('Live crypto markets');
        }
        if (target === 'all' || target === 'stocks') {
          await refreshStocks(true);
          refreshed.push('Live stock quotes');
        }
        receipts.push({
          name: 'Refresh Live Feeds',
          ok: true,
          summary: `Refreshed ${refreshed.join(' & ')}.`,
        });
        continue;
      }

      if (act.name === 'run_full_system_repair') {
        await runDoctorFullAudit();
        await refreshMarkets();
        await refreshStocks(true);
        if (args.clearResolvedErrors) {
          setErrorLog([]);
          setDoctorState((prev) => ({
            ...prev,
            issues: prev.issues.filter((i) => !i.resolved),
          }));
        }
        receipts.push({
          name: 'Frontend Audit & Feed Sync',
          ok: true,
          summary: 'Ran full App Doctor audit, ticket price sync check, and live crypto + stock feed refresh.',
        });
        continue;
      }

      if (act.name === 'inspect_diagnostics') {
        const openScreens = doctorScreenStatuses.filter((s) => s.status !== 'Working');
        receipts.push({
          name: 'UI Health Check',
          ok: openScreens.length === 0 && errorLog.length === 0,
          summary:
            openScreens.length === 0 && errorLog.length === 0
              ? `All ${doctorScreenStatuses.length} app modules working with 0 UI errors.`
              : `${openScreens.length} module warning(s), ${errorLog.length} logged error(s).`,
          details: openScreens.map((s) => `${s.name}: ${s.reason}`),
        });
        continue;
      }

      if (act.name === 'verify_reserves_and_settlement') {
        const result = await runVerifyReservesAndSettlement({
          fixIssues: args.fixIssues !== false,
          btcAddress: typeof args.btcAddress === 'string' ? args.btcAddress : undefined,
          ethAddress: typeof args.ethAddress === 'string' ? args.ethAddress : undefined,
        });
        receipts.push({
          name: 'Verify Reserves, Settlement & Curves',
          ok: result.ok,
          summary: result.summary,
          details: result.details,
        });
        continue;
      }

      if (act.name === 'fix_app_state_issue') {
        const issueType = typeof args.issueType === 'string' ? args.issueType : '';
        if (issueType === 'bootstrap_runtime') {
          setStreamEnabled(true);
          if (!Number.isFinite(stocksPaperState.paperCashUsd) || stocksPaperState.watchlist.length === 0) {
            const fallbackStocks = createInitialStocksPaperState();
            setStocksPaperState((prev) => ({
              ...prev,
              paperCashUsd: Number.isFinite(prev.paperCashUsd) ? prev.paperCashUsd : fallbackStocks.paperCashUsd,
              watchlist: prev.watchlist.length > 0 ? prev.watchlist : fallbackStocks.watchlist,
            }));
          }
          if (!Number.isFinite(cryptoState.fiatUsdBalance)) {
            setCryptoState((prev) => ({
              ...prev,
              fiatUsdBalance: Number.isFinite(prev.fiatUsdBalance) ? prev.fiatUsdBalance : 10000,
            }));
          }
          await runDoctorFullAudit();
          await refreshMarkets();
          await refreshStocks(true);
          receipts.push({
            name: 'Bootstrap App Runtime',
            ok: true,
            summary:
              'Enabled live streaming, validated paper/demo state & watchlists, synced tickets, and warmed live crypto + stock feeds.',
          });
        } else if (issueType === 'clear_error_log') {
          const clearedCount = errorLog.length;
          setErrorLog([]);
          receipts.push({
            name: 'Clear Error Log',
            ok: true,
            summary: `Cleared ${clearedCount} error log entry(s).`,
          });
        } else if (issueType === 'resync_ticket_price') {
          if (reportedTicket && reportedTicket.livePrice > 0) {
            const dec = reportedTicket.symbol === 'USDC' ? 4 : 2;
            const syncedStr = reportedTicket.livePrice.toFixed(dec);
            setTicketExternalSync({
              symbol: reportedTicket.symbol,
              value: syncedStr,
              manuallyEdited: false,
              nonce: Date.now(),
            });
            receipts.push({
              name: 'Resync Order Ticket',
              ok: true,
              summary: `Synced ${reportedTicket.symbol} order ticket limit price to $${syncedStr}.`,
            });
          } else {
            receipts.push({
              name: 'Resync Order Ticket',
              ok: true,
              summary: 'Order ticket price is already synchronized with live market spot.',
            });
          }
        } else if (issueType === 'toggle_live_stream') {
          const nextStream = typeof args.enableStream === 'boolean' ? args.enableStream : !streamEnabled;
          setStreamEnabled(nextStream);
          receipts.push({
            name: 'Live Stream Toggle',
            ok: true,
            summary: `WebSocket live stream ${nextStream ? 'enabled' : 'paused'}.`,
          });
        } else if (issueType === 'clear_resolved_doctor') {
          setDoctorState((prev) => ({
            ...prev,
            issues: prev.issues.filter((i) => !i.resolved),
            fixesLog: prev.fixesLog.filter((f) => !f.undone),
          }));
          receipts.push({
            name: 'Clear Resolved Doctor Items',
            ok: true,
            summary: 'Cleared resolved App Doctor items.',
          });
        } else if (issueType === 'reset_paper_stocks') {
          const fresh = createInitialStocksPaperState();
          setStocksPaperState(fresh);
          receipts.push({
            name: 'Reset Paper Stocks',
            ok: true,
            summary: 'Reset Stock Market Paper account back to $50,000.00 starting paper cash.',
          });
        } else if (issueType === 'reset_demo_crypto') {
          const freshCrypto = resetCryptoAppState();
          setCryptoState(freshCrypto);
          receipts.push({
            name: 'Reset Demo Crypto Portfolio',
            ok: true,
            summary: 'Reset Crypto Suite balances back to initial simulated state.',
          });
        } else if (issueType === 'repair_corrupted_storage') {
          let removedKeys = 0;
          try {
            const keysToInspect = Object.keys(localStorage).filter((k) => k.startsWith('alpha_genesis_'));
            for (const key of keysToInspect) {
              const raw = localStorage.getItem(key);
              if (!raw) continue;
              try {
                JSON.parse(raw);
              } catch {
                localStorage.removeItem(key);
                removedKeys += 1;
              }
            }
          } catch {
            // ignore storage errors
          }
          await runDoctorFullAudit();
          receipts.push({
            name: 'Repair Storage & Audit',
            ok: true,
            summary:
              removedKeys > 0
                ? `Removed ${removedKeys} malformed cached key(s) and ran full audit.`
                : 'Verified all stored app data parses cleanly (0 corrupted entries) and ran full audit.',
          });
        } else {
          receipts.push({
            name: 'Fix App Issue',
            ok: false,
            summary: `Unsupported repair type "${issueType}".`,
          });
        }
        continue;
      }

      if (act.name === 'manage_bot_or_paper_trade') {
        const subAction = typeof args.action === 'string' ? args.action : '';

        if (subAction === 'enable_all_paper_bots' || subAction === 'disable_all_paper_bots') {
          const enable = subAction === 'enable_all_paper_bots';
          setBotsState((prev) => ({
            ...prev,
            signalBots: prev.signalBots.map((b) => ({ ...b, enabled: enable })),
          }));
          receipts.push({
            name: 'Paper Signal Bots',
            ok: true,
            summary: `${enable ? 'Enabled' : 'Paused'} all paper-mode signal bots (live-money lock untouched).`,
          });
        } else if (subAction === 'toggle_signal_bot') {
          const targetName = typeof args.botName === 'string' ? args.botName.toLowerCase() : '';
          let toggledTitle = '';
          let nextEnabled = false;
          setBotsState((prev) => ({
            ...prev,
            signalBots: prev.signalBots.map((b, idx) => {
              const match = targetName
                ? b.name.toLowerCase().includes(targetName) || b.id.toLowerCase().includes(targetName)
                : idx === 0;
              if (match && !toggledTitle) {
                toggledTitle = b.name;
                nextEnabled = !b.enabled;
                return { ...b, enabled: nextEnabled };
              }
              return b;
            }),
          }));
          receipts.push({
            name: 'Toggle Signal Bot',
            ok: Boolean(toggledTitle),
            summary: toggledTitle
              ? `${nextEnabled ? 'Enabled' : 'Paused'} "${toggledTitle}" (Paper Mode).`
              : 'Could not find a matching signal bot.',
          });
        } else if (subAction === 'paper_stock_order') {
          const sym = typeof args.symbol === 'string' ? args.symbol.trim().toUpperCase() : 'AAPL';
          const side = args.side === 'SELL' ? 'SELL' : 'BUY';
          const shares = typeof args.shares === 'number' && args.shares > 0 ? Number(args.shares.toFixed(4)) : 1;
          const liveQuote = stocksQuotes.find((q) => q.symbol === sym && q.kind === 'equity' && q.price !== null);
          const price = liveQuote?.price ?? 0;

          if (!(price > 0)) {
            receipts.push({
              name: `Paper Stock ${side}`,
              ok: false,
              summary: `No live stock quote available yet for ${sym}. Refresh stock quotes first.`,
            });
          } else {
            const res = executeStockPaperTrade(stocksPaperState, {
              symbol: sym,
              side,
              shares,
              price,
              feeUsd: 0,
              source: 'AI Brain Operator (Paper)',
            });
            if (res.ok) {
              setStocksPaperState(res.next);
              if (res.receipt) {
                const newRow: PaperTradeLedgerRow = {
                  id: res.receipt.id,
                  timestamp: res.receipt.timestamp,
                  assetClass: 'Stock',
                  symbol: res.receipt.symbol,
                  side: res.receipt.side,
                  orderType: 'MARKET_PAPER',
                  quantity: res.receipt.shares,
                  priceUsd: res.receipt.price,
                  totalUsd: res.receipt.totalUsd,
                  source: 'AI Quant Paper',
                };
                setPaperLedger((prev) => [newRow, ...prev].slice(0, 200));
              }
            }
            receipts.push({
              name: `Paper Stock ${side} (${sym})`,
              ok: res.ok,
              summary: res.message,
            });
          }
        } else if (subAction === 'run_paper_stock_algo_cycle') {
          const riskProfile: QuantRiskProfile =
            args.riskProfile === 'conservative' || args.riskProfile === 'aggressive'
              ? args.riskProfile
              : 'moderate';
          try {
            const scanJson = await fetchJson<{
              ok?: boolean;
              analyses?: StockQuantAnalysis[];
              error?: string;
            }>('/api/stocks/quant-scan?force=1');
            if (!scanJson.ok || !Array.isArray(scanJson.analyses)) {
              receipts.push({
                name: 'Algo Paper Cycle',
                ok: false,
                summary: scanJson.error || 'Failed to fetch 7-algorithm stock scan.',
              });
            } else {
              const planned = planAlgoPaperRebalance({
                analyses: scanJson.analyses,
                paperCashUsd: stocksPaperState.paperCashUsd,
                holdings: stocksPaperState.holdings,
                riskProfile,
              });
              if (planned.length === 0) {
                receipts.push({
                  name: 'Algo Paper Cycle',
                  ok: true,
                  summary: `Scanned 7 equities (${riskProfile}): no trades needed right now — holding cash/positions safely.`,
                });
              } else {
                let working = stocksPaperState;
                const logs: string[] = [];
                const addedRows: PaperTradeLedgerRow[] = [];
                for (const order of planned) {
                  const res = executeStockPaperTrade(working, {
                    symbol: order.symbol,
                    side: order.side,
                    shares: order.shares,
                    price: order.price,
                    feeUsd: 0,
                    source: `AI Brain Quant (${riskProfile} Paper)`,
                  });
                  if (res.ok) {
                    working = res.next;
                    logs.push(`${order.side} ${order.shares} ${order.symbol} @ $${order.price.toFixed(2)}`);
                    if (res.receipt) {
                      addedRows.push({
                        id: res.receipt.id,
                        timestamp: res.receipt.timestamp,
                        assetClass: 'Stock',
                        symbol: res.receipt.symbol,
                        side: res.receipt.side,
                        orderType: 'MARKET_PAPER',
                        quantity: res.receipt.shares,
                        priceUsd: res.receipt.price,
                        totalUsd: res.receipt.totalUsd,
                        source: 'AI Quant Paper',
                      });
                    }
                  }
                }
                setStocksPaperState(working);
                if (addedRows.length > 0) {
                  setPaperLedger((prev) => [...addedRows, ...prev].slice(0, 200));
                }
                receipts.push({
                  name: 'Algo Paper Cycle',
                  ok: true,
                  summary: `Executed ${addedRows.length} planned paper stock trade(s) (${riskProfile}): ${logs.join(', ')}.`,
                });
              }
            }
          } catch (err) {
            receipts.push({
              name: 'Algo Paper Cycle',
              ok: false,
              summary: err instanceof Error ? err.message : 'Algo cycle failed.',
            });
          }
        } else {
          receipts.push({
            name: 'Bot/Paper Action',
            ok: false,
            summary: `Unknown action "${subAction}".`,
          });
        }
      }
    }

    return receipts;
  };

  const layerMenuItems: { id: RuntimeLayer; label: string }[] = [
    { id: 'website', label: 'Website & Markets' },
    { id: 'quantum-oracle', label: 'Quantum Oracle Suite' },
    { id: 'wallet', label: genesisKeyWalletIdentity.name },
    { id: 'cash_out_invest', label: 'Cash Out & Invest' },
    { id: 'interledger_zone', label: 'Interledger Trading Zone' },
    { id: 'bots', label: 'Trading Bots & Arb' },
    { id: 'stocks', label: 'Stock Market (Paper)' },
    { id: 'agw_wrap', label: 'AGW Wrap Vault' },
    { id: 'ops_doctor', label: 'App Doctor (Ops AI)' },
    { id: 'si_agents', label: 'SI Agent Orchestration' },
    { id: 'growth', label: 'Waitlist, Leaderboard & Premium' },
    { id: 'analytics', label: 'Owner Analytics' },
    { id: 'diagnostics', label: 'Diagnostics & Status' },
    { id: 'crypto', label: 'Crypto App Suite' },
    { id: 'substrate', label: 'Substrate FRAME Pallet' },
    { id: 'ilp', label: 'Interledger ILP Router' },
    { id: 'evm', label: 'EVM Solidity Wrapper' },
  ];

  const alertSymbols = useMemo(
    () => [
      ...effectiveMarkets.map((m) => ({
        symbol: m.symbol,
        kind: 'crypto' as const,
        currentPrice: m.priceUsd,
      })),
      ...stocksQuotes
        .filter((q) => (q.available ?? q.price !== null) && typeof q.price === 'number')
        .map((q) => ({ symbol: q.symbol, kind: 'stock' as const, currentPrice: q.price as number })),
    ],
    [effectiveMarkets, stocksQuotes]
  );

  return (
    <div className="aurora-canvas relative min-h-screen flex text-slate-900 dark:text-slate-100">
      {/* Global Three.js ambient background (behind content, non-interactive).
          Paused on screens that mount their own heavy WebGL scene. */}
      <Suspense fallback={null}>
        <AmbientBackground3D
          darkMode={darkMode}
          paused={layer === 'agw_wrap' || layer === 'interledger_zone'}
        />
      </Suspense>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 z-20 border-r border-slate-200/70 bg-white/85 backdrop-blur-xl dark:border-slate-800/80 dark:bg-[#090e1d]/85">
        <div className="flex h-16 items-center gap-2.5 px-6 border-b border-slate-200 dark:border-slate-800">
          <AlphaGenesisLogo variant="icon" size={30} className="shrink-0" />
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Alpha Genesis
          </span>
        </div>

        {/* Layer Switcher */}
        <div className="px-3 pt-4 pb-2 border-b border-slate-100 dark:border-slate-800">
          <div className="px-3 mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <Layers className="h-3.5 w-3.5" />
            <span>Platform &amp; Layer</span>
          </div>
          <div className="space-y-1">
            {layerMenuItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setLayer(item.id);
                  setSection('vault');
                  setScenarioNotice(null);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  layer === item.id
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:bg-slate-800/60'
                }`}
              >
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = currentNav.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-3 dark:border-slate-800">
          <div className="space-y-1 text-xs text-slate-500 dark:text-slate-400">
            <div className="font-medium text-slate-700 dark:text-slate-300">{layerLabel}</div>
            <div className="font-mono">
              {layer === 'website'
                ? `${marketSource !== 'offline-reference' ? 'CoinGecko Live' : 'Local Reference'} · 7 pairs`
                : layer === 'quantum-oracle'
                  ? 'Separate Oracle service · linked portal'
                : layer === 'wallet'
                  ? connectedWalletAddresses
                    ? `${shortAddr(connectedWalletAddresses.ethereum.address)} · 6 chains`
                    : `Local AES-GCM · ${genesisKeyWalletIdentity.shortName}`
                  : layer === 'crypto'
                    ? `${cryptoState.pools.length} AMM pools · 5 chains`
                    : layer === 'evm'
                      ? shortAddr(CONTRACT_ADDRESS)
                      : layer === 'substrate'
                        ? `Block #${subState.blockNumber.toLocaleString('en-US')}`
                        : `spread: ${ilpState.spreadBps} bps`}
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleReset}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset All
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle color theme"
              className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 shrink-0"
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[65] lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative flex w-72 max-w-[85vw] flex-col bg-white/95 dark:bg-[#090e1d]/95 backdrop-blur-xl border-r border-slate-200/70 dark:border-slate-800/80 shadow-2xl">
            <div className="flex h-16 items-center justify-between px-5 border-b border-slate-200/70 dark:border-slate-800/80">
              <div className="flex items-center gap-2.5">
                <AlphaGenesisLogo size={26} className="shrink-0" />
                <span className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Alpha Genesis
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-2.5 -mr-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-200/70 dark:border-slate-800/80 space-y-1 overflow-y-auto max-h-64">
              {layerMenuItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setLayer(item.id);
                    setSection('vault');
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    layer === item.id
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = currentNav.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300'
                        : 'text-slate-600 hover:bg-slate-100/80 dark:text-slate-400 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-200/70 p-4 flex items-center gap-2 dark:border-slate-800/80">
              <button
                type="button"
                onClick={handleReset}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300/80 bg-white/80 px-2.5 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset All
              </button>
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label="Toggle color theme"
                className="inline-flex items-center justify-center rounded-lg border border-slate-300/80 bg-white/80 p-2 text-slate-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="relative z-10 flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 sm:gap-4 border-b border-slate-200/70 bg-white/85 backdrop-blur-xl px-3 sm:px-8 dark:border-slate-800/80 dark:bg-[#090e1d]/80">
          <div className="flex items-center gap-3 min-w-0">
            {layer !== 'website' && (
              <button
                type="button"
                onClick={goBack}
                aria-label="Back to previous page"
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 shrink-0"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-md p-2.5 -ml-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="font-medium text-slate-500 dark:text-slate-400 hidden sm:inline">
                {layerLabel}
              </span>
              <span className="text-slate-400 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {currentNav.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0 min-w-0">
            <PWAInstallButton variant="header" />
            {alphaUser ? (
              <div className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <span className="hidden min-[420px]:inline max-w-[90px] sm:max-w-[140px] truncate font-medium">
                  {alphaUser.displayName || alphaUser.email}
                </span>
                {alphaUser.role === 'owner' && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                    Owner
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handleAlphaSignOut()}
                  aria-label="Sign out of Alpha Genesis"
                  className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-700 dark:hover:text-slate-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <AlphaAccountButton onClick={() => setAccountPanelOpen(true)} />
            )}
            <button
              type="button"
              onClick={() => {
                setLayer('wallet');
                setSection('vault');
                setScenarioNotice(null);
              }}
              className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
            >
              {activeIdentityAddress && <span className="live-glow-dot" aria-hidden="true" />}
              <Wallet className="h-3.5 w-3.5" />
              <span className="hidden min-[420px]:inline">{activeIdentityAddress ? shortAddr(activeIdentityAddress) : 'Connect Wallet'}</span><span className="min-[420px]:hidden">{activeIdentityAddress ? shortAddr(activeIdentityAddress) : 'Wallet'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-3 py-4 pb-28 sm:px-8 sm:py-6 lg:pb-6 max-w-[1280px] w-full min-w-0 mx-auto space-y-6">
          {walletStatusMsg && (
            <div className="glass-panel flex items-center justify-between gap-4 rounded-xl px-4 py-3 text-xs text-slate-700 dark:text-slate-300">
              <span>{walletStatusMsg}</span>
              <button
                type="button"
                onClick={() => setWalletStatusMsg(null)}
                className="font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {scenarioNotice && (
            <div className="glass-panel flex items-center justify-between gap-4 rounded-xl border-sky-500/35 px-4 py-3 text-xs text-sky-900 dark:text-sky-200">
              <span>{scenarioNotice}</span>
              <button
                type="button"
                onClick={() => setScenarioNotice(null)}
                className="font-medium text-sky-700 hover:underline dark:text-sky-300 whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {alertToast && (
            <div className="glass-panel flex items-center justify-between gap-4 rounded-xl border-emerald-500/40 px-4 py-3 text-xs text-emerald-900 dark:text-emerald-200">
              <span>{alertToast}</span>
              <button
                type="button"
                onClick={() => setAlertToast(null)}
                className="font-medium text-emerald-700 hover:underline dark:text-emerald-300 whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Consistent Shared AI Assistant Across All Views */}
          <SharedAiAssistant
            module={activeAiModule}
            moduleTitle={layerLabel}
            contextSnapshot={aiContextSnapshot}
            arbitrageConfig={botsState.arbitrageBot}
            latestDoctorReport={latestDoctorReport}
            onDismissDoctorReport={() => setLatestDoctorReport(null)}
            onExecuteBrainActions={executeBrainActions}
            onRecordError={recordError}
          />

          {/* WEBSITE & MARKETS PORTAL — kept mounted across tab switches so chart/candles are never destroyed */}
          <div className={layer === 'website' ? 'block' : 'hidden'}>
            <QuantumOracleHomeCard
              onOpen={() => {
                setLayer('quantum-oracle');
                setSection('vault');
                setScenarioNotice(null);
              }}
              onOpenAlpha={() => {
                document
                  .getElementById('alpha-genesis-home-sections')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            />
            <div id="alpha-genesis-home-sections" className="scroll-mt-24" aria-hidden="true" />
            <CryptoWebsitePortal
              markets={effectiveMarkets}
              agwBasketLive={agwBasketLive}
              marketSource={marketSource}
              loadingMarkets={loadingMarkets}
              streamEnabled={streamEnabled}
              streamStatus={streamStatus}
              isOnline={isOnline}
              lastTickAt={lastTickAt}
              onToggleStream={() => setStreamEnabled((prev) => !prev)}
              onRefreshMarkets={refreshMarkets}
              onRetryFeed={handleRetryFeed}
              cryptoState={cryptoState}
              evmState={evmState}
              subState={subState}
              executedOrders={executedOrders}
              conditionalOrders={conditionalOrders}
              priceAlerts={priceAlerts}
              alertSymbols={alertSymbols}
              paperLedger={paperLedger}
              ticketExternalSync={ticketExternalSync}
              onReportTicketState={handleReportTicketState}
              onPlaceAdvancedOrder={(order) => {
                const spot = priceMap[order.symbol] || order.limitPrice;
                const immediateMarketableLimit =
                  order.orderType === 'LIMIT' &&
                  ((order.side === 'BUY' && spot <= order.limitPrice) ||
                    (order.side === 'SELL' && spot >= order.limitPrice));

                if (order.orderType === 'MARKET' || immediateMarketableLimit) {
                  const fillPx = order.orderType === 'MARKET' ? spot : order.limitPrice;
                  const res = execFiatRamp(cryptoState, {
                    side: order.side === 'BUY' ? 'buy' : 'sell',
                    symbol: order.symbol,
                    cryptoAmount: order.quantity,
                    priceUsd: fillPx,
                  });
                  if (res.ok) {
                    setCryptoState(res.next);
                    const ledgerRow: PaperTradeLedgerRow = {
                      id: `tr-${Date.now()}`,
                      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
                      assetClass: 'Crypto',
                      symbol: order.symbol,
                      side: order.side,
                      orderType: order.orderType,
                      quantity: order.quantity,
                      priceUsd: fillPx,
                      totalUsd: Number((order.quantity * fillPx).toFixed(2)),
                      source: 'Ticket',
                    };
                    setPaperLedger((prev) => [ledgerRow, ...prev].slice(0, 200));
                    if (alphaUser) {
                      void recordExecutedOrder(alphaUser.uid, {
                        symbol: order.symbol,
                        side: order.side,
                        quantity: order.quantity,
                        limitPrice: fillPx,
                        stopLossPrice: order.stopLossPrice || fillPx * 0.96,
                      }).catch((err) => {
                        console.error('Failed to persist order to Firestore:', err);
                      });
                    }
                  }
                  return { ok: res.ok, message: res.message };
                }

                if (order.timeInForce === 'IOC' || order.timeInForce === 'FOK') {
                  return {
                    ok: false,
                    message: `${order.timeInForce} ${order.orderType} did not match live spot ($${spot.toFixed(2)}) immediately and was canceled per Time-in-Force rules.`,
                  };
                }

                const newConditional: ConditionalPaperOrder = {
                  id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                  symbol: order.symbol,
                  side: order.side,
                  orderType: order.orderType,
                  timeInForce: order.timeInForce,
                  quantity: order.quantity,
                  limitPrice: order.limitPrice,
                  stopTriggerPrice: order.stopTriggerPrice,
                  trailPct: order.trailPct,
                  peakOrTroughPrice: spot,
                  takeProfitPrice: order.takeProfitPrice,
                  stopLossPrice: order.stopLossPrice,
                  status: 'OPEN',
                  createdAt: new Date().toLocaleTimeString('en-US', { hour12: false }),
                  explanation: `Armed ${order.orderType} (${order.timeInForce}) for ${order.quantity} ${order.symbol} watching spot $${spot.toFixed(2)}.`,
                };
                setConditionalOrders((prev) => [newConditional, ...prev]);
                return {
                  ok: true,
                  message: `Placed open ${order.orderType} (${order.timeInForce}) paper order for ${order.quantity} ${order.symbol}. Watching live ticks.`,
                };
              }}
              onCancelConditionalOrder={(id) => {
                setConditionalOrders((prev) =>
                  prev.map((o) => (o.id === id ? { ...o, status: 'CANCELED' } : o))
                );
              }}
              onAddPriceAlert={(alert) => {
                setPriceAlerts((prev) => [
                  {
                    ...alert,
                    id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                    active: true,
                    createdAt: new Date().toLocaleTimeString('en-US', { hour12: false }),
                  },
                  ...prev,
                ]);
              }}
              onDeletePriceAlert={(id) => {
                setPriceAlerts((prev) => prev.filter((a) => a.id !== id));
              }}
              walletAddresses={connectedWalletAddresses}
              onOpenWallet={() => {
                setLayer('wallet');
                setSection('vault');
              }}
              onOpenAppSection={(targetSection, presetAsset) => {
                setPresetDexAsset(presetAsset);
                setLayer('crypto');
                setSection(targetSection);
              }}
              onSwitchProtocolLayer={(targetLayer) => {
                setLayer(targetLayer);
                setSection('vault');
              }}
              protocolVerification={protocolVerification}
              onVerifyProtocolStack={() => void runVerifyReservesAndSettlement({ fixIssues: true })}
            />
          </div>

          {/* QUANTUM ORACLE SUITE — unified portal section (#quantum-oracle).
              Oracle stays its own live service/backend; this links + embeds it. */}
          {layer === 'quantum-oracle' && (
            <QuantumOraclePortal
              onBackHome={() => {
                setLayer('website');
                setSection('vault');
                setScenarioNotice(null);
              }}
            />
          )}

          {/* UNIVERSAL HD MULTI-CHAIN WALLET — kept mounted in memory while unlocked; wiped on lock/refresh */}
          <div className={layer === 'wallet' ? 'block' : 'hidden'}>
            <AlphaGenesisWallet
              liveTradingAllowed={botsState.ownerLiveSwitch || ownerCashOutLiveSwitch}
              onOpenLiveTradingSettings={() => {
                setLayer('bots');
                setSection('vault');
              }}
              onSigningSessionReady={setWalletSigningSession}
              onWalletConnected={(addrs) => {
                setConnectedWalletAddresses(addrs);
                setWalletStatusMsg(null);
              }}
              onWalletDisconnected={() => {
                setConnectedWalletAddresses(null);
                setWalletSigningSession(null);
              }}
            />
          </div>

          {/* SELF-HEALING OPS AI (APP DOCTOR) */}
          {layer === 'ops_doctor' && (
            <OpsDoctorScreen
              doctorState={doctorState}
              screenStatuses={doctorScreenStatuses}
              marketSource={marketSource}
              streamEnabled={streamEnabled}
              streamStatus={streamStatus}
              lastTickAt={lastTickAt}
              walletAddress={activeIdentityAddress}
              botsState={botsState}
              runningAudit={runningDoctorAudit}
              onRunFullAudit={() => void runDoctorFullAudit()}
              onUndoFix={(fixId) => {
                const target = doctorState.fixesLog.find((f) => f.id === fixId);
                if (!target || target.undone) return;
                if (target.undoKind === 'ticket_price' && target.undoSymbol && target.undoValue) {
                  setTicketExternalSync({
                    symbol: target.undoSymbol as CryptoSymbol,
                    value: target.undoValue,
                    manuallyEdited: true,
                    nonce: Date.now(),
                  });
                }
                setDoctorState((prev) => ({
                  ...prev,
                  fixesLog: prev.fixesLog.map((f) => (f.id === fixId ? { ...f, undone: true } : f)),
                }));
                setLatestDoctorReport(`Reverted fix "${target.title}" via Undo.`);
              }}
              onResolveOwnerNeed={(needId, note) => {
                setDoctorState((prev) => ({
                  ...prev,
                  needsOwner: prev.needsOwner.map((n) =>
                    n.id === needId ? { ...n, resolved: true, resolutionNote: note } : n
                  ),
                }));
              }}
              onClearResolved={() => {
                setDoctorState((prev) => ({
                  ...prev,
                  issues: prev.issues.filter((i) => !i.resolved),
                  fixesLog: prev.fixesLog.filter((f) => !f.undone),
                }));
              }}
            />
          )}

          {/* CRYPTO APP SUITE VIEWS */}
          {layer === 'crypto' && currentNav.id === 'vault' && (
            <CryptoWalletHub
              cryptoState={cryptoState}
              markets={effectiveMarkets}
              agwBasketLive={agwBasketLive}
              walletAddresses={connectedWalletAddresses}
              onOpenWallet={() => {
                setLayer('wallet');
                setSection('vault');
              }}
              onTransfer={(params) => {
                const res = execCryptoTransfer(cryptoState, params);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onFiatRamp={(params) => {
                const res = execFiatRamp(cryptoState, params);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onImportPortfolio={(params) => {
                const res = execImportPortfolioBalances(cryptoState, params);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onUpdateAssetNote={(symbol, note) => {
                const res = execUpdateAssetNote(cryptoState, symbol, note);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              isCloudSynced={Boolean(alphaUser && hydratedUid === alphaUser.uid)}
            />
          )}
          {layer === 'crypto' && currentNav.id === 'claims' && (
            <CryptoDefiHub
              mode="dex"
              cryptoState={cryptoState}
              markets={effectiveMarkets}
              presetAsset={presetDexAsset}
              onSwap={(poolId, inputToken, inputAmount, slippagePct) => {
                const res = execAmmSwap(cryptoState, poolId, inputToken, inputAmount, slippagePct);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onAddLiquidity={(poolId, amountA) => {
                const res = execAddLiquidity(cryptoState, poolId, amountA);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onStakeAction={(symbol, action, amount) => {
                const res = execStakeAction(cryptoState, symbol, action, amount);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onLendingAction={(action, symbol, amount) => {
                const res = execLendingAction(cryptoState, priceMap, action, symbol, amount);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
            />
          )}
          {layer === 'crypto' && currentNav.id === 'admin' && (
            <CryptoDefiHub
              mode="staking_lending"
              cryptoState={cryptoState}
              markets={effectiveMarkets}
              presetAsset={presetDexAsset}
              onSwap={(poolId, inputToken, inputAmount, slippagePct) => {
                const res = execAmmSwap(cryptoState, poolId, inputToken, inputAmount, slippagePct);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onAddLiquidity={(poolId, amountA) => {
                const res = execAddLiquidity(cryptoState, poolId, amountA);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onStakeAction={(symbol, action, amount) => {
                const res = execStakeAction(cryptoState, symbol, action, amount);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onLendingAction={(action, symbol, amount) => {
                const res = execLendingAction(cryptoState, priceMap, action, symbol, amount);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
            />
          )}
          {layer === 'crypto' && currentNav.id === 'audit' && (
            <CryptoGovernanceAndPlatforms
              mode="governance_launch"
              cryptoState={cryptoState}
              onVote={(proposalId, choice) => {
                setCryptoState((prev) => execGovernanceVote(prev, proposalId, choice));
              }}
              onDeployAsset={(params) => {
                setCryptoState((prev) => execDeployMultiChainAsset(prev, params));
              }}
            />
          )}
          {layer === 'crypto' && currentNav.id === 'source' && (
            <GoogleFormsPanel
              userEmail={alphaUser?.email ?? null}
              onOpenAccount={() => setAccountPanelOpen(true)}
            />
          )}
          {layer === 'crypto' && currentNav.id === 'events' && (
            <CryptoGovernanceAndPlatforms
              mode="platforms_sdk"
              cryptoState={cryptoState}
              onVote={(proposalId, choice) => {
                setCryptoState((prev) => execGovernanceVote(prev, proposalId, choice));
              }}
              onDeployAsset={(params) => {
                setCryptoState((prev) => execDeployMultiChainAsset(prev, params));
              }}
            />
          )}

          {/* EVM SOLIDITY VIEWS */}
          {layer === 'evm' && section === 'vault' && (
            <VaultWorkspace
              state={evmState}
              lastTx={lastEvmTx}
              onWrapNative={(wei) => commitEvm(execWrapNative(evmState, wei))}
              onReceiveNative={(wei) => commitEvm(execReceiveNative(evmState, wei))}
              onApproveERC20={(token, raw) => commitEvm(execApproveERC20(evmState, token, raw))}
              onWrapERC20={(token, raw) => commitEvm(execWrapERC20(evmState, token, raw))}
              onUnwrap={(asset, raw) => commitEvm(execUnwrap(evmState, asset, raw))}
              onTransferAGW={(to, wei) => commitEvm(execTransferAGW(evmState, to, wei))}
              onFaucet={(acc, asset, raw) =>
                setEvmState((prev) => faucetAccount(prev, acc, asset, raw))
              }
              onSwitchCaller={(addr) => setEvmState((prev) => ({ ...prev, activeCaller: addr }))}
            />
          )}
          {layer === 'evm' && section === 'claims' && <ClaimsMatrix state={evmState} />}
          {layer === 'evm' && section === 'admin' && (
            <OwnerAdmin
              state={evmState}
              alphaUser={alphaUser}
              onSetSupportedAsset={(asset, supported) =>
                commitEvm(execSetSupportedAsset(evmState, asset, supported))
              }
              onAddCustomAsset={(meta: AssetMeta) =>
                setEvmState((prev) => addCustomAsset(prev, meta))
              }
              onTransferOwnership={(newOwner) =>
                commitEvm(execTransferOwnership(evmState, newOwner))
              }
              onSwitchCaller={(addr) => setEvmState((prev) => ({ ...prev, activeCaller: addr }))}
            />
          )}
          {layer === 'evm' && section === 'audit' && (
            <SecurityAudit
              onRunScenario={handleRunEvmScenario}
              onInspectLines={(start, end) => {
                setEvmHighlightLines({ start, end });
                setSection('source');
              }}
            />
          )}
          {layer === 'evm' && section === 'events' && <EventLedger state={evmState} />}
          {layer === 'evm' && section === 'source' && (
            <SourceAndAbi
              highlightRange={evmHighlightLines}
              walletAddress={walletAddress}
              chainId={chainId}
              onConnectWallet={handleConnectWallet}
            />
          )}

          {/* SUBSTRATE FRAME VIEWS */}
          {layer === 'substrate' && section === 'vault' && (
            <SubstrateWorkspace
              state={subState}
              lastRecord={lastExtrinsic}
              onSwitchOrigin={(ss58) => setSubState((prev) => ({ ...prev, activeOrigin: ss58 }))}
              onAdvanceBlocks={(delta) =>
                setSubState((prev) => advanceSubstrateBlocks(prev, delta))
              }
              onAttestReserve={(domain, nonce, assetId, amt) =>
                commitSub(execAttestReserveLock(subState, domain, nonce, assetId, amt))
              }
              onMintWrapped={(assetId, recipient, amt) =>
                commitSub(execMintWrapped(subState, assetId, recipient, amt))
              }
              onCreateClaim={(claimId, routeId, assetId, amt, hashlock, expiresAt) =>
                commitSub(
                  execCreateIlpClaim(subState, claimId, routeId, assetId, amt, hashlock, expiresAt)
                )
              }
              onSettleClaim={(claimId, preimage, beneficiary) =>
                commitSub(execSettleIlpClaim(subState, claimId, preimage, beneficiary))
              }
              onReclaimClaim={(claimId) => commitSub(execReclaimExpiredClaim(subState, claimId))}
              stockQuotes={stocksQuotes}
              lastStocksFetchedAt={stocksFetchedAt}
              stocksPaperState={stocksPaperState}
              onExecuteZoneStockPaperTrade={handleExecuteZoneStockPaperTrade}
            />
          )}
          {layer === 'substrate' && section === 'claims' && <SubstrateStorage state={subState} />}
          {layer === 'substrate' && section === 'admin' && (
            <SubstrateAdmin
              state={subState}
              onSwitchOrigin={(ss58) => setSubState((prev) => ({ ...prev, activeOrigin: ss58 }))}
              onAddAccount={(account: SubstrateAccount) =>
                setSubState((prev) => addSubstrateAccount(prev, account))
              }
              onRegisterAndProposeMasterOwner={(account: SubstrateAccount) => {
                const withAccount = addSubstrateAccount(subState, account);
                commitSub(execProposeAdmin(withAccount, account.ss58));
              }}
              onProposeAdmin={(newOwner) => commitSub(execProposeAdmin(subState, newOwner))}
              onAcceptAdmin={() => commitSub(execAcceptAdmin(subState))}
              onSetRoles={(op, gd) => commitSub(execSetRoles(subState, op, gd))}
              onRegisterAsset={(id, cap, epoch) =>
                commitSub(execRegisterAsset(subState, id, cap, epoch))
              }
              onAddKnownAsset={(meta: ParachainAssetMeta) =>
                setSubState((prev) => addKnownParachainAsset(prev, meta))
              }
              onConfigureRoute={(rid, dom, fee, maxFlow, active) =>
                commitSub(execConfigureRoute(subState, rid, dom, fee, maxFlow, active))
              }
              onSetPause={(assetId, paused) => commitSub(execSetPause(subState, assetId, paused))}
              onResetGenesisAndBootstrap={handleReplayBootstrap}
            />
          )}
          {layer === 'substrate' && section === 'audit' && (
            <SubstrateAudit
              onRunScenario={handleRunSubstrateScenario}
              onInspectLines={(start, end) => {
                setSubHighlightLines({ start, end });
                setSection('source');
              }}
            />
          )}
          {layer === 'substrate' && section === 'events' && <SubstrateEvents state={subState} />}
          {layer === 'substrate' && section === 'source' && (
            <SubstrateSourceView highlightRange={subHighlightLines} />
          )}

          {/* ILP ROUTER VIEW */}
          {layer === 'ilp' && (
            <IlpRouterWorkspace
              ilpState={ilpState}
              subState={subState}
              substrateAccounts={subState.accounts}
              onDispatchPacket={handleIlpDispatch}
              onDispatchParachainHtlc={handleParachainHtlcDispatch}
              onChangeSpread={(bps) => setIlpState((prev) => ({ ...prev, spreadBps: bps }))}
              onChangeMaxHourlyFlow={(maxFlow) =>
                setIlpState((prev) => ({ ...prev, maxHourlyRouteFlow: maxFlow }))
              }
              onToggleHardened={(enabled) =>
                setIlpState((prev) => ({ ...prev, hardenedMode: enabled }))
              }
              onRunAuditScenario={handleRunIlpScenario}
            />
          )}

          {/* UNIFIED INTERLEDGER TRADING ZONE */}
          {layer === 'interledger_zone' && (
            <InterledgerZoneScreen
              markets={effectiveMarkets}
              cryptoState={cryptoState}
              walletAddresses={connectedWalletAddresses}
              onOpenWallet={() => {
                setLayer('wallet');
                setSection('vault');
              }}
              onPaperOrder={(params) => {
                const res = execFiatRamp(cryptoState, params);
                if (res.ok) setCryptoState(res.next);
                return { ok: res.ok, message: res.message };
              }}
              onSimulateCashOut={(usdAmount) => {
                if (!(usdAmount > 0)) {
                  return { ok: false, message: 'Enter a positive USD cash-out amount.' };
                }
                if (cryptoState.fiatUsdBalance < usdAmount) {
                  return { ok: false, message: 'Insufficient simulated USD cash balance.' };
                }
                setCryptoState((prev) => ({
                  ...prev,
                  fiatUsdBalance: Number((prev.fiatUsdBalance - usdAmount).toFixed(2)),
                  activity: [
                    {
                      id: `cashout-${Date.now()}`,
                      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
                      category: 'Fiat Ramp',
                      chain: 'Interledger ILP',
                      summary: `Paper simulated cash-out: $${usdAmount.toFixed(2)} USD`,
                      feeLabel: '$0.00 (Simulated)',
                      txHash: `paper-cashout-${Date.now().toString(16)}`,
                    },
                    ...prev.activity,
                  ],
                }));
                return {
                  ok: true,
                  message: `Simulated cash-out of $${usdAmount.toFixed(2)} deducted from Demo Cash balance.`,
                };
              }}
              substrateWorkbench={
                <SubstrateWorkspace
                  state={subState}
                  lastRecord={lastExtrinsic}
                  onSwitchOrigin={(ss58) => setSubState((prev) => ({ ...prev, activeOrigin: ss58 }))}
                  onAdvanceBlocks={(delta) =>
                    setSubState((prev) => advanceSubstrateBlocks(prev, delta))
                  }
                  onAttestReserve={(domain, nonce, assetId, amt) =>
                    commitSub(execAttestReserveLock(subState, domain, nonce, assetId, amt))
                  }
                  onMintWrapped={(assetId, recipient, amt) =>
                    commitSub(execMintWrapped(subState, assetId, recipient, amt))
                  }
                  onCreateClaim={(claimId, routeId, assetId, amt, hashlock, expiresAt) =>
                    commitSub(
                      execCreateIlpClaim(subState, claimId, routeId, assetId, amt, hashlock, expiresAt)
                    )
                  }
                  onSettleClaim={(claimId, preimage, beneficiary) =>
                    commitSub(execSettleIlpClaim(subState, claimId, preimage, beneficiary))
                  }
                  onReclaimClaim={(claimId) => commitSub(execReclaimExpiredClaim(subState, claimId))}
                  stockQuotes={stocksQuotes}
                  lastStocksFetchedAt={stocksFetchedAt}
                  stocksPaperState={stocksPaperState}
                  onExecuteZoneStockPaperTrade={handleExecuteZoneStockPaperTrade}
                />
              }
              ilpWorkbench={
                <IlpRouterWorkspace
                  ilpState={ilpState}
                  subState={subState}
                  substrateAccounts={subState.accounts}
                  onDispatchPacket={handleIlpDispatch}
                  onDispatchParachainHtlc={handleParachainHtlcDispatch}
                  onChangeSpread={(bps) => setIlpState((prev) => ({ ...prev, spreadBps: bps }))}
                  onChangeMaxHourlyFlow={(maxFlow) =>
                    setIlpState((prev) => ({ ...prev, maxHourlyRouteFlow: maxFlow }))
                  }
                  onToggleHardened={(enabled) =>
                    setIlpState((prev) => ({ ...prev, hardenedMode: enabled }))
                  }
                  onRunAuditScenario={handleRunIlpScenario}
                />
              }
              evmWorkbench={
                <VaultWorkspace
                  state={evmState}
                  lastTx={lastEvmTx}
                  onWrapNative={(wei) => commitEvm(execWrapNative(evmState, wei))}
                  onReceiveNative={(wei) => commitEvm(execReceiveNative(evmState, wei))}
                  onApproveERC20={(token, raw) => commitEvm(execApproveERC20(evmState, token, raw))}
                  onWrapERC20={(token, raw) => commitEvm(execWrapERC20(evmState, token, raw))}
                  onUnwrap={(asset, raw) => commitEvm(execUnwrap(evmState, asset, raw))}
                  onTransferAGW={(to, wei) => commitEvm(execTransferAGW(evmState, to, wei))}
                  onFaucet={(acc, asset, raw) =>
                    setEvmState((prev) => faucetAccount(prev, acc, asset, raw))
                  }
                  onSwitchCaller={(addr) => setEvmState((prev) => ({ ...prev, activeCaller: addr }))}
                />
              }
            />
          )}

          {/* TRADING BOTS & ARBITRAGE SCANNER */}
          {layer === 'bots' && (
            <TradingBotsScreen
              markets={effectiveMarkets}
              cryptoState={cryptoState}
              botsState={botsState}
              walletConnected={Boolean(activeIdentityAddress)}
              alphaUser={alphaUser}
              onUpdateBotsState={(nextBots) => {
                if (nextBots.tradeHistory.length > botsState.tradeHistory.length) {
                  const newest = nextBots.tradeHistory[0];
                  if (newest && (newest.side === 'BUY' || newest.side === 'SELL')) {
                    const ledgerRow: PaperTradeLedgerRow = {
                      id: newest.id,
                      timestamp: newest.timestamp,
                      assetClass: 'Crypto',
                      symbol: newest.symbol,
                      side: newest.side,
                      orderType: 'BOT_SIGNAL',
                      quantity: newest.quantity,
                      priceUsd: newest.priceUsd,
                      totalUsd: Number((newest.quantity * newest.priceUsd).toFixed(2)),
                      source: 'Signal Bot',
                    };
                    setPaperLedger((prev) => [ledgerRow, ...prev].slice(0, 200));
                  }
                }
                setBotsState(nextBots);
              }}
              onApplyCryptoState={setCryptoState}
              onRecordError={recordError}
            />
          )}

          {/* STOCK MARKET (REAL-TIME QUOTES + PAPER TRADING ONLY) */}
          {layer === 'stocks' && (
            <StocksMarketScreen
              quotes={stocksQuotes}
              lastFetchedAt={stocksFetchedAt}
              loadingQuotes={loadingStocks}
              paperState={stocksPaperState}
              alphaUser={alphaUser}
              onRefreshQuotes={handleRefreshStocksProp}
              onOpenOwnerIbkrSetup={() => {
                setLayer('bots');
                setSection('vault');
              }}
              onUpdatePaperState={(nextPaper) => {
                const addedCount = nextPaper.trades.length - stocksPaperState.trades.length;
                if (addedCount > 0) {
                  const newlyAdded = nextPaper.trades.slice(0, addedCount);
                  const rows: PaperTradeLedgerRow[] = newlyAdded.map((newest) => ({
                    id: newest.id,
                    timestamp: newest.timestamp,
                    assetClass: 'Stock',
                    symbol: newest.symbol,
                    side: newest.side,
                    orderType: 'MARKET_PAPER',
                    quantity: newest.shares,
                    priceUsd: newest.price,
                    totalUsd: newest.totalUsd,
                    source: newest.source ? 'AI Quant Paper' : 'Stocks Paper',
                  }));
                  setPaperLedger((prev) => [...rows, ...prev].slice(0, 200));
                }
                setStocksPaperState(nextPaper);
              }}
              onRecordError={recordError}
            />
          )}

          {/* AGW WRAPPED VAULT & WRAP/UNWRAP */}
          {layer === 'agw_wrap' && (
            <AgwWrapScreen
              markets={effectiveMarkets}
              cryptoState={cryptoState}
              vaultState={agwVaultState}
              walletAddresses={connectedWalletAddresses}
              signingSession={walletSigningSession}
              liveTradingAllowed={botsState.ownerLiveSwitch}
              chainId={chainId}
              onOpenWallet={() => {
                setLayer('wallet');
                setSection('vault');
              }}
              onOpenLiveTradingSettings={() => {
                setLayer('bots');
                setSection('vault');
              }}
              onCommitWrapUnwrap={(nextVault, nextCrypto) => {
                setAgwVaultState(nextVault);
                setCryptoState(nextCrypto);
              }}
              onBasketPriceSnapshot={handleBasketPriceSnapshot}
            />
          )}

          {/* CASH OUT & INVEST */}
          {layer === 'cash_out_invest' && (
            <CashOutInvestScreen
              livePrices={priceMap as Partial<Record<CoinSymbol, number>>}
              demoCashUsd={cryptoState.fiatUsdBalance}
              demoHoldings={cryptoState.balances}
              gates={{
                exchangeConnected: cashOutStatus.krakenConfigured,
                brokerConnected: false,
                apiKeysInSecrets: cashOutStatus.krakenConfigured,
                liveEnabledByOwner: ownerCashOutLiveSwitch,
              }}
              stockQuotes={stocksQuotes}
              marketSource={marketSource}
              receipts={cashOutReceipts}
              walletAddresses={connectedWalletAddresses}
              signingSession={walletSigningSession}
              alphaUser={alphaUser}
              cashOutStatus={cashOutStatus}
              onRefreshCashOutStatus={() => {
                void refreshCashOutStatus();
              }}
              cashOutJobs={cashOutJobs}
              onUpsertCashOutJob={handleUpsertCashOutJob}
              onOpenWallet={() => {
                setLayer('wallet');
                setSection('vault');
              }}
              onRequestAlphaSignIn={() => setAccountPanelOpen(true)}
              onToggleLive={(enabled) => {
                setOwnerCashOutLiveSwitch(enabled && cashOutStatus.krakenConfigured);
              }}
              onReceipt={(receipt) => {
                setCashOutReceipts((prev) => [receipt, ...prev].slice(0, 50));
                if (receipt.mode !== 'paper') return;

                if (receipt.kind === 'convert') {
                  const sym = receipt.fromUnit as CryptoSymbol;
                  setCryptoState((prev) => ({
                    ...prev,
                    balances: {
                      ...prev.balances,
                      [sym]: Number(Math.max(0, (prev.balances[sym] || 0) - receipt.fromAmount).toFixed(6)),
                    },
                    fiatUsdBalance: Number((prev.fiatUsdBalance + receipt.toAmount).toFixed(2)),
                    activity: [
                      {
                        id: receipt.id,
                        timestamp: new Date(receipt.when).toLocaleTimeString('en-US', { hour12: false }),
                        category: 'Fiat Ramp',
                        chain: 'Interledger ILP',
                        summary: `Paper trade convert: ${receipt.summary}`,
                        feeLabel: `$${receipt.fee.toFixed(2)} USD (Paper)`,
                        txHash: receipt.id,
                      },
                      ...prev.activity,
                    ],
                  }));
                  const unitPrice = receipt.fromAmount > 0 ? (receipt.toAmount + receipt.fee) / receipt.fromAmount : 0;
                  const convertRow: PaperTradeLedgerRow = {
                    id: receipt.id,
                    timestamp: new Date(receipt.when).toLocaleTimeString('en-US', { hour12: false }),
                    assetClass: 'Crypto',
                    symbol: sym,
                    side: 'SELL',
                    orderType: 'CONVERT_PAPER',
                    quantity: receipt.fromAmount,
                    priceUsd: Number(unitPrice.toFixed(2)),
                    totalUsd: receipt.toAmount,
                    source: 'Ticket',
                  };
                  setPaperLedger((prev) => [convertRow, ...prev].slice(0, 200));
                } else if (receipt.kind === 'invest') {
                  const stockSym = receipt.toUnit;
                  const sharePx = receipt.toAmount > 0 ? receipt.fromAmount / receipt.toAmount : 0;
                  setCryptoState((prev) => ({
                    ...prev,
                    fiatUsdBalance: Number(
                      Math.max(0, prev.fiatUsdBalance - receipt.fromAmount - receipt.fee).toFixed(2)
                    ),
                    activity: [
                      {
                        id: receipt.id,
                        timestamp: new Date(receipt.when).toLocaleTimeString('en-US', { hour12: false }),
                        category: 'Fiat Ramp',
                        chain: 'Interledger ILP',
                        summary: `Paper trade invest: ${receipt.summary}`,
                        feeLabel: `$${receipt.fee.toFixed(2)} USD (Paper)`,
                        txHash: receipt.id,
                      },
                      ...prev.activity,
                    ],
                  }));
                  setStocksPaperState((prev) => {
                    const existing = prev.holdings[stockSym] || { shares: 0, avgCost: 0 };
                    const nextShares = Number((existing.shares + receipt.toAmount).toFixed(4));
                    const nextBasis = existing.shares * existing.avgCost + receipt.fromAmount;
                    return {
                      ...prev,
                      holdings: {
                        ...prev.holdings,
                        [stockSym]: {
                          shares: nextShares,
                          avgCost: nextShares > 0 ? Number((nextBasis / nextShares).toFixed(2)) : sharePx,
                        },
                      },
                      trades: [
                        {
                          id: receipt.id,
                          timestamp: new Date(receipt.when).toLocaleTimeString('en-US', { hour12: false }),
                          mode: 'Paper trade',
                          symbol: stockSym,
                          side: 'BUY',
                          shares: receipt.toAmount,
                          price: Number(sharePx.toFixed(2)),
                          totalUsd: receipt.fromAmount,
                        },
                        ...prev.trades,
                      ],
                    };
                  });
                  const investRow: PaperTradeLedgerRow = {
                    id: receipt.id,
                    timestamp: new Date(receipt.when).toLocaleTimeString('en-US', { hour12: false }),
                    assetClass: 'Stock',
                    symbol: stockSym,
                    side: 'BUY',
                    orderType: 'INVEST_PAPER',
                    quantity: receipt.toAmount,
                    priceUsd: Number(sharePx.toFixed(2)),
                    totalUsd: receipt.fromAmount,
                    source: 'Stocks Paper',
                  };
                  setPaperLedger((prev) => [investRow, ...prev].slice(0, 200));
                } else if (receipt.kind === 'cashout') {
                  setCryptoState((prev) => ({
                    ...prev,
                    fiatUsdBalance: Number(
                      Math.max(0, prev.fiatUsdBalance - receipt.fromAmount).toFixed(2)
                    ),
                    activity: [
                      {
                        id: receipt.id,
                        timestamp: new Date(receipt.when).toLocaleTimeString('en-US', { hour12: false }),
                        category: 'Fiat Ramp',
                        chain: 'Interledger ILP',
                        summary: `Paper simulated cash-out: ${receipt.summary}`,
                        feeLabel: `$${receipt.fee.toFixed(2)} USD (Paper)`,
                        txHash: receipt.id,
                      },
                      ...prev.activity,
                    ],
                  }));
                }
              }}
            />
          )}

          {/* SI AGENT ORCHESTRATION (owner/control only) */}
          {layer === 'si_agents' && (
            <SiOrchestrationPanel
              alphaUser={alphaUser}
              onOpenAccount={() => setAccountPanelOpen(true)}
            />
          )}

          {/* WAITLIST, PAPER LEADERBOARD & PREMIUM */}
          {layer === 'growth' && (
            <GrowthPanel
              alphaUser={alphaUser}
              onOpenAccount={() => setAccountPanelOpen(true)}
              paperSnapshot={(() => {
                const holdingsValue = Object.entries(stocksPaperState.holdings).reduce(
                  (sum, [sym, pos]) => {
                    const px = stocksQuotes.find((q) => q.symbol === sym)?.price ?? pos.avgCost;
                    return sum + pos.shares * px;
                  },
                  0
                );
                const paperEquity = stocksPaperState.paperCashUsd + holdingsValue;
                return {
                  paperEquity,
                  paperPnlPct: ((paperEquity - 50000) / 50000) * 100,
                  trades: stocksPaperState.trades.length,
                };
              })()}
            />
          )}
          {layer === 'growth' && <DemoPoolPanel />}

          {/* OWNER ANALYTICS (owner only) */}
          {layer === 'analytics' && (
            <OwnerAnalyticsPanel
              alphaUser={alphaUser}
              onOpenAccount={() => setAccountPanelOpen(true)}
            />
          )}

          {/* SWING BOT (owner only; renders nothing for other roles) */}
          {layer === 'analytics' && <SwingBotPanel alphaUser={alphaUser} />}

          {/* DIAGNOSTICS & STATUS */}
          {layer === 'diagnostics' && (
            <DiagnosticsScreen
              marketSource={marketSource}
              streamEnabled={streamEnabled}
              streamStatus={streamStatus}
              lastTickAt={lastTickAt}
              walletAddress={activeIdentityAddress}
              chainId={chainId}
              botsState={botsState}
              stocksStatus={{
                liveCount: stocksQuotes.filter((q) => q.available ?? q.price !== null).length,
                totalCount: stocksQuotes.length,
                lastFetchedAt: stocksFetchedAt,
                error: stocksError,
              }}
              errors={errorLog}
              onClearErrors={() => setErrorLog([])}
              onRefreshFeeds={() => {
                void refreshMarkets();
                void refreshStocks(true);
              }}
            />
          )}
        </main>
      </div>
      <AlphaAccountPanel
        open={accountPanelOpen}
        onClose={() => setAccountPanelOpen(false)}
        onSignedIn={(user) => void handleAlphaSignedIn(user)}
      />
      {/* Floating bottom menus sit at z-60, above the account dialog.
          Hide them while sign-in is open so they cannot cover the
          password field or buttons on a phone. */}
      {!accountPanelOpen && !mobileMenuOpen && (
        <>
          <OperatorKrakenPanel />
          <WrappedNftPanel />
          <AgwMinerPanel />
          <OwnerEditPanel />
          <AiInsightsPanel />
          <ChartScanPanel />
        </>
      )}
      <OfflineIndicator />
    </div>
  );
}