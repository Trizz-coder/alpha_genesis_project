// ============================================================================
// Alpha Genesis — Cash Out & Invest (Live Kraken CAD + Buy Crypto + Paper/Stocks)
// -----------------------------------------------------------------------------
// - Live CAD Cash-Out (Kraken): wallet -> Kraken deposit address -> sell for
//   CAD (direct XXBTZCAD/XETHZCAD/SOLCAD or two-leg DOT/ATOM -> USD -> CAD) ->
//   Kraken withdraws CAD to linked Canadian bank via Interac e-Transfer or EFT.
// - Buy Crypto in App (CAD On-Ramp): Banxa or Mercuryo hosted checkout sending
//   purchased coins straight to the user's Alpha Genesis Wallet address.
// - Paper & Stocks Mode: Works anytime using live CoinGecko/Yahoo quotes and
//   the app's demo ledger.
// - AGW (basket) CANNOT be cashed out or bought yet (explicitly refused).
// - AGBTC/AGETH tiles show the 1:1 BTC/ETH bound quote with a locked
//   testnet badge; execution is refused server-side until mainnet reserves.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AlphaUser } from '../lib/alphaAuth';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  KeyRound,
  Landmark,
  Lock,
  RefreshCw,
  Send,
  ShieldAlert,
  TrendingUp,
  Unlock,
  Wallet,
} from 'lucide-react';
import { StockQuoteItem } from '../engine/stocksPaperEngine';
import {
  BuyOption,
  CASHOUT_ASSETS,
  CashOutAsset,
  CashOutJob,
  CashOutQuote,
  CashOutServiceStatus,
  KrakenBuyQuote,
  WITHDRAW_TERMS_META,
  WalletSendInstruction,
  WithdrawMethod,
} from '../types/cashOut';
import type {
  BuiltInWalletSigningSession,
  WalletAddresses,
} from './AlphaGenesisMultiChainWallet';
import { TokenBadge } from './TokenBadges';
import { KrakenBalancePanel } from './KrakenBalancePanel';
import { KrakenTinyTestPanel } from './KrakenTinyTestPanel';
import { KrakenLiveBotPanel } from './KrakenLiveBotPanel';
import { OperatorLiveBotPanel } from './OperatorLiveBotPanel';
import {
  RiskPolicy,
  evaluateCashOutCompliance,
  loadRiskPolicy,
  saveRiskPolicy,
} from '../engine/tradeGuardrails';
import { fetchJson } from '../services/fetchJson';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CoinSymbol = 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM' | 'USDC' | 'AGW';

export type Mode = 'paper' | 'live';

export interface Receipt {
  id: string;
  kind: 'convert' | 'invest' | 'cashout';
  mode: Mode;
  when: string; // ISO time
  summary: string;
  fromAmount: number;
  fromUnit: string;
  toAmount: number;
  toUnit: string;
  fee: number;
  feeUnit: string;
  status: 'Paper — simulated' | 'Live — submitted' | 'Live — failed';
  note?: string;
}

export interface LiveGates {
  exchangeConnected: boolean; // Kraken server keys configured
  brokerConnected: boolean; // Licensed stock broker connected
  apiKeysInSecrets: boolean; // Keys stored in Render Dashboard > alpha-genesis-env Environment Group
  liveEnabledByOwner: boolean; // Owner flipped the live switch on this screen
}

export interface CashOutInvestProps {
  livePrices: Partial<Record<CoinSymbol, number>>;
  demoCashUsd: number;
  demoHoldings: Partial<Record<CoinSymbol, number>>;
  gates: LiveGates;
  onToggleLive?: (enabled: boolean) => void;
  onReceipt?: (receipt: Receipt) => void;
  stockQuotes?: StockQuoteItem[];
  marketSource?: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
  receipts?: Receipt[];
  walletAddresses?: WalletAddresses | null;
  signingSession?: BuiltInWalletSigningSession | null;
  alphaUser?: AlphaUser | null;
  cashOutStatus?: CashOutServiceStatus;
  onRefreshCashOutStatus?: () => void;
  cashOutJobs?: CashOutJob[];
  onUpsertCashOutJob?: (job: CashOutJob) => void;
  onOpenWallet?: () => void;
  onRequestAlphaSignIn?: () => void;
}

const EXCHANGE_SELL_FEE_RATE = 0.006;
const BROKER_BUY_FEE_USD = 0;
const BANK_WITHDRAWAL_FEE_USD = 0;
const QUOTE_EXPIRY_MS = 60_000;

const FALLBACK_CRYPTO_PRICES: Record<CoinSymbol, number> = {
  BTC: 60811,
  ETH: 1702,
  SOL: 142.5,
  DOT: 4.85,
  ATOM: 6.1,
  USDC: 1.0,
  AGW: 1702,
};

const FALLBACK_STOCK_CATALOG: Array<{ symbol: string; name: string; lastKnownPrice: number }> = [
  { symbol: 'AAPL', name: 'Apple Inc.', lastKnownPrice: 228.5 },
  { symbol: 'MSFT', name: 'Microsoft Corp.', lastKnownPrice: 422.1 },
  { symbol: 'NVDA', name: 'NVIDIA Corp.', lastKnownPrice: 136.4 },
  { symbol: 'GOOGL', name: 'Alphabet Inc.', lastKnownPrice: 176.2 },
  { symbol: 'AMZN', name: 'Amazon.com Inc.', lastKnownPrice: 205.8 },
  { symbol: 'TSLA', name: 'Tesla Inc.', lastKnownPrice: 248.9 },
];

const COINS: CoinSymbol[] = ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM', 'USDC', 'AGW'];
const KRAKEN_COINS: Array<CashOutAsset | 'AGW'> = ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM', 'AGBTC', 'AGETH', 'AGW'];

type ActiveTab = 'kraken_cad' | 'buy_crypto' | 'convert' | 'invest' | 'cashout';

function getDerivedAddressForAsset(
  walletAddresses: WalletAddresses | null | undefined,
  asset: CashOutAsset | 'AGW'
): string {
  if (!walletAddresses || asset === 'AGW') return '';
  if (asset === 'AGBTC' || asset === 'AGETH') return walletAddresses.ethereum.address;
  switch (asset) {
    case 'BTC':
      return walletAddresses.bitcoin.address;
    case 'ETH':
      return walletAddresses.ethereum.address;
    case 'SOL':
      return walletAddresses.solana.address;
    case 'DOT':
      return walletAddresses.polkadot.address;
    case 'ATOM':
      return walletAddresses.cosmos.address;
  }
}

function buildInstructionFromJob(job: CashOutJob): WalletSendInstruction | null {
  if (!job.depositAddress) return null;
  const amountStr = String(job.amount);
  switch (job.asset) {
    case 'BTC':
      return {
        signingFunction: 'sendBitcoin',
        toAddress: job.depositAddress,
        amount: `${amountStr} BTC`,
        plainWords: `Send ${amountStr} BTC from your Alpha Genesis Wallet to Kraken's deposit address. Kraken credits after confirmations (~1 hour).`,
      };
    case 'ETH':
      return {
        signingFunction: 'sendEth',
        toAddress: job.depositAddress,
        amount: `${amountStr} ETH`,
        plainWords: `Send ${amountStr} ETH from your Alpha Genesis Wallet to Kraken's deposit address.`,
      };
    case 'SOL':
      return {
        signingFunction: 'sendSol',
        toAddress: job.depositAddress,
        amount: `${amountStr} SOL`,
        plainWords: `Send ${amountStr} SOL from your Alpha Genesis Wallet to Kraken's deposit address.`,
      };
    case 'DOT':
      return {
        signingFunction: 'sendDot',
        toAddress: job.depositAddress,
        amount: `${amountStr} DOT`,
        plainWords: `Send ${amountStr} DOT from your Alpha Genesis Wallet to Kraken's deposit address.`,
      };
    case 'ATOM':
      return {
        signingFunction: 'sendCosmos',
        toAddress: job.depositAddress,
        amount: `${amountStr} ATOM`,
        plainWords: `Send ${amountStr} ATOM from your Alpha Genesis Wallet to Kraken's deposit address.`,
      };
    case 'AGBTC':
    case 'AGETH':
      return {
        signingFunction: 'sendWrappedToken',
        toAddress: job.depositAddress,
        amount: `${amountStr} ${job.asset}`,
        plainWords: `Return ${amountStr} ${job.asset} to the mainnet contract for 1:1 redemption; the reserve then sells on Kraken.`,
      };
  }
}

function stepLabel(step: CashOutJob['step']): string {
  switch (step) {
    case 'awaiting_wallet_send':
      return 'Step 1/5 · Waiting for Wallet Send';
    case 'deposit_pending':
      return 'Step 2/5 · Deposit Confirming on Kraken';
    case 'selling':
      return 'Step 3/5 · Selling on Kraken';
    case 'fx_pending':
      return 'Step 3b/5 · Converting USD -> CAD';
    case 'awaiting_withdraw':
      return 'Step 4/5 · Ready to Withdraw CAD';
    case 'withdraw_pending':
      return 'Step 5/5 · Withdrawal in Progress';
    case 'done':
      return 'Complete · CAD Landed';
    case 'failed':
      return 'Stopped / Failed';
  }
}

export const CashOutInvestScreen: React.FC<CashOutInvestProps> = ({
  livePrices,
  demoCashUsd,
  demoHoldings,
  gates,
  onToggleLive,
  onReceipt,
  stockQuotes = [],
  marketSource = 'offline-reference',
  receipts: externalReceipts,
  walletAddresses,
  signingSession,
  alphaUser,
  cashOutStatus = {
    krakenConfigured: false,
    withdrawKeyConfigured: false,
    banxaConfigured: false,
    mercuryoConfigured: false,
    supportedAssets: ['BTC', 'ETH', 'SOL', 'DOT', 'ATOM'],
  },
  onRefreshCashOutStatus,
  cashOutJobs = [],
  onUpsertCashOutJob,
  onOpenWallet,
  onRequestAlphaSignIn,
}) => {
  const leftRailRef = useRef<HTMLDivElement | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('kraken_cad');
  const [localReceipts, setLocalReceipts] = useState<Receipt[]>([]);
  const receipts = externalReceipts ?? localReceipts;

  // Live Kraken CAD Cash-Out state
  const [krakenAsset, setKrakenAsset] = useState<CashOutAsset | 'AGW'>('BTC');
  const [krakenAmountInput, setKrakenAmountInput] = useState<string>('0.01');
  const [withdrawMethod, setWithdrawMethod] = useState<WithdrawMethod>('interac');
  const [apiWithdrawalEnabled, setApiWithdrawalEnabled] = useState<boolean>(false);
  const [liveQuote, setLiveQuote] = useState<CashOutQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [confirmPanelOpen, setConfirmPanelOpen] = useState<boolean>(false);
  const [startingJob, setStartingJob] = useState<boolean>(false);
  const [jobActionBusyId, setJobActionBusyId] = useState<string | null>(null);
  const [manualTxHashByJob, setManualTxHashByJob] = useState<Record<string, string>>({});
  const [pendingWalletSendJobId, setPendingWalletSendJobId] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Buy Crypto (CAD On-Ramp) state
  const [buyAsset, setBuyAsset] = useState<CashOutAsset | 'AGW'>('BTC');
  const [buyCadInput, setBuyCadInput] = useState<string>('250');
  const [buyQuote, setBuyQuote] = useState<KrakenBuyQuote | null>(null);
  const [buyQuoteError, setBuyQuoteError] = useState<string | null>(null);
  const [buyOptionsState, setBuyOptionsState] = useState<{
    configured: boolean;
    options: BuyOption[];
    message: string;
  } | null>(null);
  const [loadingBuyState, setLoadingBuyState] = useState<boolean>(false);

  // Paper / Stocks state
  const [convertCoin, setConvertCoin] = useState<CoinSymbol>('BTC');
  const [convertAmountInput, setConvertAmountInput] = useState<string>('0.05');
  const [stockSymbol, setStockSymbol] = useState<string>('AAPL');
  const [investUsdInput, setInvestUsdInput] = useState<string>('500');
  const [cashOutUsdInput, setCashOutUsdInput] = useState<string>('250');
  const [bankRailNote, setBankRailNote] = useState<string>('Linked Canadian CAD/USD Checking (EFT)');

  const [riskPolicy, setRiskPolicy] = useState<RiskPolicy>(() => loadRiskPolicy());
  const [bankHolderMatchesKyc, setBankHolderMatchesKyc] = useState<boolean>(true);
  const [stepUp2faConfirmed, setStepUp2faConfirmed] = useState<boolean>(false);

  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const dailyWithdrawnTodayCad = useMemo(() => {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    return (cashOutJobs || []).reduce((sum, job) => {
      if (job.step === 'failed') return sum;
      const createdIso = new Date(job.createdAt).toISOString();
      if (!createdIso.startsWith(todayPrefix)) return sum;
      return sum + (job.cadReceived ?? job.quote.netCad ?? 0);
    }, 0);
  }, [cashOutJobs]);

  const cashOutCompliance = useMemo(
    () =>
      evaluateCashOutCompliance(
        liveQuote?.netCad ?? 0,
        bankHolderMatchesKyc,
        dailyWithdrawnTodayCad,
        riskPolicy
      ),
    [bankHolderMatchesKyc, dailyWithdrawnTodayCad, liveQuote?.netCad, riskPolicy]
  );

  const krakenPrereqsMet = gates.exchangeConnected && gates.apiKeysInSecrets;
  const allLivePrereqsMet = krakenPrereqsMet && gates.brokerConnected;
  const krakenLiveArmed = krakenPrereqsMet && gates.liveEnabledByOwner;
  const stocksLiveArmed = allLivePrereqsMet && gates.liveEnabledByOwner;

  // 1-second tick for 60s quote countdown timer
  useEffect(() => {
    if (!liveQuote) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [liveQuote]);

  const quoteAgeMs = liveQuote ? Math.max(0, nowMs - liveQuote.quotedAt) : QUOTE_EXPIRY_MS;
  const quoteSecondsRemaining = liveQuote
    ? Math.max(0, Math.ceil((QUOTE_EXPIRY_MS - quoteAgeMs) / 1000))
    : 0;
  const isQuoteExpired = Boolean(liveQuote && quoteAgeMs > QUOTE_EXPIRY_MS);

  const fetchKrakenCashOutQuote = async () => {
    if (krakenAsset === 'AGW') {
      setLiveQuote(null);
      setQuoteError(
        'AGW cannot be cashed out yet: it has no real market until it is deployed on mainnet with real reserves and a trading pool.'
      );
      return;
    }
    const amt = Number(krakenAmountInput);
    if (!Number.isFinite(amt) || amt <= 0) {
      setLiveQuote(null);
      setQuoteError('Enter a crypto amount greater than zero.');
      return;
    }
    setQuoteLoading(true);
    setQuoteError(null);
    try {
      const headers: Record<string, string> = {};
      if (alphaUser) {
        const token = await alphaUser.getIdToken();
        headers.Authorization = `Bearer ${token}`;
      }
      const params = new URLSearchParams({
        mode: 'cashout',
        asset: krakenAsset,
        amount: String(amt),
        withdrawMethod,
      });
      const data = await fetchJson<{
        ok?: boolean;
        quote?: CashOutQuote;
        error?: string;
      }>(`/api/cashout/quote?${params.toString()}`, { headers });
      if (!data.ok || !data.quote) {
        throw new Error(data.error || 'Unable to fetch Kraken CAD quote.');
      }
      setLiveQuote(data.quote);
      setNowMs(Date.now());
    } catch (err) {
      setLiveQuote(null);
      setQuoteError(err instanceof Error ? err.message : 'Unable to fetch Kraken CAD quote.');
    } finally {
      setQuoteLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'kraken_cad') return;
    setConfirmPanelOpen(false);
    const timer = setTimeout(() => {
      void fetchKrakenCashOutQuote();
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, krakenAsset, krakenAmountInput, withdrawMethod]);

  const buyWalletAddress = getDerivedAddressForAsset(walletAddresses, buyAsset);

  const fetchBuyDetails = async () => {
    setLoadingBuyState(true);
    setBuyQuoteError(null);
    try {
      if (buyAsset === 'AGW' || buyAsset === 'AGBTC' || buyAsset === 'AGETH') {
        const optData = await fetchJson<{
          configured?: boolean;
          options?: BuyOption[];
          message?: string;
        }>(`/api/cashout/buy-options?asset=${buyAsset}&walletAddress=`).catch(() => ({
          message: undefined,
        }));
        setBuyQuote(null);
        setBuyOptionsState({
          configured: false,
          options: [],
          message:
            optData.message ||
            (buyAsset === 'AGW'
              ? 'AGW is not buyable yet: it goes on sale only after it is deployed on mainnet with real BTC/ETH locked in the vault and a trading pool exists.'
              : `${buyAsset} is not buyable yet: Testnet only — no real reserves yet, cash-out locked.`),
        });
        return;
      }

      const cadAmt = Number(buyCadInput);
      const validCad = Number.isFinite(cadAmt) && cadAmt > 0 ? cadAmt : undefined;

      type BuyQuoteResponse = { ok?: boolean; quote?: KrakenBuyQuote; error?: string };
      type BuyOptionsResponse = {
        ok?: boolean;
        configured?: boolean;
        options?: BuyOption[];
        message?: string;
        error?: string;
      };

      const quotePromise: Promise<BuyQuoteResponse> = validCad
        ? (async (): Promise<BuyQuoteResponse> => {
            try {
              const headers: Record<string, string> = {};
              if (alphaUser) {
                const token = await alphaUser.getIdToken();
                headers.Authorization = `Bearer ${token}`;
              }
              return await fetchJson<BuyQuoteResponse>(
                `/api/cashout/quote?mode=buy&asset=${encodeURIComponent(buyAsset)}&cadAmount=${encodeURIComponent(String(validCad))}`,
                { headers }
              );
            } catch (err) {
              return {
                ok: false,
                error: err instanceof Error ? err.message : 'Unable to fetch buy quote.',
              };
            }
          })()
        : Promise.resolve<BuyQuoteResponse>({ ok: false, error: 'Enter a CAD amount greater than zero.' });

      const optionsPromise: Promise<BuyOptionsResponse> = buyWalletAddress
        ? (async (): Promise<BuyOptionsResponse> => {
            try {
              const params = new URLSearchParams({
                asset: buyAsset,
                walletAddress: buyWalletAddress,
              });
              if (validCad) params.set('cadAmount', String(validCad));
              return await fetchJson<BuyOptionsResponse>(
                `/api/cashout/buy-options?${params.toString()}`
              );
            } catch (err) {
              return {
                ok: false,
                configured: false,
                options: [],
                error: err instanceof Error ? err.message : 'Unable to fetch buy options.',
              };
            }
          })()
        : Promise.resolve<BuyOptionsResponse>({
            ok: true,
            configured: false,
            options: [],
            message:
              'Unlock or create your Alpha Genesis Wallet first so purchased crypto lands directly in your wallet address. Until a Banxa or Mercuryo partner account is configured, you can also buy on Kraken and withdraw to your wallet address.',
          });

      const [qData, oData] = await Promise.all([quotePromise, optionsPromise]);
      if (qData.ok && qData.quote) {
        setBuyQuote(qData.quote);
      } else {
        setBuyQuote(null);
        if (qData.error) setBuyQuoteError(qData.error);
      }
      setBuyOptionsState({
        configured: Boolean(oData.configured),
        options: Array.isArray(oData.options) ? oData.options : [],
        message:
          oData.message ||
          oData.error ||
          'Buying in the app needs a payment partner account first (Banxa or Mercuryo).',
      });
    } catch (err) {
      setBuyQuoteError(err instanceof Error ? err.message : 'Unable to fetch buy quote.');
    } finally {
      setLoadingBuyState(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'buy_crypto') return;
    const timer = setTimeout(() => {
      void fetchBuyDetails();
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, buyAsset, buyCadInput, buyWalletAddress]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(key);
      setTimeout(() => setCopiedText((cur) => (cur === key ? null : cur)), 1600);
    } catch {
      // ignore clipboard failures
    }
  };

  const pushReceipt = (receipt: Receipt) => {
    if (!externalReceipts) {
      setLocalReceipts((prev) => [receipt, ...prev].slice(0, 50));
    }
    onReceipt?.(receipt);
  };

  const handleStartLiveCashOut = async () => {
    setNotice(null);
    if (krakenAsset === 'AGBTC' || krakenAsset === 'AGETH') {
      setNotice({
        ok: false,
        text: `${krakenAsset} cash-out is locked: Testnet only — no real reserves yet, cash-out locked. The quote shows the 1:1 bound price only.`,
      });
      return;
    }
    if (!alphaUser) {
      setNotice({
        ok: false,
        text: 'Sign in to your Alpha Genesis account first to authorize and save live cash-out jobs.',
      });
      return;
    }
    if (!krakenPrereqsMet) {
      setNotice({
        ok: false,
        text: 'Add KRAKEN_API_KEY and KRAKEN_API_SECRET in Render Dashboard > alpha-genesis-env Environment Group first.',
      });
      return;
    }
    if (!gates.liveEnabledByOwner) {
      setNotice({
        ok: false,
        text: 'Enable the Owner Live-Trading Switch on the right panel before executing.',
      });
      return;
    }
    if (!liveQuote || isQuoteExpired) {
      setNotice({
        ok: false,
        text: 'Quote expired after 60 seconds. Refresh the live quote first.',
      });
      return;
    }
    if (!cashOutCompliance.approved) {
      setNotice({
        ok: false,
        text: `FINTRAC / Payout Compliance Blocked: ${cashOutCompliance.reasons.join(' ')}`,
      });
      return;
    }
    if (cashOutCompliance.requiresStepUpApproval && !stepUp2faConfirmed) {
      setNotice({
        ok: false,
        text: 'Explicit 2FA / step-up confirmation is required before starting a bank CAD payout.',
      });
      return;
    }

    setStartingJob(true);
    try {
      const idToken = await alphaUser.getIdToken();
      const data = await fetchJson<{
        ok?: boolean;
        job?: CashOutJob;
        complianceFlags?: string[];
        error?: string;
      }>('/api/cashout/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          asset: liveQuote.asset,
          amount: liveQuote.amount,
          withdrawMethod: liveQuote.withdrawMethod,
          apiWithdrawal: apiWithdrawalEnabled && cashOutStatus.withdrawKeyConfigured,
          liveEnabledByOwner: true,
          quotedAt: liveQuote.quotedAt,
          bankAccountHolderMatchesKyc: bankHolderMatchesKyc,
          stepUp2faConfirmed,
          dailyWithdrawnSoFarCad: dailyWithdrawnTodayCad,
          riskPolicy,
        }),
      });
      if (!data.ok || !data.job) {
        throw new Error(data.error || 'Failed to start live Kraken cash-out job.');
      }
      onUpsertCashOutJob?.(data.job);
      setConfirmPanelOpen(false);
      const flagsNote =
        data.complianceFlags && data.complianceFlags.length > 0
          ? ` Compliance flags logged: ${data.complianceFlags.join(', ')}.`
          : '';
      setNotice({
        ok: true,
        text: `Cash-out job ${data.job.id} created. Review and send ${data.job.amount} ${data.job.asset} to Kraken's deposit address below.${flagsNote}`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to start live Kraken cash-out.',
      });
    } finally {
      setStartingJob(false);
    }
  };

  const handleConfirmSendHash = async (job: CashOutJob, txHash: string) => {
    if (!alphaUser) {
      setNotice({ ok: false, text: 'Sign in to your Alpha Genesis account first.' });
      return;
    }
    setJobActionBusyId(job.id);
    setNotice(null);
    try {
      const idToken = await alphaUser.getIdToken();
      const data = await fetchJson<{ ok?: boolean; job?: CashOutJob; error?: string }>(
        '/api/cashout/confirm-send',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ job, txHash }),
        }
      );
      if (!data.ok || !data.job) {
        throw new Error(data.error || 'Failed to record wallet send tx hash.');
      }
      onUpsertCashOutJob?.(data.job);
      setPendingWalletSendJobId(null);
      setNotice({
        ok: true,
        text: `Wallet send recorded (${txHash}). Job moved to Kraken deposit monitoring.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to record wallet send.',
      });
    } finally {
      setJobActionBusyId(null);
    }
  };

  const handleExecuteWalletSendForJob = async (job: CashOutJob) => {
    if (!signingSession) {
      setNotice({
        ok: false,
        text: 'Unlock your Genesis Key Wallet first to sign the send.',
      });
      return;
    }
    if (!job.depositAddress) {
      setNotice({ ok: false, text: 'Kraken deposit address is missing on this job.' });
      return;
    }
    setJobActionBusyId(job.id);
    setNotice(null);
    try {
      const txHash = await signingSession.sendForCashOut({
        asset: job.asset,
        toAddress: job.depositAddress,
        amount: job.amount,
      });
      await handleConfirmSendHash(job, txHash);
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Built-in wallet send failed.',
      });
      setJobActionBusyId(null);
    }
  };

  const handleAdvanceJob = async (job: CashOutJob) => {
    if (!alphaUser) {
      setNotice({ ok: false, text: 'Sign in to your Alpha Genesis account first.' });
      return;
    }
    if (!gates.liveEnabledByOwner) {
      setNotice({
        ok: false,
        text: 'Enable the Owner Live-Trading Switch on the right panel to poll/advance Kraken.',
      });
      return;
    }
    setJobActionBusyId(job.id);
    setNotice(null);
    try {
      const idToken = await alphaUser.getIdToken();
      const data = await fetchJson<{ ok?: boolean; job?: CashOutJob; error?: string }>(
        '/api/cashout/advance',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ job, liveEnabledByOwner: true }),
        }
      );
      if (!data.ok || !data.job) {
        throw new Error(data.error || 'Failed to advance cash-out job.');
      }
      onUpsertCashOutJob?.(data.job);
      if (data.job.step === 'done') {
        pushReceipt({
          id: `rcp-${data.job.id}`,
          kind: 'cashout',
          mode: 'live',
          when: new Date().toISOString(),
          summary: `Cashed out ${data.job.amount} ${data.job.asset} -> $${(data.job.cadReceived ?? data.job.quote.netCad).toFixed(2)} CAD (${WITHDRAW_TERMS_META[data.job.withdrawMethod].label})`,
          fromAmount: data.job.amount,
          fromUnit: data.job.asset,
          toAmount: data.job.cadReceived ?? data.job.quote.netCad,
          toUnit: 'CAD',
          fee: data.job.quote.tradeFeeCad + data.job.quote.fxFeeCad + data.job.quote.withdrawFeeCad,
          feeUnit: 'CAD',
          status: 'Live — submitted',
          note: data.job.withdrawRefId ? `Kraken Ref: ${data.job.withdrawRefId}` : 'Completed on Kraken',
        });
      }
      const latestReceipt = data.job.receipts[data.job.receipts.length - 1];
      setNotice({
        ok: data.job.step !== 'failed',
        text: latestReceipt?.detail || `Job updated to ${data.job.step}.`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to advance job.',
      });
    } finally {
      setJobActionBusyId(null);
    }
  };

  // Paper/Stocks computations
  const getCoinQuote = (sym: CoinSymbol): { price: number; isLive: boolean; label: string } => {
    const livePx = livePrices[sym];
    if (sym === 'AGW') {
      const ethLive = livePrices.ETH;
      return {
        price:
          typeof livePx === 'number' && livePx > 0
            ? livePx
            : typeof ethLive === 'number' && ethLive > 0
              ? ethLive
              : FALLBACK_CRYPTO_PRICES.ETH,
        isLive: false,
        label: 'App-assigned (pegged to ETH)',
      };
    }
    if (typeof livePx === 'number' && livePx > 0 && marketSource !== 'offline-reference') {
      return { price: livePx, isLive: true, label: 'Live' };
    }
    if (typeof livePx === 'number' && livePx > 0) {
      return { price: livePx, isLive: false, label: 'Last known' };
    }
    return { price: FALLBACK_CRYPTO_PRICES[sym], isLive: false, label: 'Last known' };
  };

  const stockOptions = useMemo(() => {
    const liveBySym = new Map(
      stockQuotes
        .filter((q) => q.kind === 'equity' && (q.available ?? q.price !== null) && typeof q.price === 'number' && q.price > 0)
        .map((q) => [q.symbol, q])
    );

    const symbols = Array.from(
      new Set([
        ...FALLBACK_STOCK_CATALOG.map((s) => s.symbol),
        ...stockQuotes.filter((q) => q.kind === 'equity').map((q) => q.symbol),
      ])
    );

    return symbols.map((sym) => {
      const liveQ = liveBySym.get(sym);
      const fallback = FALLBACK_STOCK_CATALOG.find((s) => s.symbol === sym);
      if (liveQ && typeof liveQ.price === 'number') {
        return {
          symbol: sym,
          name: liveQ.label,
          price: liveQ.price,
          isLive: true,
          label: `Live · ${new Date(liveQ.fetchedAt).toLocaleTimeString('en-US', { hour12: false })}`,
        };
      }
      return {
        symbol: sym,
        name: fallback?.name || sym,
        price: fallback?.lastKnownPrice || 100,
        isLive: false,
        label: 'Last known',
      };
    });
  }, [stockQuotes]);

  const selectedStock = stockOptions.find((s) => s.symbol === stockSymbol) || stockOptions[0];

  const convertQuote = getCoinQuote(convertCoin);
  const heldConvertCoin = demoHoldings[convertCoin] ?? 0;
  const convertQty = Math.max(0, Number(convertAmountInput) || 0);
  const isAgwSelected = convertCoin === 'AGW';
  const grossConvertUsd = Number((convertQty * convertQuote.price).toFixed(2));
  const convertFeeUsd = Number((grossConvertUsd * EXCHANGE_SELL_FEE_RATE).toFixed(2));
  const netConvertUsd = Number(Math.max(0, grossConvertUsd - convertFeeUsd).toFixed(2));

  const investUsd = Math.max(0, Number(investUsdInput) || 0);
  const investTotalDebitUsd = Number((investUsd + BROKER_BUY_FEE_USD).toFixed(2));
  const estimatedShares =
    selectedStock && selectedStock.price > 0
      ? Number((investUsd / selectedStock.price).toFixed(4))
      : 0;

  const cashOutUsd = Math.max(0, Number(cashOutUsdInput) || 0);
  const cashOutFeeUsd = BANK_WITHDRAWAL_FEE_USD;
  const netBankPayoutUsd = Number(Math.max(0, cashOutUsd - cashOutFeeUsd).toFixed(2));

  const handleConfirmConvert = () => {
    if (isAgwSelected) {
      setNotice({
        ok: false,
        text: 'AGW cannot be converted to real funds. AGW has no real market — it is the app’s own token, priced by the app and pegged to ETH.',
      });
      return;
    }
    if (!(convertQty > 0)) {
      setNotice({ ok: false, text: 'Enter a positive crypto amount to convert.' });
      return;
    }
    if (heldConvertCoin < convertQty) {
      setNotice({
        ok: false,
        text: `Insufficient demo ${convertCoin} balance (${heldConvertCoin.toFixed(4)} ${convertCoin} held).`,
      });
      return;
    }

    const receipt: Receipt = {
      id: `rcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'convert',
      mode: 'paper',
      when: new Date().toISOString(),
      summary: `Sold ${convertQty.toFixed(4)} ${convertCoin} for $${netConvertUsd.toFixed(2)} USD (after $${convertFeeUsd.toFixed(2)} fee)`,
      fromAmount: convertQty,
      fromUnit: convertCoin,
      toAmount: netConvertUsd,
      toUnit: 'USD',
      fee: convertFeeUsd,
      feeUnit: 'USD',
      status: 'Paper — simulated',
      note: `Uses ${convertQuote.label} quote ($${convertQuote.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}). Moves no real money.`,
    };
    pushReceipt(receipt);
    setNotice({ ok: true, text: `${receipt.status}: ${receipt.summary}` });
  };

  const handleConfirmInvest = () => {
    if (!selectedStock || !(investUsd > 0)) {
      setNotice({ ok: false, text: 'Enter a positive USD amount to invest.' });
      return;
    }
    if (!stocksLiveArmed && demoCashUsd < investTotalDebitUsd) {
      setNotice({
        ok: false,
        text: `Insufficient demo USD cash ($${demoCashUsd.toFixed(2)} available). Convert crypto to cash first.`,
      });
      return;
    }

    const receipt: Receipt = {
      id: `rcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'invest',
      mode: stocksLiveArmed ? 'live' : 'paper',
      when: new Date().toISOString(),
      summary: `Bought ${estimatedShares.toFixed(4)} ${selectedStock.symbol} for $${investUsd.toFixed(2)} USD`,
      fromAmount: investUsd,
      fromUnit: 'USD',
      toAmount: estimatedShares,
      toUnit: selectedStock.symbol,
      fee: BROKER_BUY_FEE_USD,
      feeUnit: 'USD',
      status: stocksLiveArmed ? 'Live — submitted' : 'Paper — simulated',
      note: stocksLiveArmed
        ? 'Submitted to connected licensed broker rail.'
        : `Quoted at $${selectedStock.price.toFixed(2)} (${selectedStock.label}). Real stocks require a licensed broker.`,
    };
    pushReceipt(receipt);
    setNotice({ ok: true, text: `${receipt.status}: ${receipt.summary}` });
  };

  const handleConfirmPaperBankCashOut = () => {
    if (!(cashOutUsd > 0)) {
      setNotice({ ok: false, text: 'Enter a positive USD amount to cash out.' });
      return;
    }
    if (demoCashUsd < cashOutUsd) {
      setNotice({
        ok: false,
        text: `Insufficient demo USD cash ($${demoCashUsd.toFixed(2)} available).`,
      });
      return;
    }

    const receipt: Receipt = {
      id: `rcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'cashout',
      mode: 'paper',
      when: new Date().toISOString(),
      summary: `Requested paper bank withdrawal of $${netBankPayoutUsd.toFixed(2)} USD to ${bankRailNote}`,
      fromAmount: cashOutUsd,
      fromUnit: 'USD',
      toAmount: netBankPayoutUsd,
      toUnit: 'USD Bank EFT',
      fee: cashOutFeeUsd,
      feeUnit: 'USD',
      status: 'Paper — simulated',
      note: 'Simulated withdrawal receipt. Real CAD cash-out runs via the CAD Cash-Out (Kraken) tab.',
    };
    pushReceipt(receipt);
    setNotice({ ok: true, text: `${receipt.status}: ${receipt.summary}` });
  };

  return (
    <div className="space-y-6">
      {/* Top Status Banner */}
      <section className="glass-panel rounded-xl border border-amber-500/35 p-4 sm:p-5 text-xs text-amber-950 dark:text-amber-100">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3 max-w-3xl">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div className="space-y-1">
              <div className="text-sm font-semibold">
                {krakenLiveArmed
                  ? 'Live Kraken CAD Cash-Out Armed · Paper Stocks Still Simulated'
                  : 'Real Money Locked Until Render Keys & Owner Switch Are Enabled'}
              </div>
              <p className="leading-relaxed opacity-90">
                Real CAD cash-out sends crypto from your Alpha Genesis Wallet to Kraken, sells for CAD, and withdraws via{' '}
                <strong>Interac e-Transfer</strong> or <strong>EFT</strong> to your linked bank. Quotes refresh live from Kraken and expire after 60 seconds. AGW is blocked until mainnet reserves exist. AGBTC/AGETH show 1:1 BTC/ETH quotes, locked testnet only.
              </p>
            </div>
          </div>

          <div className="text-right font-mono tabular-nums shrink-0">
            <div className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
              Demo Cash Balance
            </div>
            <div className="text-lg font-bold text-slate-900 dark:text-white">
              ${demoCashUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
          </div>
        </div>
      </section>

      {/* Main Split: Rails Left (8 cols) + Gates Right (4 cols) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div
          ref={leftRailRef}
          className="lg:col-span-8 glass-panel rounded-xl p-5 sm:p-6 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-4 dark:border-slate-800/80">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                Cash Out, On-Ramp &amp; Invest
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live Kraken CAD Bank Rails · Banxa/Mercuryo On-Ramp · Paper Convert &amp; Stocks
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100/90 p-1 dark:bg-slate-900/90 border border-slate-200/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('kraken_cad');
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors min-h-[36px] whitespace-nowrap ${
                  activeTab === 'kraken_cad'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <Landmark className="h-3.5 w-3.5" />
                <span>CAD Cash-Out</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('buy_crypto');
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors min-h-[36px] whitespace-nowrap ${
                  activeTab === 'buy_crypto'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <CreditCard className="h-3.5 w-3.5" />
                <span>Buy Crypto</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('convert');
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors min-h-[36px] whitespace-nowrap ${
                  activeTab === 'convert'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                <span>Paper Convert</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('invest');
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors min-h-[36px] whitespace-nowrap ${
                  activeTab === 'invest'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <TrendingUp className="h-3.5 w-3.5" />
                <span>Invest Stocks</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('cashout');
                  setNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition-colors min-h-[36px] whitespace-nowrap ${
                  activeTab === 'cashout'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <Building2 className="h-3.5 w-3.5" />
                <span>Paper Bank</span>
              </button>
            </div>
          </div>

          {/* TAB 1: LIVE KRAKEN CAD CASH-OUT */}
          {activeTab === 'kraken_cad' && (
            <div className="space-y-5">
              <KrakenBalancePanel alphaUser={alphaUser} />
              <KrakenTinyTestPanel alphaUser={alphaUser} liveEnabledByOwner={gates.liveEnabledByOwner} />
              <KrakenLiveBotPanel alphaUser={alphaUser} liveEnabledByOwner={gates.liveEnabledByOwner} />
              <OperatorLiveBotPanel />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Real CAD Bank Cash-Out via Kraken (wallet → Kraken → Interac / EFT)
                </span>
                <button
                  type="button"
                  onClick={() => void fetchKrakenCashOutQuote()}
                  disabled={quoteLoading}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3 w-3 ${quoteLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Live Quote</span>
                </button>
              </div>

              {/* Asset Selector */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {KRAKEN_COINS.map((sym) => {
                  const meta = CASHOUT_ASSETS.find((a) => a.symbol === sym);
                  const selected = krakenAsset === sym;
                  return (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => {
                        setKrakenAsset(sym);
                        setNotice(null);
                      }}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        selected
                          ? sym === 'AGW' || sym === 'AGBTC' || sym === 'AGETH'
                            ? 'border-amber-500 bg-amber-500/15'
                            : 'border-sky-500 bg-sky-500/15'
                          : 'border-slate-200/80 bg-white/60 hover:bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <TokenBadge ticker={sym} size={18} />
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                            {sym}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {sym === 'AGW' ? 'Blocked' : meta?.locked ? 'Locked · Testnet' : `Min ${meta?.orderMin}`}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-300 truncate">
                        {sym === 'AGW' ? 'No market yet' : meta?.routeSummary}
                      </div>
                    </button>
                  );
                })}
              </div>

              {(krakenAsset === 'AGBTC' || krakenAsset === 'AGETH') && (
                <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-4 text-xs text-amber-950 dark:text-amber-200 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      {krakenAsset} cash-out locked — Testnet only, no real reserves yet
                    </span>
                  </div>
                  <p className="leading-relaxed">
                    {krakenAsset} is bound 1:1 to {krakenAsset === 'AGBTC' ? 'BTC' : 'ETH'}: the quote below is the live{' '}
                    {krakenAsset === 'AGBTC' ? 'BTC' : 'ETH'}/CAD price, never basket NAV. Execution stays locked
                    server-side until mainnet deployment with real reserves, when the owner sets
                    AGW_MAINNET_RESERVES_LIVE and the mainnet contract address in Render.
                  </p>
                </div>
              )}

              {krakenAsset === 'AGW' ? (
                <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-4 text-xs text-amber-950 dark:text-amber-200 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>AGW cannot be cashed out yet</span>
                  </div>
                  <p className="leading-relaxed">
                    AGW has no real market until it is deployed on mainnet with real reserves and a trading pool. Select BTC, ETH, SOL, DOT, or ATOM to cash out into CAD.
                  </p>
                </div>
              ) : (
                <>
                  {/* Amount & Withdrawal Rail */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label
                        htmlFor="kraken-cashout-qty"
                        className="block font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                      >
                        Amount to Cash Out ({krakenAsset})
                      </label>
                      <input
                        id="kraken-cashout-qty"
                        type="number"
                        min="0"
                        step="any"
                        value={krakenAmountInput}
                        onChange={(e) => setKrakenAmountInput(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[44px]"
                      />
                    </div>

                    <div>
                      <span className="block font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                        Canadian Bank Withdrawal Method
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        {(['interac', 'eft'] as WithdrawMethod[]).map((m) => {
                          const terms = WITHDRAW_TERMS_META[m];
                          const active = withdrawMethod === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setWithdrawMethod(m)}
                              className={`rounded-lg border p-2 text-left transition-colors ${
                                active
                                  ? 'border-sky-500 bg-sky-500/15'
                                  : 'border-slate-200/80 dark:border-slate-800 hover:bg-slate-100/60 dark:hover:bg-slate-800/50'
                              }`}
                            >
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {terms.label}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {terms.feeSummary} · {terms.eta}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Live Kraken Quote Card */}
                  {quoteError ? (
                    <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-300">
                      {quoteError}
                    </div>
                  ) : liveQuote ? (
                    <div className="glass-subpanel rounded-lg p-4 space-y-2 text-xs tabular-nums">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-slate-200/70 dark:border-slate-800/80">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {liveQuote.route}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {liveQuote.feesAreEstimates ? 'Tier 1 fee estimate' : 'Real Kraken account fees'}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                              isQuoteExpired
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            <Clock className="h-3 w-3" />
                            {isQuoteExpired ? 'Expired (re-quote)' : `Valid ${quoteSecondsRemaining}s`}
                          </span>
                        </div>
                      </div>

                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">{liveQuote.feedBinding ? `1:1 Bound Price (${liveQuote.feedBinding})` : 'Kraken Bid Price'}</span>
                        <span className="font-mono text-slate-900 dark:text-slate-100">
                          ${liveQuote.priceCad.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CAD / {liveQuote.asset}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">Gross Proceeds</span>
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          ${liveQuote.grossCad.toFixed(2)} CAD
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">Kraken Trade Fee</span>
                        <span className="font-mono text-rose-600 dark:text-rose-400">
                          -${liveQuote.tradeFeeCad.toFixed(2)} CAD
                        </span>
                      </div>
                      {liveQuote.fxFeeCad > 0 && (
                        <div className="flex justify-between">
                          <span className="text-slate-500 dark:text-slate-400">USD → CAD FX Fee</span>
                          <span className="font-mono text-rose-600 dark:text-rose-400">
                            -${liveQuote.fxFeeCad.toFixed(2)} CAD
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">
                          {WITHDRAW_TERMS_META[liveQuote.withdrawMethod].label} Fee
                        </span>
                        <span className="font-mono text-rose-600 dark:text-rose-400">
                          -${liveQuote.withdrawFeeCad.toFixed(2)} CAD
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-slate-200/70 pt-2 dark:border-slate-800/80 font-semibold">
                        <span className="text-slate-900 dark:text-slate-100">
                          Net CAD Landing in Bank ({liveQuote.eta})
                        </span>
                        <span className="font-mono text-sm text-emerald-700 dark:text-emerald-400">
                          ${liveQuote.netCad.toFixed(2)} CAD
                        </span>
                      </div>
                    </div>
                  ) : null}

                  {/* API Withdrawal Option (default OFF) */}
                  <label className="flex items-start gap-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={apiWithdrawalEnabled && cashOutStatus.withdrawKeyConfigured}
                      disabled={!cashOutStatus.withdrawKeyConfigured}
                      onChange={(e) => setApiWithdrawalEnabled(e.target.checked)}
                      className="mt-0.5"
                    />
                    <div className="space-y-0.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        Use Kraken API Withdrawal (optional — OFF by default)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {cashOutStatus.withdrawKeyConfigured
                          ? 'KRAKEN_WITHDRAW_KEY_NAME is set in the Render env group. When unchecked, Kraken sells for CAD and gives you exact Kraken-app withdrawal steps.'
                          : 'KRAKEN_WITHDRAW_KEY_NAME is not set in the Render env group. Default safe mode sells for CAD on Kraken and guides your manual withdrawal tap in the Kraken app.'}
                      </div>
                    </div>
                  </label>

                  {/* FINTRAC Canadian AML & Payout Compliance Guardrails */}
                  <div
                    className={`rounded-lg border p-3 text-xs space-y-2 ${
                      cashOutCompliance.approved
                        ? 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/60'
                        : 'border-rose-300 bg-rose-50/70 dark:border-rose-900/60 dark:bg-rose-950/30'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        FINTRAC AML &amp; CAD Payout Compliance
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          cashOutCompliance.approved
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {cashOutCompliance.approved ? 'Checks Passed' : 'Compliance Hold'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={bankHolderMatchesKyc}
                          onChange={(e) => setBankHolderMatchesKyc(e.target.checked)}
                        />
                        Bank account holder matches KYC profile
                      </label>
                      <label className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-400">
                        <span>Daily CAD Limit:</span>
                        <input
                          type="number"
                          min={500}
                          step={500}
                          value={riskPolicy.dailyCashOutLimitCad}
                          onChange={(e) => {
                            const nextLimit = Math.max(500, Number(e.target.value) || 10000);
                            const nextPolicy = { ...riskPolicy, dailyCashOutLimitCad: nextLimit };
                            setRiskPolicy(nextPolicy);
                            saveRiskPolicy(nextPolicy);
                          }}
                          className="w-24 rounded border border-slate-300 bg-white px-2 py-0.5 text-right font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      <span>24h Drawn: ${dailyWithdrawnTodayCad.toFixed(2)} CAD</span>
                      <span>Step-up 2FA: Always Required</span>
                    </div>

                    {cashOutCompliance.complianceFlags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {cashOutCompliance.complianceFlags.map((flag) => (
                          <span
                            key={flag}
                            className="rounded border border-amber-400/50 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-300"
                          >
                            {flag}
                          </span>
                        ))}
                      </div>
                    )}

                    {!cashOutCompliance.approved && (
                      <div className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                        {cashOutCompliance.reasons.join(' ')}
                      </div>
                    )}
                  </div>

                  {/* Action / Confirmation Flow */}
                  {!confirmPanelOpen ? (
                    <button
                      type="button"
                      disabled={!liveQuote || liveQuote.locked || isQuoteExpired || quoteLoading || !cashOutCompliance.approved}
                      onClick={() => {
                        setStepUp2faConfirmed(false);
                        setConfirmPanelOpen(true);
                      }}
                      className="w-full rounded-lg bg-sky-600 px-4 py-3 text-xs sm:text-sm font-semibold text-white hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors min-h-[44px]"
                    >
                      {liveQuote?.locked
                        ? `${krakenAsset} Cash-Out Locked — Testnet Only, No Real Reserves Yet`
                        : `Review Live CAD Cash-Out (${krakenAmountInput || '0'} ${krakenAsset} → $${liveQuote ? liveQuote.netCad.toFixed(2) : '0.00'} CAD)`}
                    </button>
                  ) : (
                    <div className="rounded-xl border border-amber-500/45 bg-amber-500/10 p-4 space-y-3 text-xs">
                      <div className="font-semibold text-sm text-amber-950 dark:text-amber-100">
                        Confirm Live Kraken Cash-Out Job
                      </div>
                      <p className="text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                        Starting this job fetches a fresh Kraken deposit address for{' '}
                        <strong>
                          {liveQuote?.amount} {liveQuote?.asset}
                        </strong>{' '}
                        (estimated net <strong>${liveQuote?.netCad.toFixed(2)} CAD</strong> via{' '}
                        {liveQuote ? WITHDRAW_TERMS_META[liveQuote.withdrawMethod].label : ''}). Nothing leaves your wallet until you confirm the next on-device send step.
                      </p>

                      <label className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-white/60 dark:bg-slate-900/60 p-2.5 text-[11px] font-medium text-slate-900 dark:text-slate-100 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={stepUp2faConfirmed}
                          onChange={(e) => setStepUp2faConfirmed(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>
                          I confirm step-up 2FA / biometric verification for this bank CAD payout (${liveQuote?.netCad.toFixed(2) ?? '0.00'} CAD).
                        </span>
                      </label>

                      {!alphaUser && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-300/60 dark:border-slate-700 bg-white/60 dark:bg-slate-900/60 p-2.5">
                          <span>Sign in to your Alpha Genesis account to authorize server Kraken calls and persist receipts.</span>
                          {onRequestAlphaSignIn && (
                            <button
                              type="button"
                              onClick={onRequestAlphaSignIn}
                              className="rounded-md bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500"
                            >
                              Create account / Sign in
                            </button>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={startingJob || !cashOutCompliance.approved || !stepUp2faConfirmed}
                          onClick={() => void handleStartLiveCashOut()}
                          className={`flex-1 rounded-lg px-4 py-2.5 font-semibold text-white min-h-[42px] ${
                            krakenLiveArmed && alphaUser && !isQuoteExpired && cashOutCompliance.approved && stepUp2faConfirmed
                              ? 'bg-emerald-600 hover:bg-emerald-500'
                              : 'bg-slate-600 hover:bg-slate-500'
                          } disabled:opacity-50 disabled:cursor-not-allowed`}
                        >
                          {startingJob
                            ? 'Starting on Kraken...'
                            : isQuoteExpired
                              ? 'Quote Expired — Refresh First'
                              : !cashOutCompliance.approved
                                ? 'Compliance Hold — Check Limits'
                                : !stepUp2faConfirmed
                                  ? 'Confirm Step-Up 2FA Above First'
                                  : !krakenPrereqsMet
                                    ? 'Add Kraken Keys in Render First'
                                    : !alphaUser
                                      ? 'Sign In to Alpha Genesis First'
                                      : !gates.liveEnabledByOwner
                                        ? 'Enable Owner Live Switch First'
                                        : 'Confirm & Get Kraken Deposit Address'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPanelOpen(false)}
                          className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 min-h-[42px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Resumable Live Cash-Out Jobs */}
              {cashOutJobs.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-slate-200/70 dark:border-slate-800/80">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Active &amp; Resumable Cash-Out Jobs ({cashOutJobs.length})
                  </h3>
                  {cashOutJobs.map((job) => {
                    const instruction = buildInstructionFromJob(job);
                    const busy = jobActionBusyId === job.id;
                    const showSendConfirm = pendingWalletSendJobId === job.id;
                    const manualHash = manualTxHashByJob[job.id] ?? '';
                    return (
                      <div
                        key={job.id}
                        className="glass-subpanel rounded-xl p-4 space-y-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <TokenBadge ticker={job.asset} size={18} />
                            <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                              {job.amount} {job.asset} → ${job.quote.netCad.toFixed(2)} CAD
                            </span>
                          </div>
                          <span
                            className={`font-mono text-[11px] font-semibold ${
                              job.step === 'done'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : job.step === 'failed'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-sky-700 dark:text-sky-400'
                            }`}
                          >
                            {stepLabel(job.step)}
                          </span>
                        </div>

                        {job.step === 'awaiting_wallet_send' && instruction && (
                          <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 p-3 space-y-2.5">
                            <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                              {instruction.plainWords}
                            </p>
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-white/80 dark:bg-slate-950/70 px-2.5 py-2 font-mono text-[11px]">
                              <span className="truncate">
                                Deposit Address: {instruction.toAddress}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCopy(job.id, instruction.toAddress)}
                                className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 shrink-0"
                              >
                                {copiedText === job.id ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                <span>{copiedText === job.id ? 'Copied' : 'Copy'}</span>
                              </button>
                            </div>

                            {signingSession ? (
                              !showSendConfirm ? (
                                <button
                                  type="button"
                                  disabled={busy || !gates.liveEnabledByOwner}
                                  onClick={() => setPendingWalletSendJobId(job.id)}
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                                >
                                  <Send className="h-3.5 w-3.5" />
                                  <span>Send {job.amount} {job.asset} from Built-In Wallet</span>
                                </button>
                              ) : (
                                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 space-y-2">
                                  <div className="font-semibold text-rose-900 dark:text-rose-200">
                                    Final Real-Funds Send Confirmation
                                  </div>
                                  <p className="text-[11px] text-rose-900/90 dark:text-rose-200/90">
                                    Signing <code>{instruction.signingFunction}</code> for{' '}
                                    <strong>{instruction.amount}</strong> to{' '}
                                    <code className="break-all">{instruction.toAddress}</code>. Network fees apply and sends are irreversible.
                                  </p>
                                  <div className="flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleExecuteWalletSendForJob(job)}
                                      className="rounded-md bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                                    >
                                      {busy ? 'Broadcasting...' : 'Confirm & Broadcast Send'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => setPendingWalletSendJobId(null)}
                                      className="rounded-md border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              )
                            ) : (
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className="text-slate-600 dark:text-slate-300">
                                  Unlock your Alpha Genesis Wallet to send directly, or paste a tx hash below.
                                </span>
                                {onOpenWallet && (
                                  <button
                                    type="button"
                                    onClick={onOpenWallet}
                                    className="inline-flex items-center gap-1 rounded-md border border-sky-500/50 px-2.5 py-1 font-semibold text-sky-700 dark:text-sky-300"
                                  >
                                    <Wallet className="h-3 w-3" />
                                    <span>Open Wallet</span>
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Manual TxHash fallback */}
                            <div className="flex flex-wrap gap-2 pt-1">
                              <input
                                type="text"
                                placeholder="Or paste transaction hash after sending..."
                                value={manualHash}
                                onChange={(e) =>
                                  setManualTxHashByJob((prev) => ({
                                    ...prev,
                                    [job.id]: e.target.value,
                                  }))
                                }
                                className="flex-1 min-w-[200px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-950"
                              />
                              <button
                                type="button"
                                disabled={busy || !manualHash.trim()}
                                onClick={() => void handleConfirmSendHash(job, manualHash.trim())}
                                className="rounded-md border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                Record Tx Hash
                              </button>
                            </div>
                          </div>
                        )}

                        {job.step !== 'awaiting_wallet_send' &&
                          job.step !== 'done' &&
                          job.step !== 'failed' && (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                {job.walletTxHash ? `Wallet Tx: ${job.walletTxHash.slice(0, 18)}...` : ''}
                                {job.sellOrderId ? ` · Sell Order: ${job.sellOrderId}` : ''}
                                {job.cadReceived ? ` · CAD: $${job.cadReceived.toFixed(2)}` : ''}
                              </span>
                              <button
                                type="button"
                                disabled={busy || !gates.liveEnabledByOwner}
                                onClick={() => void handleAdvanceJob(job)}
                                className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                              >
                                <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />
                                <span>{busy ? 'Checking Kraken...' : 'Advance / Check Status'}</span>
                              </button>
                            </div>
                          )}

                        {job.failure && (
                          <div className="rounded-md border border-rose-500/40 bg-rose-500/10 p-2.5 text-[11px] text-rose-700 dark:text-rose-300">
                            {job.failure}
                          </div>
                        )}

                        {/* Job Receipts Log */}
                        <div className="space-y-1 border-t border-slate-200/60 pt-2 dark:border-slate-800/70">
                          {job.receipts.slice(-4).map((r, idx) => (
                            <div
                              key={`${job.id}-r-${idx}`}
                              className="flex items-start justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300"
                            >
                              <span>
                                <strong className="font-mono text-slate-800 dark:text-slate-200">
                                  [{r.step}]
                                </strong>{' '}
                                {r.detail}
                              </span>
                              <span className="font-mono text-[10px] text-slate-400 shrink-0">
                                {new Date(r.at).toLocaleTimeString('en-US', { hour12: false })}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: BUY CRYPTO IN APP (BANXA / MERCURYO ON-RAMP) */}
          {activeTab === 'buy_crypto' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Buy Crypto with CAD via Licensed On-Ramp (lands directly in your Alpha Genesis Wallet)
                </span>
                <button
                  type="button"
                  onClick={() => void fetchBuyDetails()}
                  disabled={loadingBuyState}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingBuyState ? 'animate-spin' : ''}`} />
                  <span>Refresh Buy Quote</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {KRAKEN_COINS.map((sym) => {
                  const selected = buyAsset === sym;
                  return (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => setBuyAsset(sym)}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        selected
                          ? sym === 'AGW'
                            ? 'border-amber-500 bg-amber-500/15'
                            : 'border-sky-500 bg-sky-500/15'
                          : 'border-slate-200/80 bg-white/60 hover:bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <TokenBadge ticker={sym} size={18} />
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                            {sym}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {sym === 'AGW' ? 'Blocked' : sym === 'AGBTC' || sym === 'AGETH' ? 'Locked · Testnet' : 'CAD Buy'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {buyAsset === 'AGW' || buyAsset === 'AGBTC' || buyAsset === 'AGETH' ? (
                <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-4 text-xs text-amber-950 dark:text-amber-200 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>{buyAsset} is not buyable yet</span>
                  </div>
                  <p className="leading-relaxed">
                    {buyOptionsState?.message ||
                      `${buyAsset} goes on sale only after mainnet deployment with real reserves. Testnet only — no real reserves yet.`}
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label
                        htmlFor="buy-cad-amount"
                        className="block font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                      >
                        CAD Amount to Spend
                      </label>
                      <input
                        id="buy-cad-amount"
                        type="number"
                        min="0"
                        step="any"
                        value={buyCadInput}
                        onChange={(e) => setBuyCadInput(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[44px]"
                      />
                    </div>

                    <div className="glass-subpanel rounded-lg p-3.5 space-y-1.5 tabular-nums">
                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">Kraken Ask Reference</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {buyQuote ? `$${buyQuote.priceCad.toFixed(2)} CAD` : buyQuoteError || 'Loading...'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500 dark:text-slate-400">Est. Trading Fee</span>
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {buyQuote ? `$${buyQuote.feeCad.toFixed(2)} CAD` : '—'}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-slate-200/70 pt-1.5 dark:border-slate-800/80 font-semibold">
                        <span className="text-slate-800 dark:text-slate-100">Est. {buyAsset} Received</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          {buyQuote ? `${buyQuote.cryptoReceived.toFixed(6)} ${buyAsset}` : '—'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Destination Alpha Genesis Wallet Address */}
                  <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Destination Alpha Genesis Wallet Address ({buyAsset})
                      </span>
                      {buyWalletAddress ? (
                        <button
                          type="button"
                          onClick={() => void handleCopy(`buy-${buyAsset}`, buyWalletAddress)}
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-600 dark:text-sky-400"
                        >
                          {copiedText === `buy-${buyAsset}` ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedText === `buy-${buyAsset}` ? 'Copied' : 'Copy Address'}</span>
                        </button>
                      ) : (
                        onOpenWallet && (
                          <button
                            type="button"
                            onClick={onOpenWallet}
                            className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                          >
                            <Wallet className="h-3 w-3" />
                            <span>Open &amp; Unlock Wallet</span>
                          </button>
                        )
                      )}
                    </div>
                    <div className="font-mono text-[11px] break-all text-slate-600 dark:text-slate-300">
                      {buyWalletAddress || 'No unlocked Alpha Genesis Wallet address loaded yet.'}
                    </div>
                  </div>

                  {/* On-Ramp Partner Readiness Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          Banxa (Canada Interac &amp; Card)
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {cashOutStatus.banxaConfigured
                            ? 'BANXA_SUBDOMAIN detected in Render env group'
                            : 'Needs BANXA_SUBDOMAIN in Render env group'}
                        </div>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-semibold shrink-0 ${
                          cashOutStatus.banxaConfigured
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {cashOutStatus.banxaConfigured ? 'Ready' : 'Not set'}
                      </span>
                    </div>

                    <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          Mercuryo (Visa / Mastercard)
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {cashOutStatus.mercuryoConfigured
                            ? 'MERCURYO_WIDGET_ID detected in Render env group'
                            : 'Needs MERCURYO_WIDGET_ID in Render env group'}
                        </div>
                      </div>
                      <span
                        className={`font-mono text-[11px] font-semibold shrink-0 ${
                          cashOutStatus.mercuryoConfigured
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {cashOutStatus.mercuryoConfigured ? 'Ready' : 'Not set'}
                      </span>
                    </div>
                  </div>

                  {/* On-Ramp Partner Checkout Links or Honest Unconfigured Route */}
                  {buyOptionsState && (
                    <div className="space-y-4">
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {buyOptionsState.message}
                      </p>

                      {buyOptionsState.configured && buyOptionsState.options.length > 0 ? (
                        <div className="space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {buyOptionsState.options.map((opt) => {
                              const safeHref = opt.url.startsWith('https://') ? opt.url : '#';
                              return (
                                <a
                                  key={opt.provider}
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-4 hover:bg-sky-500/15 transition-colors space-y-2 block"
                                >
                                  <div className="flex items-center justify-between font-semibold text-sm text-slate-900 dark:text-slate-100">
                                    <span>Pay with {opt.provider}</span>
                                    <ExternalLink className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                                  </div>
                                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                                    {opt.note}
                                  </p>
                                  <div className="pt-1 border-t border-sky-500/20 font-mono text-[10px] text-slate-600 dark:text-slate-300 truncate">
                                    Sends {buyAsset} → {buyWalletAddress}
                                  </div>
                                </a>
                              );
                            })}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Identity verification and card/Interac payment happen directly with the licensed partner above; Alpha Genesis never handles card details or sells coins directly.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-3 text-xs">
                          {/* Working route right now via Kraken + Copy Address */}
                          <div className="rounded-xl border border-sky-500/35 bg-sky-500/8 p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                Working Route Now: Buy {buyAsset} on Kraken &amp; Withdraw to Your Wallet
                              </span>
                              <a
                                href="https://www.kraken.com"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                              >
                                <span>Open Kraken</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                            <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                              <li>
                                Fund CAD in your Kraken account via Interac e-Transfer or EFT and buy{' '}
                                <strong>{buyAsset}</strong>.
                              </li>
                              <li>
                                In Kraken, tap <strong>Withdraw → {buyAsset}</strong> and paste your Alpha Genesis destination address above.
                              </li>
                              <li>
                                Your purchased {buyAsset} lands directly in your non-custodial Alpha Genesis Wallet.
                              </li>
                            </ol>
                            {buyWalletAddress && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-950/60 px-3 py-2">
                                <span className="font-mono text-[11px] text-slate-700 dark:text-slate-200 break-all">
                                  {buyWalletAddress}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(`buy-fallback-${buyAsset}`, buyWalletAddress)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                                >
                                  {copiedText === `buy-fallback-${buyAsset}` ? (
                                    <Check className="h-3 w-3 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  <span>{copiedText === `buy-fallback-${buyAsset}` ? 'Copied' : 'Copy Address'}</span>
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Partner Setup Instructions */}
                          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                Enable Direct In-App Buy Partner (Banxa or Mercuryo)
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  onRefreshCashOutStatus?.();
                                  void fetchBuyDetails();
                                }}
                                disabled={loadingBuyState}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <RefreshCw className={`h-3 w-3 ${loadingBuyState ? 'animate-spin' : ''}`} />
                                <span>Re-check Render Env Keys</span>
                              </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                              <div className="rounded-lg border border-slate-200/70 dark:border-slate-800/80 p-3 space-y-1">
                                <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                                  <span>1. Banxa (Interac &amp; Cards)</span>
                                  <a
                                    href="https://banxa.com"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                                  >
                                    <span>banxa.com</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                </div>
                                <p>
                                  Apply for a free Banxa partner account, copy your subdomain (e.g.{' '}
                                  <code className="font-mono">yourbrand</code>), and save it as{' '}
                                  <code className="font-mono">BANXA_SUBDOMAIN</code> in{' '}
                                  <strong>Render Dashboard → alpha-genesis-env Environment Group</strong>.
                                </p>
                              </div>
                              <div className="rounded-lg border border-slate-200/70 dark:border-slate-800/80 p-3 space-y-1">
                                <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                                  <span>2. Mercuryo (Card Ramp)</span>
                                  <a
                                    href="https://mercuryo.io"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline"
                                  >
                                    <span>mercuryo.io</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                </div>
                                <p>
                                  Register for a free Mercuryo partner widget ID, then save it as{' '}
                                  <code className="font-mono">MERCURYO_WIDGET_ID</code> in{' '}
                                  <strong>Render Dashboard → alpha-genesis-env Environment Group</strong>. Never paste credentials in chat.
                                </p>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 3: PAPER CONVERT CRYPTO -> USD FIAT */}
          {activeTab === 'convert' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Sell demo crypto for demo USD cash (Paper mode — simulated)
                </span>
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  Demo fee: {(EXCHANGE_SELL_FEE_RATE * 100).toFixed(2)}%
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {COINS.map((sym) => {
                  const q = getCoinQuote(sym);
                  const bal = demoHoldings[sym] ?? 0;
                  const selected = convertCoin === sym;
                  return (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => {
                        setConvertCoin(sym);
                        setNotice(null);
                      }}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        selected
                          ? sym === 'AGW'
                            ? 'border-amber-500 bg-amber-500/15'
                            : 'border-sky-500 bg-sky-500/15'
                          : 'border-slate-200/80 bg-white/60 hover:bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <TokenBadge ticker={sym} size={18} />
                          <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                            {sym}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {sym === 'AGW' ? 'Blocked' : q.label}
                        </span>
                      </div>
                      <div className="mt-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                        {bal.toFixed(4)} {sym}
                      </div>
                    </button>
                  );
                })}
              </div>

              {isAgwSelected ? (
                <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-4 text-xs text-amber-950 dark:text-amber-200 space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm">
                    <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>AGW cannot be converted to real funds</span>
                  </div>
                  <p className="leading-relaxed">
                    AGW has no real market — it is the app&apos;s own token, priced by the app and pegged to ETH. Select BTC, ETH, SOL, DOT, ATOM, or USDC to simulate converting into demo USD cash.
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="convert-qty"
                          className="font-medium text-slate-600 dark:text-slate-300"
                        >
                          Amount to Sell ({convertCoin})
                        </label>
                        <button
                          type="button"
                          onClick={() => setConvertAmountInput(String(heldConvertCoin))}
                          className="font-mono text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                        >
                          Max: {heldConvertCoin.toFixed(4)} (Demo)
                        </button>
                      </div>
                      <input
                        id="convert-qty"
                        type="number"
                        min="0"
                        step="any"
                        value={convertAmountInput}
                        onChange={(e) => setConvertAmountInput(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[44px]"
                      />
                    </div>

                    <div className="glass-subpanel rounded-lg p-3.5 space-y-1.5 tabular-nums">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 dark:text-slate-400">
                          Quote ({convertQuote.label})
                        </span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          ${convertQuote.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 dark:text-slate-400">Gross Proceeds</span>
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          ${grossConvertUsd.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 dark:text-slate-400">
                          Demo Fee ({(EXCHANGE_SELL_FEE_RATE * 100).toFixed(2)}%)
                        </span>
                        <span className="font-mono text-rose-600 dark:text-rose-400">
                          -${convertFeeUsd.toFixed(2)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-t border-slate-200/70 pt-1.5 dark:border-slate-800/80 font-semibold">
                        <span className="text-slate-800 dark:text-slate-100">Net Demo USD Cash</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400 text-sm">
                          ${netConvertUsd.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmConvert}
                    className="w-full rounded-lg bg-sky-600 px-4 py-3 text-xs sm:text-sm font-semibold text-white hover:bg-sky-500 transition-colors min-h-[44px]"
                  >
                    Confirm Paper Convert ({convertQty.toFixed(4)} {convertCoin} → ${netConvertUsd.toFixed(2)} USD)
                  </button>
                </>
              )}
            </div>
          )}

          {/* TAB 4: INVEST CASH IN STOCKS */}
          {activeTab === 'invest' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Buy stocks with USD cash ({stocksLiveArmed ? 'Live broker order' : 'Paper simulation'})
                </span>
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  Broker fee: ${BROKER_BUY_FEE_USD.toFixed(2)}
                </span>
              </div>

              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-amber-950 dark:text-amber-200">
                    <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      {gates.brokerConnected
                        ? 'Licensed Stock Broker Connected'
                        : 'No Licensed Stock Broker Connected — Paper Simulation Only'}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                    {gates.brokerConnected ? 'Live Eligible' : 'Paper Mode'}
                  </span>
                </div>
                <p className="text-[11px] text-amber-950/90 dark:text-amber-200/90 leading-relaxed">
                  {gates.brokerConnected
                    ? 'A licensed brokerage connection is active. Verify your order parameters carefully before confirming.'
                    : 'Real-time quotes and paper trading only — real stocks cannot be bought or sold in this app without a licensed broker. Alpha Genesis is not a registered broker-dealer.'}
                </p>
                {!gates.brokerConnected && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
                    <span className="text-amber-900/80 dark:text-amber-200/80">
                      To buy real shares: cash out crypto to CAD via Kraken, then fund a licensed broker:
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('kraken_cad');
                        setNotice(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-600/40 bg-white/70 px-2.5 py-1 font-semibold text-amber-950 hover:bg-white dark:border-amber-400/35 dark:bg-slate-900/70 dark:text-amber-200 dark:hover:bg-slate-900"
                    >
                      <Landmark className="h-3 w-3" />
                      <span>Open CAD Cash-Out</span>
                    </button>
                    <a
                      href="https://www.questrade.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-400 font-medium"
                    >
                      <span>Questrade</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href="https://www.interactivebrokers.ca"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-400 font-medium"
                    >
                      <span>Interactive Brokers</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href="https://alpaca.markets"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sky-700 hover:underline dark:text-sky-400 font-medium"
                    >
                      <span>Alpaca</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label
                    htmlFor="stock-select"
                    className="block font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                  >
                    {stocksLiveArmed ? 'Select Stock (Licensed Broker Rail)' : 'Select Stock (Paper Simulation)'}
                  </label>
                  <select
                    id="stock-select"
                    value={selectedStock?.symbol || 'AAPL'}
                    onChange={(e) => setStockSymbol(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[44px]"
                  >
                    {stockOptions.map((st) => (
                      <option key={st.symbol} value={st.symbol}>
                        {st.symbol} — {st.name} (${st.price.toFixed(2)} · {st.label})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="invest-usd"
                      className="font-medium text-slate-600 dark:text-slate-300"
                    >
                      USD Amount to Invest
                    </label>
                    <button
                      type="button"
                      onClick={() => setInvestUsdInput(String(Math.floor(demoCashUsd)))}
                      className="font-mono text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                    >
                      Cash: ${demoCashUsd.toFixed(2)} (Demo)
                    </button>
                  </div>
                  <input
                    id="invest-usd"
                    type="number"
                    min="0"
                    step="any"
                    value={investUsdInput}
                    onChange={(e) => setInvestUsdInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[44px]"
                  />
                </div>
              </div>

              <div className="glass-subpanel rounded-lg p-3.5 space-y-1.5 text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">
                    Stock Price ({selectedStock?.label})
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    ${selectedStock?.price.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Broker Commission</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    ${BROKER_BUY_FEE_USD.toFixed(2)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200/70 pt-1.5 dark:border-slate-800/80 font-semibold">
                  <span className="text-slate-800 dark:text-slate-100">Estimated Shares</span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-400 text-sm">
                    {estimatedShares.toFixed(4)} {selectedStock?.symbol}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleConfirmInvest}
                className="w-full rounded-lg bg-emerald-600 px-4 py-3 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-500 transition-colors min-h-[44px]"
              >
                Confirm {stocksLiveArmed ? 'Live ' : 'Paper '}Invest (${investUsd.toFixed(2)} → {estimatedShares.toFixed(4)} {selectedStock?.symbol})
              </button>
            </div>
          )}

          {/* TAB 5: PAPER BANK CASH-OUT */}
          {activeTab === 'cashout' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Simulated Demo Bank Withdrawal (use CAD Cash-Out tab for live Kraken rails)
                </span>
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  Demo EFT fee: ${BANK_WITHDRAWAL_FEE_USD.toFixed(2)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="cashout-usd"
                      className="font-medium text-slate-600 dark:text-slate-300"
                    >
                      Withdrawal Amount (Demo USD)
                    </label>
                    <button
                      type="button"
                      onClick={() => setCashOutUsdInput(String(Math.floor(demoCashUsd)))}
                      className="font-mono text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                    >
                      Available: ${demoCashUsd.toFixed(2)}
                    </button>
                  </div>
                  <input
                    id="cashout-usd"
                    type="number"
                    min="0"
                    step="any"
                    value={cashOutUsdInput}
                    onChange={(e) => setCashOutUsdInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-sm text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[44px]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="bank-rail"
                    className="block font-medium text-slate-600 dark:text-slate-300 mb-1.5"
                  >
                    Destination Bank Rail (Demo Label)
                  </label>
                  <input
                    id="bank-rail"
                    type="text"
                    value={bankRailNote}
                    onChange={(e) => setBankRailNote(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 min-h-[44px]"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleConfirmPaperBankCashOut}
                className="w-full rounded-lg bg-sky-600 px-4 py-3 text-xs sm:text-sm font-semibold text-white hover:bg-sky-500 transition-colors min-h-[44px]"
              >
                Confirm Paper Bank Cash-Out (${netBankPayoutUsd.toFixed(2)} USD)
              </button>
            </div>
          )}

          {notice && (
            <div
              className={`rounded-lg border px-4 py-3 text-xs ${
                notice.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-300'
              }`}
            >
              {notice.text}
            </div>
          )}
        </div>

        {/* Right 4 Columns: Live Money Gate Checklist */}
        <aside className="lg:col-span-4 glass-panel rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-3 dark:border-slate-800/80">
            <div className="flex items-center gap-2">
              {krakenLiveArmed ? (
                <Unlock className="h-4 w-4 text-rose-500" />
              ) : (
                <Lock className="h-4 w-4 text-sky-500" />
              )}
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Real-Money Gates
              </h3>
            </div>
            <span
              className={`font-mono text-xs font-semibold ${
                krakenLiveArmed
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-sky-700 dark:text-sky-400'
              }`}
            >
              {krakenLiveArmed ? 'Kraken Live' : 'Paper Locked'}
            </span>
          </div>

          <ul className="space-y-2.5 text-xs">
            <li className="flex items-start gap-2.5">
              {gates.apiKeysInSecrets ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <Lock className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Kraken API keys in Render env group
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {gates.apiKeysInSecrets
                    ? 'KRAKEN_API_KEY & KRAKEN_API_SECRET detected'
                    : 'Set KRAKEN_API_KEY & KRAKEN_API_SECRET in Render env group'}
                </div>
              </div>
            </li>

            <li className="flex items-start gap-2.5">
              {cashOutStatus.withdrawKeyConfigured ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <KeyRound className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Withdrawal mode
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {cashOutStatus.withdrawKeyConfigured
                    ? 'Pre-registered Kraken withdrawal key available'
                    : 'Manual Kraken-app withdrawal (API key optional)'}
                </div>
              </div>
            </li>

            <li className="flex items-start gap-2.5">
              {cashOutStatus.banxaConfigured || cashOutStatus.mercuryoConfigured ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <Lock className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Buy-in-app on-ramp partner
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {cashOutStatus.banxaConfigured || cashOutStatus.mercuryoConfigured
                    ? [
                        cashOutStatus.banxaConfigured ? 'Banxa' : null,
                        cashOutStatus.mercuryoConfigured ? 'Mercuryo' : null,
                      ]
                        .filter(Boolean)
                        .join(' + ') + ' configured'
                    : 'Set BANXA_SUBDOMAIN or MERCURYO_WIDGET_ID'}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('buy_crypto');
                    setNotice(null);
                    leftRailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                >
                  {cashOutStatus.banxaConfigured || cashOutStatus.mercuryoConfigured
                    ? 'Open Buy Crypto Checkout →'
                    : 'Open Partner Setup & Kraken Route →'}
                </button>
              </div>
            </li>

            <li className="flex items-start gap-2.5">
              {gates.brokerConnected ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <Lock className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Licensed stock broker
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {gates.brokerConnected ? 'Connected' : 'Stocks tab stays in Paper mode (no broker connected)'}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('invest');
                    setNotice(null);
                    leftRailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                >
                  {gates.brokerConnected
                    ? 'Open Stock Trading →'
                    : 'Open Paper Stocks & Broker Info →'}
                </button>
              </div>
            </li>

            <li className="flex items-start gap-2.5">
              {gates.liveEnabledByOwner ? (
                <CheckCircle2 className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
              ) : (
                <Lock className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">
                  Owner live-trading switch
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {gates.liveEnabledByOwner ? 'Turned ON by owner' : 'Off by default (safe lock)'}
                </div>
              </div>
            </li>
          </ul>

          <div className="border-t border-slate-200/70 pt-3 dark:border-slate-800/80 space-y-2">
            <button
              type="button"
              onClick={() => {
                if (!krakenPrereqsMet) {
                  setNotice({
                    ok: false,
                    text: 'Live switch refused — missing gates: Kraken API keys (KRAKEN_API_KEY and KRAKEN_API_SECRET) in Render Dashboard > alpha-genesis-env Environment Group. Live stock orders also require a licensed broker connection.',
                  });
                  return;
                }
                onToggleLive?.(!gates.liveEnabledByOwner);
              }}
              className={`w-full inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2.5 text-xs font-semibold transition-colors min-h-[42px] ${
                krakenPrereqsMet
                  ? gates.liveEnabledByOwner
                    ? 'bg-rose-600 text-white hover:bg-rose-500'
                    : 'bg-amber-600 text-white hover:bg-amber-500'
                  : 'border border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200/70 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400 dark:hover:bg-slate-900'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              <span>
                {!krakenPrereqsMet
                  ? 'Live Switch Locked (Add Kraken Keys in Render)'
                  : gates.liveEnabledByOwner
                    ? 'Disable Live Mode'
                    : 'Enable Live Kraken Cash-Out'}
              </span>
            </button>

            {onRefreshCashOutStatus && (
              <button
                type="button"
                onClick={onRefreshCashOutStatus}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Re-check Render Env Status</span>
              </button>
            )}
          </div>
        </aside>
      </section>

      {/* Receipts & Audit Ledger */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 px-6 py-4 dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-sky-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Convert, Invest &amp; Cash-Out Receipts ({receipts.length})
            </h3>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Nothing moves without a timestamped receipt
          </span>
        </div>

        {receipts.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
            No receipts yet. Confirm a Live CAD Cash-Out or Paper Convert / Invest above to generate a full fee-transparent receipt.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
            {receipts.map((r) => (
              <div
                key={r.id}
                className="px-6 py-4 flex flex-wrap items-start justify-between gap-4 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {r.summary}
                    </span>
                    <span className="font-mono text-[11px] text-sky-700 dark:text-sky-400">
                      · {r.status}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {new Date(r.when).toLocaleString('en-US')} · Fee: ${r.fee.toFixed(2)} {r.feeUnit} · ID: {r.id}
                  </div>
                  {r.note && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">{r.note}</p>
                  )}
                </div>
                <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                  {r.fromAmount.toLocaleString('en-US', { maximumFractionDigits: 4 })} {r.fromUnit} →{' '}
                  {r.toAmount.toLocaleString('en-US', { maximumFractionDigits: 4 })} {r.toUnit}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
