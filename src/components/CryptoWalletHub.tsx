import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  HelpCircle,
  KeyRound,
  Lock,
  Pencil,
  PieChart as PieChartIcon,
  QrCode,
  Search,
  Send,
  ShieldCheck,
  StickyNote,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ASSET_NOTE_MAX_LENGTH,
  ChainNetwork,
  CryptoAppState,
  CryptoSymbol,
  CsvValidationIssue,
  MarketAsset,
  ParsedCsvTable,
  detectPortfolioCsvColumns,
  mapPortfolioCsvRows,
  parseCsvTable,
} from '../engine/cryptoPlatformSimulator';
import {
  CryptoCurve,
  CurveSignVerifyResult,
  MultiChainDerivedWallet,
  deriveMultiChainAccounts,
  signAndVerifyMultiCurve,
} from '../engine/multichainCrypto';
import type { WalletAddresses } from './AlphaGenesisMultiChainWallet';
import { TokenBadge } from './TokenBadges';
import { downloadPortfolioSummaryPdf } from '../services/portfolioPdfReport';

interface CryptoWalletHubProps {
  cryptoState: CryptoAppState;
  markets: MarketAsset[];
  walletAddresses?: WalletAddresses | null;
  onOpenWallet?: () => void;
  onTransfer: (params: {
    symbol: CryptoSymbol;
    chain: ChainNetwork;
    recipient: string;
    amount: number;
  }) => { ok: boolean; message: string };
  onFiatRamp: (params: {
    side: 'buy' | 'sell';
    symbol: CryptoSymbol;
    cryptoAmount: number;
    priceUsd: number;
  }) => { ok: boolean; message: string };
  onImportPortfolio?: (params: {
    balances: Partial<Record<CryptoSymbol, number>>;
    fiatUsdBalance?: number | null;
    mode: 'update' | 'replace';
    fileName?: string;
    validationIssues?: CsvValidationIssue[];
  }) => { ok: boolean; message: string };
  onUpdateAssetNote?: (symbol: CryptoSymbol, note: string) => { ok: boolean; message: string };
  isCloudSynced?: boolean;
  agwBasketLive?: boolean;
}

export const CryptoWalletHub: React.FC<CryptoWalletHubProps> = ({
  cryptoState,
  markets,
  walletAddresses = null,
  onOpenWallet,
  onTransfer,
  onFiatRamp,
  onImportPortfolio,
  onUpdateAssetNote,
  isCloudSynced = false,
  agwBasketLive = false,
}) => {
  const [derivedWallet, setDerivedWallet] = useState<MultiChainDerivedWallet | null>(null);
  const [mnemonicInput, setMnemonicInput] = useState('');
  const [deriving, setDeriving] = useState(false);
  const [deriveErr, setDeriveErr] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [qrChain, setQrChain] = useState<
    'bitcoin' | 'ethereum' | 'substrate' | 'solana' | 'cosmos' | 'alpha'
  >('ethereum');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  // Multi-curve signing test
  const [signCurve, setSignCurve] = useState<CryptoCurve>('sr25519');
  const [signMessage, setSignMessage] = useState('AlphaGenesis Cross-Chain Authorization #1');
  const [signResult, setSignResult] = useState<CurveSignVerifyResult | null>(null);
  const [signErr, setSignErr] = useState<string | null>(null);

  // Send / Fiat On-Ramp tabs
  const [actionMode, setActionMode] = useState<'send' | 'ramp'>('send');
  const [sendSymbol, setSendSymbol] = useState<CryptoSymbol>('ETH');
  const [sendChain, setSendChain] = useState<ChainNetwork>('Ethereum EVM');
  const [sendRecipient, setSendRecipient] = useState('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
  const [sendAmount, setSendAmount] = useState('0.25');

  const [rampSide, setRampSide] = useState<'buy' | 'sell'>('buy');
  const [rampSymbol, setRampSymbol] = useState<CryptoSymbol>('BTC');
  const [rampAmount, setRampAmount] = useState('0.05');
  const [actionFeedback, setActionFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [vaultPassphrase, setVaultPassphrase] = useState('');
  const [vaultExportStatus, setVaultExportStatus] = useState<string | null>(null);
  const [portfolioCsvSaved, setPortfolioCsvSaved] = useState(false);
  const [portfolioPdfSaved, setPortfolioPdfSaved] = useState(false);

  // Portfolio CSV import & column mapping state
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importCsvTable, setImportCsvTable] = useState<ParsedCsvTable | null>(null);
  const [importSymbolCol, setImportSymbolCol] = useState<number>(0);
  const [importQuantityCol, setImportQuantityCol] = useState<number>(1);
  const [importMode, setImportMode] = useState<'update' | 'replace'>('update');
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [showCsvFormatHelp, setShowCsvFormatHelp] = useState(false);
  const [holdingsSearch, setHoldingsSearch] = useState('');
  const [editingNoteTarget, setEditingNoteTarget] = useState<{
    symbol: CryptoSymbol;
    area: 'card' | 'row';
  } | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);

  const priceMap = markets.reduce<Record<string, number>>((acc, m) => {
    acc[m.symbol] = m.priceUsd;
    return acc;
  }, {});

  // Auto-generate an initial ephemeral multi-chain HD wallet on first open
  useEffect(() => {
    let active = true;
    deriveMultiChainAccounts(undefined, 12)
      .then((res) => {
        if (active) setDerivedWallet(res);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, []);

  const activeQrAddress = walletAddresses
    ? qrChain === 'bitcoin'
      ? walletAddresses.bitcoin.address
      : qrChain === 'ethereum'
        ? walletAddresses.ethereum.address
        : qrChain === 'substrate'
          ? walletAddresses.polkadot.address
          : qrChain === 'solana'
            ? walletAddresses.solana.address
            : qrChain === 'alpha'
              ? walletAddresses.alpha.address
              : walletAddresses.cosmos.address
    : derivedWallet
      ? qrChain === 'bitcoin'
        ? derivedWallet.bitcoin.address
        : qrChain === 'ethereum'
          ? derivedWallet.ethereum.address
          : qrChain === 'substrate'
            ? derivedWallet.substrate.ss58Generic
            : qrChain === 'solana'
              ? derivedWallet.solana.address
              : derivedWallet.cosmos.cosmosAddress
      : '';

  useEffect(() => {
    if (!activeQrAddress) return;
    let active = true;
    QRCode.toDataURL(activeQrAddress, {
      width: 176,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [activeQrAddress]);

  const handleDerive = async (wordCount: 12 | 24, useInput: boolean) => {
    setDeriving(true);
    setDeriveErr(null);
    setSignResult(null);
    try {
      const payload = useInput ? { mnemonic: mnemonicInput } : { wordCount };
      let data: MultiChainDerivedWallet;
      try {
        const resp = await fetch('/api/crypto/derive-multichain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = (await resp.json()) as MultiChainDerivedWallet & { error?: string };
        if (!resp.ok) throw new Error(json.error || 'Derivation failed');
        data = json;
      } catch {
        data = await deriveMultiChainAccounts(useInput ? mnemonicInput : undefined, wordCount);
      }
      setDerivedWallet(data);
      if (useInput) setMnemonicInput('');
    } catch (err) {
      setDeriveErr(err instanceof Error ? err.message : 'Invalid mnemonic');
    } finally {
      setDeriving(false);
    }
  };

  const handleSignVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!derivedWallet) return;
    setSignErr(null);
    try {
      let res: CurveSignVerifyResult;
      try {
        const resp = await fetch('/api/crypto/sign-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mnemonic: derivedWallet.mnemonic,
            curve: signCurve,
            message: signMessage,
          }),
        });
        const json = (await resp.json()) as CurveSignVerifyResult & { error?: string };
        if (!resp.ok) throw new Error(json.error || 'Signing failed');
        res = json;
      } catch {
        res = await signAndVerifyMultiCurve({
          mnemonic: derivedWallet.mnemonic,
          curve: signCurve,
          message: signMessage,
        });
      }
      setSignResult(res);
    } catch (err) {
      setSignErr(err instanceof Error ? err.message : 'Signing failed');
    }
  };

  const handleCopy = async (label: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(label);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleExportEncryptedVault = async () => {
    if (!derivedWallet) return;
    if (vaultPassphrase.length < 8) {
      setVaultExportStatus('Enter an encryption passphrase of at least 8 characters.');
      return;
    }
    try {
      const enc = new TextEncoder();
      const salt = window.crypto.getRandomValues(new Uint8Array(16));
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const baseKey = await window.crypto.subtle.importKey(
        'raw',
        enc.encode(vaultPassphrase),
        'PBKDF2',
        false,
        ['deriveKey']
      );
      const aesKey = await window.crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt']
      );
      const ciphertext = await window.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        aesKey,
        enc.encode(
          JSON.stringify({
            mnemonic: derivedWallet.mnemonic,
            bitcoin: derivedWallet.bitcoin.address,
            ethereum: derivedWallet.ethereum.address,
            substrate: derivedWallet.substrate.ss58Generic,
            solana: derivedWallet.solana.address,
            cosmos: derivedWallet.cosmos.cosmosAddress,
          })
        )
      );
      const toB64 = (buf: ArrayBuffer | Uint8Array) =>
        btoa(String.fromCharCode(...new Uint8Array(buf)));
      const payload = {
        format: 'alpha-genesis-vault-v1',
        kdf: 'PBKDF2-SHA256-120000',
        cipher: 'AES-256-GCM',
        saltB64: toB64(salt),
        ivB64: toB64(iv),
        ciphertextB64: toB64(ciphertext),
        publicAddresses: {
          bitcoin: derivedWallet.bitcoin.address,
          ethereum: derivedWallet.ethereum.address,
          polkadot: derivedWallet.substrate.ss58Polkadot,
          solana: derivedWallet.solana.address,
          cosmos: derivedWallet.cosmos.cosmosAddress,
        },
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `alpha-genesis-keystore-${derivedWallet.ethereum.address.slice(2, 8)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setVaultPassphrase('');
      setVaultExportStatus('Downloaded PBKDF2 + AES-256-GCM encrypted multi-chain keystore JSON.');
    } catch {
      setVaultExportStatus('WebCrypto AES-256-GCM export requires a secure browser context.');
    }
  };

  const handleExportActivityCsv = () => {
    const header = ['Timestamp', 'Category', 'Chain', 'Summary', 'Fee', 'TxHash'];
    const rows = cryptoState.activity.map((a) =>
      [a.timestamp, a.category, a.chain, `"${a.summary.replace(/"/g, '""')}"`, a.feeLabel, a.txHash].join(',')
    );
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'alpha-genesis-crypto-ledger.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPortfolioCsv = () => {
    const escapeCsv = (val: string | number): string => {
      const str = String(val);
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const exportedAt = new Date().toISOString();
    const dateStamp = exportedAt.slice(0, 10);
    const marketBySym = new Map(markets.map((m) => [m.symbol, m]));
    const totalPortfolioUsd = totalCryptoUsd + cryptoState.fiatUsdBalance;
    const balanceStatus = walletAddresses
      ? 'Demo balance (Wallet connected)'
      : 'Demo balance (Simulated)';

    const addressForSymbol = (sym: CryptoSymbol): string => {
      if (!walletAddresses) return 'Not connected';
      switch (sym) {
        case 'BTC':
          return walletAddresses.bitcoin.address;
        case 'ETH':
        case 'AGW':
        case 'USDC':
          return walletAddresses.ethereum.address;
        case 'SOL':
          return walletAddresses.solana.address;
        case 'DOT':
          return walletAddresses.polkadot.address;
        case 'ATOM':
          return walletAddresses.cosmos.address;
        default:
          return '';
      }
    };

    const header = [
      'Symbol',
      'Asset Name',
      'Quantity',
      'Unit Price (USD)',
      'Value (USD)',
      'Allocation (%)',
      '24h Change (%)',
      'Balance Type',
      'Receiving Address',
      'Notes',
      'Exported At',
    ];

    const assetRows = (Object.keys(cryptoState.balances) as CryptoSymbol[]).map((sym) => {
      const qty = cryptoState.balances[sym] || 0;
      const market = marketBySym.get(sym);
      const unitPrice = market?.priceUsd ?? priceMap[sym] ?? 0;
      const valueUsd = qty * unitPrice;
      const allocPct = totalPortfolioUsd > 0 ? (valueUsd / totalPortfolioUsd) * 100 : 0;
      const change24h = market ? market.change24h.toFixed(2) : '0.00';
      const baseNote =
        sym === 'AGW'
          ? agwBasketLive
            ? 'Live on-chain basket share NAV (navPerShare)'
            : 'App-assigned price pegged to ETH; no independent real market'
          : market?.chain
            ? `${market.chain} spot market`
            : 'Spot market price';
      const userNote = cryptoState.assetNotes?.[sym]?.trim();
      const note = userNote ? `${userNote} (${baseNote})` : baseNote;

      return [
        sym,
        market?.name || sym,
        qty.toFixed(8).replace(/\.?0+$/, '') || '0',
        unitPrice.toFixed(sym === 'USDC' ? 4 : 2),
        valueUsd.toFixed(2),
        allocPct.toFixed(2),
        change24h,
        balanceStatus,
        addressForSymbol(sym),
        note,
        exportedAt,
      ]
        .map(escapeCsv)
        .join(',');
    });

    const cashAllocPct =
      totalPortfolioUsd > 0 ? (cryptoState.fiatUsdBalance / totalPortfolioUsd) * 100 : 0;
    const cashRow = [
      'USD',
      'USD Cash (Demo)',
      cryptoState.fiatUsdBalance.toFixed(2),
      '1.00',
      cryptoState.fiatUsdBalance.toFixed(2),
      cashAllocPct.toFixed(2),
      '0.00',
      balanceStatus,
      'N/A',
      'Simulated USD cash balance',
      exportedAt,
    ]
      .map(escapeCsv)
      .join(',');

    const totalRow = [
      'TOTAL',
      'Total Portfolio Value',
      '',
      '',
      totalPortfolioUsd.toFixed(2),
      totalPortfolioUsd > 0 ? '100.00' : '0.00',
      '',
      balanceStatus,
      '',
      'Crypto holdings + Demo USD cash',
      exportedAt,
    ]
      .map(escapeCsv)
      .join(',');

    const csv = [header.map(escapeCsv).join(','), ...assetRows, cashRow, totalRow].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alpha-genesis-portfolio-${dateStamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setPortfolioCsvSaved(true);
    window.setTimeout(() => setPortfolioCsvSaved(false), 2000);
  };

  const handleExportPortfolioPdf = () => {
    downloadPortfolioSummaryPdf({
      cryptoState,
      markets,
      walletAddresses,
    });
    setPortfolioPdfSaved(true);
    window.setTimeout(() => setPortfolioPdfSaved(false), 2000);
  };

  const mappedPortfolioImport = useMemo(() => {
    if (!importCsvTable || importCsvTable.headers.length === 0) return null;
    return mapPortfolioCsvRows(importCsvTable, importSymbolCol, importQuantityCol);
  }, [importCsvTable, importSymbolCol, importQuantityCol]);

  const handleCsvFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportFeedback(null);
    if (file.size > 2 * 1024 * 1024) {
      setImportFeedback({ ok: false, text: 'CSV file is too large (max 2 MB).' });
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseCsvTable(text);
      if (parsed.headers.length < 2 || parsed.rows.length === 0) {
        setImportCsvTable(null);
        setImportFileName(null);
        setImportFeedback({
          ok: false,
          text: 'Could not read portfolio rows. Make sure the CSV has a header row and at least two columns (Symbol, Quantity).',
        });
        return;
      }

      const detected = detectPortfolioCsvColumns(parsed.headers);
      setImportFileName(file.name);
      setImportCsvTable(parsed);
      setImportSymbolCol(detected.symbolCol);
      setImportQuantityCol(detected.quantityCol);
    } catch {
      setImportFeedback({ ok: false, text: 'Failed to read the selected CSV file.' });
    }
  };

  const handleApplyPortfolioImport = () => {
    if (!mappedPortfolioImport || !onImportPortfolio) return;
    if (!mappedPortfolioImport.isValid) {
      setImportFeedback({
        ok: false,
        text:
          mappedPortfolioImport.validationIssues[0]?.message ||
          'Validation failed. Fix missing symbols, invalid quantity formats, or duplicate entries before importing.',
      });
      return;
    }
    const res = onImportPortfolio({
      balances: mappedPortfolioImport.balances,
      fiatUsdBalance: mappedPortfolioImport.fiatUsdBalance,
      mode: importMode,
      fileName: importFileName || undefined,
      validationIssues: mappedPortfolioImport.validationIssues,
    });
    setImportFeedback({ ok: res.ok, text: res.message });
    if (res.ok) {
      setImportCsvTable(null);
      setImportFileName(null);
    }
  };

  const handleStartEditNote = (symbol: CryptoSymbol, area: 'card' | 'row') => {
    setEditingNoteTarget({ symbol, area });
    setNoteDraft(cryptoState.assetNotes?.[symbol] || '');
    setNoteError(null);
  };

  const handleSaveAssetNote = (symbol: CryptoSymbol, valueToSave = noteDraft) => {
    if (!onUpdateAssetNote) return;
    const res = onUpdateAssetNote(symbol, valueToSave);
    if (!res.ok) {
      setNoteError(res.message);
      return;
    }
    setEditingNoteTarget(null);
    setNoteDraft('');
    setNoteError(null);
  };

  const handleCancelAssetNote = () => {
    setEditingNoteTarget(null);
    setNoteDraft('');
    setNoteError(null);
  };

  const totalCryptoUsd = (Object.keys(cryptoState.balances) as CryptoSymbol[]).reduce(
    (sum, s) => sum + (cryptoState.balances[s] || 0) * (priceMap[s] || 0),
    0
  );

  const portfolioAllocation = useMemo(() => {
    const ASSET_STYLES: Record<CryptoSymbol, { color: string; bgClass: string }> = {
      BTC: { color: '#f59e0b', bgClass: 'bg-amber-500' },
      ETH: { color: '#6366f1', bgClass: 'bg-indigo-500' },
      SOL: { color: '#14b8a6', bgClass: 'bg-teal-500' },
      DOT: { color: '#ec4899', bgClass: 'bg-pink-500' },
      ATOM: { color: '#8b5cf6', bgClass: 'bg-violet-500' },
      USDC: { color: '#0ea5e9', bgClass: 'bg-sky-500' },
      AGW: { color: '#10b981', bgClass: 'bg-emerald-500' },
    };
    const marketBySym = new Map(markets.map((m) => [m.symbol, m]));
    const rows = (Object.keys(cryptoState.balances) as CryptoSymbol[]).map((symbol) => {
      const quantity = cryptoState.balances[symbol] || 0;
      const market = marketBySym.get(symbol);
      const unitPrice = market?.priceUsd ?? 0;
      const valueUsd = quantity * unitPrice;
      const percentage = totalCryptoUsd > 0 ? (valueUsd / totalCryptoUsd) * 100 : 0;
      const assetStyle = ASSET_STYLES[symbol] || { color: '#64748b', bgClass: 'bg-slate-500' };
      return {
        symbol,
        name: market?.name || symbol,
        quantity,
        valueUsd,
        percentage: Number(percentage.toFixed(2)),
        color: assetStyle.color,
        bgClass: assetStyle.bgClass,
      };
    });
    rows.sort((a, b) => b.valueUsd - a.valueUsd);
    const slices = rows.filter((r) => r.valueUsd > 0);
    return { rows, slices };
  }, [cryptoState.balances, markets, totalCryptoUsd]);

  const allPortfolioSymbols = useMemo(
    () => Object.keys(cryptoState.balances) as CryptoSymbol[],
    [cryptoState.balances]
  );

  const filteredPortfolioSymbols = useMemo(() => {
    const query = holdingsSearch.trim().toUpperCase();
    if (!query) return allPortfolioSymbols;
    return allPortfolioSymbols.filter((sym) => sym.toUpperCase().includes(query));
  }, [allPortfolioSymbols, holdingsSearch]);

  const sentimentMetrics = useMemo(() => {
    if (markets.length === 0) {
      return {
        avgChange24h: 0,
        avgVolatility24h: 0,
        advancers: 0,
        sentimentLabel: 'Neutral' as 'Bullish' | 'Neutral' | 'Bearish',
        topMover: null as MarketAsset | null,
        chartData: [] as Array<{
          symbol: string;
          name: string;
          change24h: number;
          volatility24h: number;
          priceUsd: number;
        }>,
      };
    }

    let sumChange = 0;
    let sumAbsVol = 0;
    let advancers = 0;
    let topMover = markets[0];

    const chartData = markets.map((asset) => {
      sumChange += asset.change24h;
      const absVol = Math.abs(asset.change24h);
      sumAbsVol += absVol;
      if (asset.change24h >= 0) advancers += 1;
      if (absVol > Math.abs(topMover.change24h)) {
        topMover = asset;
      }
      return {
        symbol: asset.symbol,
        name: asset.name,
        change24h: Number(asset.change24h.toFixed(2)),
        volatility24h: Number(absVol.toFixed(2)),
        priceUsd: asset.priceUsd,
      };
    });

    const avgChange24h = sumChange / markets.length;
    const avgVolatility24h = sumAbsVol / markets.length;
    const sentimentLabel: 'Bullish' | 'Neutral' | 'Bearish' =
      avgChange24h >= 1.0 ? 'Bullish' : avgChange24h <= -1.0 ? 'Bearish' : 'Neutral';

    return {
      avgChange24h,
      avgVolatility24h,
      advancers,
      sentimentLabel,
      topMover,
      chartData,
    };
  }, [markets]);

  return (
    <div className="space-y-6">
      {/* Market Sentiment & 24h Trend Volatility */}
      <div className="glass-panel rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Market Sentiment &amp; 24h Trend Volatility
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Cross-asset 24h directional drift (%) and dispersion across all {markets.length} tracked markets
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-right font-mono tabular-nums">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Sentiment
              </div>
              <div
                className={`mt-0.5 text-sm font-bold ${
                  sentimentMetrics.sentimentLabel === 'Bullish'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : sentimentMetrics.sentimentLabel === 'Bearish'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {sentimentMetrics.sentimentLabel}
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Avg 24h Move
              </div>
              <div
                className={`mt-0.5 text-sm font-semibold ${
                  sentimentMetrics.avgChange24h >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {sentimentMetrics.avgChange24h >= 0 ? '+' : ''}
                {sentimentMetrics.avgChange24h.toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Mean |Volatility|
              </div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {sentimentMetrics.avgVolatility24h.toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Breadth / Mover
              </div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {sentimentMetrics.advancers}/{markets.length}
                {sentimentMetrics.topMover
                  ? ` · ${sentimentMetrics.topMover.symbol}`
                  : ''}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={sentimentMetrics.chartData}
              margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} vertical={false} />
              <XAxis
                dataKey="symbol"
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(val: number) => `${val > 0 ? '+' : ''}${val}%`}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <ReferenceLine y={0} stroke="#64748b" strokeOpacity={0.45} />
              <Tooltip
                cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const item = payload[0].payload as {
                    symbol: string;
                    name: string;
                    change24h: number;
                    volatility24h: number;
                    priceUsd: number;
                  };
                  return (
                    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-md dark:border-slate-700 dark:bg-slate-900">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.symbol} · {item.name}
                      </div>
                      <div className="mt-1 space-y-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        <div>
                          Spot: ${item.priceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
                        </div>
                        <div className={item.change24h >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                          24h Trend: {item.change24h >= 0 ? '+' : ''}
                          {item.change24h.toFixed(2)}%
                        </div>
                        <div>|Volatility|: {item.volatility24h.toFixed(2)}%</div>
                      </div>
                    </div>
                  );
                }}
              />
              <Bar dataKey="change24h" radius={[4, 4, 0, 0]} maxBarSize={42}>
                {sentimentMetrics.chartData.map((entry) => (
                  <Cell
                    key={entry.symbol}
                    fill={entry.change24h >= 0 ? '#10b981' : '#f43f5e'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Portfolio Balances Grid */}
      <div className="glass-panel rounded-xl p-5">
        {!walletAddresses ? (
          <div className="mb-4 rounded-lg border border-amber-400/50 bg-amber-50/90 px-3.5 py-2.5 text-xs font-medium text-amber-950 dark:border-amber-500/35 dark:bg-amber-950/35 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Demo balances — live prices, simulated holdings</strong>
            </span>
            {onOpenWallet && (
              <button
                type="button"
                onClick={onOpenWallet}
                className="rounded bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800 dark:bg-amber-500 dark:text-slate-950 whitespace-nowrap"
              >
                Connect Wallet
              </button>
            )}
          </div>
        ) : (
          <div className="mb-4 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-950 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Wallet Identity Active:</strong>{' '}
              <span className="font-mono">
                {walletAddresses.ethereum.address.slice(0, 8)}...{walletAddresses.ethereum.address.slice(-6)}
              </span>{' '}
              · BTC{' '}
              <span className="font-mono">
                {walletAddresses.bitcoin.address.slice(0, 10)}...
              </span>
            </span>
            {onOpenWallet && (
              <button
                type="button"
                onClick={onOpenWallet}
                className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
              >
                Open Genesis Key Wallet
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Multi-Chain Portfolio Holdings
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Unified crypto + USD cash balances across Bitcoin, Ethereum, Solana, Polkadot, Cosmos &amp; ILP
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={csvFileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleCsvFileSelected(e)}
              className="hidden"
            />
            {onImportPortfolio && (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => csvFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Portfolio CSV
                </button>
                <div className="relative group">
                  <button
                    type="button"
                    onClick={() => setShowCsvFormatHelp((prev) => !prev)}
                    aria-expanded={showCsvFormatHelp}
                    aria-label="Show expected CSV import format"
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      showCsvFormatHelp
                        ? 'border-sky-500/50 bg-sky-50 text-sky-800 dark:border-sky-400/50 dark:bg-sky-950/60 dark:text-sky-200'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Help/Format</span>
                  </button>
                  <div
                    role="tooltip"
                    className="pointer-events-none absolute left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-0 top-full z-20 mt-1.5 hidden w-64 rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] leading-relaxed text-slate-700 shadow-lg group-hover:block group-focus-within:block dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Expected CSV Header
                    </div>
                    <div className="mt-1 rounded bg-slate-100 px-2 py-1 font-mono text-[10px] text-slate-800 dark:bg-slate-950 dark:text-slate-200">
                      Symbol,Quantity
                    </div>
                    <p className="mt-1 text-slate-500 dark:text-slate-400">
                      Click to view full example rows, supported assets, and validation rules.
                    </p>
                  </div>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={handleExportPortfolioCsv}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {portfolioCsvSaved ? <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> : <Download className="h-3.5 w-3.5" />}
              {portfolioCsvSaved ? 'Portfolio CSV Saved' : 'Export Portfolio CSV'}
            </button>
            <button
              type="button"
              onClick={handleExportPortfolioPdf}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {portfolioPdfSaved ? <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> : <FileText className="h-3.5 w-3.5" />}
              {portfolioPdfSaved ? 'PDF Report Saved' : 'Export PDF Report'}
            </button>
            <div className="text-right font-mono tabular-nums">
              <div className="text-lg font-bold text-slate-900 dark:text-slate-100">
                ${totalCryptoUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Demo Cash: ${cryptoState.fiatUsdBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </div>
            </div>
          </div>
        </div>

        {showCsvFormatHelp && onImportPortfolio && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/90 p-3.5 text-xs dark:border-slate-700 dark:bg-slate-900/75">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <HelpCircle className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Portfolio CSV Import Format Legend</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCsvFormatHelp(false)}
                aria-label="Close CSV format legend"
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Expected Header &amp; Example Rows
                </div>
                <pre className="rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-800 overflow-x-auto dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">{`Symbol,Quantity
BTC,0.45
ETH,4.8
USDC,12500.00
USD,25000.00`}</pre>
              </div>
              <div className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-100">Auto-detected columns:</span>{' '}
                  <span className="font-mono">Symbol / Ticker / Asset</span> and{' '}
                  <span className="font-mono">Quantity / Qty / Amount / Balance</span> (extra columns or exported CSV files are supported and can be remapped).
                </div>
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-100">Supported assets:</span>{' '}
                  <span className="font-mono">BTC, ETH, SOL, DOT, ATOM, USDC, AGW, USD</span> (or full names like Bitcoin, Ethereum).
                </div>
                <div>
                  <span className="font-semibold text-slate-800 dark:text-slate-100">Validation rules:</span>{' '}
                  No blank or duplicate symbols; quantities must be non-negative decimals (optional <span className="font-mono">$</span> or commas). Exported <span className="font-mono">TOTAL</span> rows are ignored automatically.
                </div>
              </div>
            </div>
          </div>
        )}

        {importFeedback && (
          <div
            className={`mt-4 flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
              importFeedback.ok
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
                : 'border-rose-500/35 bg-rose-500/10 text-rose-900 dark:text-rose-200'
            }`}
          >
            <span>{importFeedback.text}</span>
            <button
              type="button"
              onClick={() => setImportFeedback(null)}
              aria-label="Dismiss import message"
              className="opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {importCsvTable && mappedPortfolioImport && (
          <div className="mt-4 rounded-xl border border-sky-500/35 bg-slate-50/90 p-4 space-y-4 dark:border-sky-500/30 dark:bg-slate-950/75">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  Map CSV Columns &amp; Preview Holdings ({importFileName})
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {importCsvTable.rows.length} data row{importCsvTable.rows.length === 1 ? '' : 's'} loaded ·{' '}
                  {mappedPortfolioImport.matchedRows.length} supported asset{mappedPortfolioImport.matchedRows.length === 1 ? '' : 's'} matched
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setImportCsvTable(null);
                  setImportFileName(null);
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              >
                <X className="h-3 w-3" />
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Asset Symbol Column
                </label>
                <select
                  value={importSymbolCol}
                  onChange={(e) => setImportSymbolCol(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {importCsvTable.headers.map((header, idx) => (
                    <option key={`${idx}-${header}`} value={idx}>
                      {header}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Quantity Column
                </label>
                <select
                  value={importQuantityCol}
                  onChange={(e) => setImportQuantityCol(Number(e.target.value))}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {importCsvTable.headers.map((header, idx) => (
                    <option key={`${idx}-${header}`} value={idx}>
                      {header}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Update Mode
                </label>
                <select
                  value={importMode}
                  onChange={(e) => setImportMode(e.target.value as 'update' | 'replace')}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  <option value="update">Update listed assets (keep others)</option>
                  <option value="replace">Replace all crypto holdings (zero unlisted)</option>
                </select>
              </div>
            </div>

            {/* Explicit CSV Validation Step */}
            {mappedPortfolioImport.validationIssues.length > 0 ? (
              <div className="rounded-lg border border-rose-500/40 bg-rose-50/90 p-3 text-xs text-rose-950 dark:border-rose-500/35 dark:bg-rose-950/35 dark:text-rose-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                    <span>
                      Validation failed ({mappedPortfolioImport.validationIssues.length} issue
                      {mappedPortfolioImport.validationIssues.length === 1 ? '' : 's'}) — local app state will not be updated
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    <span>Missing symbols: {mappedPortfolioImport.validationSummary.missingSymbols}</span>
                    <span>· Invalid quantities: {mappedPortfolioImport.validationSummary.invalidQuantities}</span>
                    <span>· Duplicate entries: {mappedPortfolioImport.validationSummary.duplicateEntries}</span>
                    {mappedPortfolioImport.validationSummary.unsupportedSymbols > 0 && (
                      <span>· Unsupported: {mappedPortfolioImport.validationSummary.unsupportedSymbols}</span>
                    )}
                    {mappedPortfolioImport.validationSummary.columnConflict && (
                      <span>· Column conflict</span>
                    )}
                  </div>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                  {mappedPortfolioImport.validationIssues.slice(0, 8).map((issue, idx) => (
                    <li key={`${issue.kind}-${issue.rowNumber ?? 'col'}-${idx}`}>{issue.message}</li>
                  ))}
                  {mappedPortfolioImport.validationIssues.length > 8 && (
                    <li className="font-medium">
                      +{mappedPortfolioImport.validationIssues.length - 8} additional validation error
                      {mappedPortfolioImport.validationIssues.length - 8 === 1 ? '' : 's'}
                    </li>
                  )}
                </ul>
              </div>
            ) : mappedPortfolioImport.isValid ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>
                  Validation passed — 0 missing symbols, 0 invalid quantity formats, 0 duplicate entries. Ready to update local portfolio balances.
                </span>
              </div>
            ) : null}

            {mappedPortfolioImport.matchedRows.length > 0 ? (
              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2">CSV Symbol</th>
                      <th className="px-3 py-2">Mapped Asset</th>
                      <th className="px-3 py-2 text-right">Current</th>
                      <th className="px-3 py-2 text-right">New Quantity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {mappedPortfolioImport.matchedRows.map((row) => {
                      const currentQty =
                        row.symbol === 'USD'
                          ? cryptoState.fiatUsdBalance
                          : cryptoState.balances[row.symbol] || 0;
                      return (
                        <tr key={`${row.symbol}-${row.rowNumber}`}>
                          <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{row.rawSymbol}</td>
                          <td className="px-3 py-2 font-semibold text-slate-900 dark:text-slate-100">
                            {row.symbol}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-500 dark:text-slate-400 tabular-nums">
                            {currentQty.toLocaleString('en-US', { maximumFractionDigits: 8 })}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
                            {row.quantity.toLocaleString('en-US', { maximumFractionDigits: 8 })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-lg border border-amber-400/50 bg-amber-50/90 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/35 dark:text-amber-200">
                No supported asset rows matched the selected columns. Adjust the Asset Symbol or Quantity column mapping above.
              </div>
            )}

            {mappedPortfolioImport.skippedRows.length > 0 && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Ignored {mappedPortfolioImport.skippedRows.length} summary row
                {mappedPortfolioImport.skippedRows.length === 1 ? '' : 's'}:{' '}
                {mappedPortfolioImport.skippedRows
                  .slice(0, 3)
                  .map((s) => `Row ${s.rowNumber} (${s.rawSymbol || 'blank'}: ${s.reason})`)
                  .join(' · ')}
                {mappedPortfolioImport.skippedRows.length > 3
                  ? ` · +${mappedPortfolioImport.skippedRows.length - 3} more`
                  : ''}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={!mappedPortfolioImport.isValid}
                onClick={handleApplyPortfolioImport}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-45"
              >
                <Check className="h-3.5 w-3.5" />
                {mappedPortfolioImport.isValid
                  ? `Apply ${mappedPortfolioImport.matchedRows.length} Validated Balance${mappedPortfolioImport.matchedRows.length === 1 ? '' : 's'}`
                  : mappedPortfolioImport.validationIssues.length > 0
                    ? `Fix ${mappedPortfolioImport.validationIssues.length} Validation Issue${mappedPortfolioImport.validationIssues.length === 1 ? '' : 's'} to Apply`
                    : 'No Valid Balances to Apply'}
              </button>
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={holdingsSearch}
              onChange={(e) => setHoldingsSearch(e.target.value)}
              placeholder="Filter holdings by symbol (e.g. BTC, ETH)..."
              aria-label="Filter portfolio holdings by asset symbol"
              className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            {holdingsSearch && (
              <button
                type="button"
                onClick={() => setHoldingsSearch('')}
                aria-label="Clear holdings filter"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {holdingsSearch.trim() !== '' && (
            <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Showing {filteredPortfolioSymbols.length} of {allPortfolioSymbols.length} asset
              {allPortfolioSymbols.length === 1 ? '' : 's'}
            </div>
          )}
        </div>

        {filteredPortfolioSymbols.length > 0 ? (
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {filteredPortfolioSymbols.map((sym) => {
              const qty = cryptoState.balances[sym] || 0;
              const usd = qty * (priceMap[sym] || 0);
              const existingNote = cryptoState.assetNotes?.[sym];
              const isEditingCard =
                editingNoteTarget?.symbol === sym && editingNoteTarget.area === 'card';
              return (
                <div
                  key={sym}
                  className="glass-subpanel rounded-lg p-3 flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-2">
                        <TokenBadge ticker={sym} size={20} />
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">{sym}</span>
                      </div>
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                        Demo balance
                      </span>
                    </div>
                    <div className="mt-1.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {qty.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      ${usd.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                    </div>
                    {sym === 'AGW' && (
                      <div
                        className={`mt-1 text-[10px] leading-snug ${
                          agwBasketLive
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {agwBasketLive
                          ? 'Live mainnet basket share NAV (navPerShare).'
                          : 'AGW price is assigned by the app and pegged to ETH — AGW has no real market.'}
                      </div>
                    )}
                  </div>

                  {onUpdateAssetNote && (
                    <div className="border-t border-slate-200/70 pt-2 dark:border-slate-800/80">
                      {isEditingCard ? (
                        <div className="space-y-1.5">
                          <textarea
                            rows={2}
                            maxLength={ASSET_NOTE_MAX_LENGTH}
                            value={noteDraft}
                            onChange={(e) => {
                              setNoteDraft(e.target.value);
                              if (noteError) setNoteError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                handleSaveAssetNote(sym);
                              } else if (e.key === 'Escape') {
                                handleCancelAssetNote();
                              }
                            }}
                            placeholder={`Note for ${sym}...`}
                            aria-label={`Edit note for ${sym}`}
                            autoFocus
                            className="w-full resize-none rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                          />
                          {noteError && (
                            <div className="text-[10px] text-rose-600 dark:text-rose-400">
                              {noteError}
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-1 text-[10px] text-slate-400">
                            <span className="font-mono tabular-nums">
                              {noteDraft.length}/{ASSET_NOTE_MAX_LENGTH}
                            </span>
                            <div className="flex items-center gap-1">
                              {existingNote && (
                                <button
                                  type="button"
                                  onClick={() => handleSaveAssetNote(sym, '')}
                                  title={`Delete ${sym} note`}
                                  aria-label={`Delete note for ${sym}`}
                                  className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={handleCancelAssetNote}
                                className="rounded px-1.5 py-0.5 font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveAssetNote(sym)}
                                className="rounded bg-sky-600 px-2 py-0.5 font-semibold text-white hover:bg-sky-500"
                              >
                                Save
                              </button>
                            </div>
                          </div>
                          <div className="text-[9px] text-slate-400 dark:text-slate-500">
                            {isCloudSynced
                              ? 'Saves locally & syncs to Firestore'
                              : 'Saves locally (sign in to sync to Firestore)'}
                          </div>
                        </div>
                      ) : existingNote ? (
                        <div className="group flex items-start justify-between gap-1.5">
                          <p
                            className="text-[11px] leading-snug text-slate-600 dark:text-slate-300 break-words min-w-0"
                            title={existingNote}
                          >
                            {existingNote}
                          </p>
                          <button
                            type="button"
                            onClick={() => handleStartEditNote(sym, 'card')}
                            aria-label={`Edit note for ${sym}`}
                            title={`Edit note for ${sym}`}
                            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleStartEditNote(sym, 'card')}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-sky-700 dark:text-slate-400 dark:hover:text-sky-400"
                        >
                          <StickyNote className="h-3 w-3" />
                          <span>Add note</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
            <span>
              No portfolio holdings match symbol &ldquo;{holdingsSearch.trim()}&rdquo;.
            </span>
            <button
              type="button"
              onClick={() => setHoldingsSearch('')}
              className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
            >
              Clear search
            </button>
          </div>
        )}

        {/* Crypto Portfolio Allocation Pie Chart */}
        <div className="mt-5 border-t border-slate-100 pt-5 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                <PieChartIcon className="h-3.5 w-3.5" />
              </div>
              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Crypto Portfolio Allocation Breakdown
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Percentage share by USD value across active crypto holdings
                </p>
              </div>
            </div>
            {portfolioAllocation.slices.length > 0 && (
              <div className="text-right font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                Top holding:{' '}
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {portfolioAllocation.slices[0].symbol} ({portfolioAllocation.slices[0].percentage.toFixed(1)}%)
                </span>
              </div>
            )}
          </div>

          {portfolioAllocation.slices.length > 0 ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
              <div className="lg:col-span-5 min-w-0 relative h-56 w-full">
                <ResponsiveContainer width="100%" height={224} debounce={50}>
                  <PieChart>
                    <Pie
                      data={portfolioAllocation.slices}
                      dataKey="percentage"
                      nameKey="symbol"
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={88}
                      paddingAngle={2}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {portfolioAllocation.slices.map((entry) => (
                        <Cell key={entry.symbol} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const item = payload[0].payload as {
                          symbol: CryptoSymbol;
                          name: string;
                          quantity: number;
                          valueUsd: number;
                          percentage: number;
                          color: string;
                          bgClass: string;
                        };
                        return (
                          <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-md dark:border-slate-700 dark:bg-slate-900">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                              <span className={`inline-block h-2 w-2 rounded-full ${item.bgClass}`} />
                              <span>
                                {item.symbol} · {item.name}
                              </span>
                            </div>
                            <div className="mt-1 space-y-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              <div>
                                Share: <span className="font-semibold text-slate-900 dark:text-slate-100">{item.percentage.toFixed(2)}%</span>
                              </div>
                              <div>
                                Value: ${item.valueUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </div>
                              <div>
                                Holdings: {item.quantity.toLocaleString('en-US', { maximumFractionDigits: 6 })} {item.symbol}
                              </div>
                            </div>
                          </div>
                        );
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Crypto Total
                  </span>
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                    ${totalCryptoUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {portfolioAllocation.slices.length} active
                  </span>
                </div>
              </div>

              <div className="lg:col-span-7 space-y-2.5">
                {portfolioAllocation.rows.map((item) => {
                  const rowNote = cryptoState.assetNotes?.[item.symbol];
                  const isEditingRow =
                    editingNoteTarget?.symbol === item.symbol && editingNoteTarget.area === 'row';
                  return (
                    <div key={item.symbol} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${item.bgClass}`} />
                          <TokenBadge ticker={item.symbol} size={16} />
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {item.symbol}
                          </span>
                          <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {item.name}
                          </span>
                          {onUpdateAssetNote && !isEditingRow && (
                            <button
                              type="button"
                              onClick={() => handleStartEditNote(item.symbol, 'row')}
                              aria-label={rowNote ? `Edit note for ${item.symbol}` : `Add note for ${item.symbol}`}
                              title={rowNote ? 'Edit asset note' : 'Add asset note'}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 shrink-0"
                            >
                              {rowNote ? <Pencil className="h-2.5 w-2.5" /> : <StickyNote className="h-2.5 w-2.5" />}
                              <span>{rowNote ? 'Edit note' : 'Note'}</span>
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            ${item.valueUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          <span className="w-14 text-right font-semibold text-slate-900 dark:text-slate-100">
                            {item.percentage.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                      <svg
                        className="block h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
                        viewBox="0 0 100 4"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <rect
                          x="0"
                          y="0"
                          width={Math.min(100, Math.max(item.percentage, item.valueUsd > 0 ? 1.5 : 0))}
                          height="4"
                          rx="2"
                          fill={item.color}
                        />
                      </svg>
                      {isEditingRow ? (
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950/70">
                          <input
                            type="text"
                            maxLength={ASSET_NOTE_MAX_LENGTH}
                            value={noteDraft}
                            onChange={(e) => {
                              setNoteDraft(e.target.value);
                              if (noteError) setNoteError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleSaveAssetNote(item.symbol);
                              } else if (e.key === 'Escape') {
                                handleCancelAssetNote();
                              }
                            }}
                            placeholder={`Add note or description for ${item.symbol}...`}
                            aria-label={`Note for ${item.symbol}`}
                            autoFocus
                            className="flex-1 min-w-[180px] rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                          <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                            {noteDraft.length}/{ASSET_NOTE_MAX_LENGTH}
                          </span>
                          {rowNote && (
                            <button
                              type="button"
                              onClick={() => handleSaveAssetNote(item.symbol, '')}
                              title={`Delete ${item.symbol} note`}
                              aria-label={`Delete note for ${item.symbol}`}
                              className="rounded p-1 text-rose-600 hover:bg-rose-100/70 dark:text-rose-400 dark:hover:bg-rose-950/50"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleCancelAssetNote}
                            className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveAssetNote(item.symbol)}
                            className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                          >
                            Save
                          </button>
                          {noteError && (
                            <span className="w-full text-[10px] text-rose-600 dark:text-rose-400">
                              {noteError}
                            </span>
                          )}
                        </div>
                      ) : (
                        rowNote && (
                          <div className="flex items-start gap-1.5 pl-4 text-[11px] text-slate-600 dark:text-slate-300">
                            <StickyNote className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                            <span className="break-words">{rowNote}</span>
                          </div>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
              No active crypto holdings to chart. Acquire assets or import balances via CSV to see your allocation breakdown.
            </div>
          )}
        </div>
      </div>

      {/* Real Universal HD Wallet Derivation + Receive QR */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-8 glass-panel rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Universal HD Multi-Chain Key Derivation (BIP39 / BIP44 / BIP84 / Ed25519 / sr25519)
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Derives native cryptographic addresses across Bitcoin, EVM, Polkadot, Solana, and Cosmos from one seed.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deriving}
                onClick={() => handleDerive(12, false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                <KeyRound className="h-3.5 w-3.5" />
                New 12-Word
              </button>
              <button
                type="button"
                disabled={deriving}
                onClick={() => handleDerive(24, false)}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
              >
                New 24-Word
              </button>
            </div>
          </div>

          {/* Import Existing BIP39 Mnemonic */}
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={mnemonicInput}
              onChange={(e) => setMnemonicInput(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Optional: paste 12 or 24-word BIP39 mnemonic to derive all chain addresses..."
              className="flex-1 min-w-[240px] rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={deriving || !mnemonicInput.trim()}
              onClick={() => handleDerive(12, true)}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
            >
              Derive All Chains
            </button>
          </div>

          {deriveErr && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400">{deriveErr}</p>
          )}

          {derivedWallet && (
            <div className="space-y-3">
              <div className="rounded-md bg-slate-50 px-3.5 py-2.5 text-xs dark:bg-slate-950/70">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">
                    Active Ephemeral Mnemonic ({derivedWallet.wordCount} words)
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy('mnemonic', derivedWallet.mnemonic)}
                    className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-400"
                  >
                    {copiedKey === 'mnemonic' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'mnemonic' ? 'Copied' : 'Copy Phrase'}
                  </button>
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-200 break-all">
                  {derivedWallet.mnemonic}
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {[
                  {
                    key: 'btc',
                    chain: 'Bitcoin SegWit (BIP-84)',
                    path: derivedWallet.bitcoin.path,
                    addr: derivedWallet.bitcoin.address,
                  },
                  {
                    key: 'eth',
                    chain: 'Ethereum / EVM L2s (BIP-44)',
                    path: derivedWallet.ethereum.path,
                    addr: derivedWallet.ethereum.address,
                  },
                  {
                    key: 'dot',
                    chain: 'Polkadot / Substrate (sr25519)',
                    path: 'SS58 :42 / :0',
                    addr: `${derivedWallet.substrate.ss58Generic} · Polkadot: ${derivedWallet.substrate.ss58Polkadot}`,
                  },
                  {
                    key: 'sol',
                    chain: 'Solana SVM (Ed25519)',
                    path: derivedWallet.solana.path,
                    addr: derivedWallet.solana.address,
                  },
                  {
                    key: 'atom',
                    chain: 'Cosmos / Osmosis IBC (Bech32)',
                    path: derivedWallet.cosmos.path,
                    addr: `${derivedWallet.cosmos.cosmosAddress} · ${derivedWallet.cosmos.osmosisAddress}`,
                  },
                ].map((row) => (
                  <div key={row.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {row.chain}{' '}
                        <span className="font-mono font-normal text-slate-500 dark:text-slate-400">
                          · {row.path}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 break-all">
                        {row.addr}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(row.key, row.addr.split(' · ')[0])}
                      className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      {copiedKey === row.key ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={vaultPassphrase}
                    onChange={(e) => setVaultPassphrase(e.target.value)}
                    placeholder="Passphrase (min 8 chars) to export AES-256-GCM keystore..."
                    className="flex-1 min-w-[210px] rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleExportEncryptedVault}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Export Encrypted Keystore
                  </button>
                </div>
                {vaultExportStatus && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">{vaultExportStatus}</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Receive QR + Multi-Curve Sign & Verify */}
        <div className="lg:col-span-4 space-y-6">
          <div className="glass-panel rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <QrCode className="h-4 w-4 text-sky-700 dark:text-sky-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {walletAddresses ? 'Receive QR Code · Your Wallet' : 'Receive QR Code · Demo preview'}
                </h3>
              </div>
              <select
                value={qrChain}
                onChange={(e) => setQrChain(e.target.value as typeof qrChain)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="ethereum">Ethereum (0x)</option>
                <option value="bitcoin">Bitcoin (bc1q)</option>
                <option value="substrate">Polkadot (5...)</option>
                <option value="solana">Solana (Base58)</option>
                <option value="cosmos">Cosmos (cosmos1)</option>
                {walletAddresses && <option value="alpha">Alpha Zone (alpha1)</option>}
              </select>
            </div>

            <div className="flex flex-col items-center rounded-md bg-slate-50 p-4 dark:bg-slate-950/70">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`${qrChain} deposit QR code`}
                  className="h-40 w-40 rounded border border-slate-200 bg-white p-1"
                />
              ) : (
                <div className="h-40 w-40 rounded bg-slate-200 dark:bg-slate-800" />
              )}
              <div className="mt-3 text-center font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
                {activeQrAddress}
              </div>
              {activeQrAddress && (
                <button
                  type="button"
                  onClick={() => handleCopy(`qr-${qrChain}`, activeQrAddress)}
                  className="mt-2 inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  {copiedKey === `qr-${qrChain}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedKey === `qr-${qrChain}` ? 'Copied' : 'Copy Receive Address'}
                </button>
              )}
            </div>
          </div>

          <form
            onSubmit={handleSignVerify}
            className="glass-panel rounded-xl p-5 space-y-3"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Multi-Curve Sign &amp; Verify
              </h3>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              {(['sr25519', 'ed25519', 'secp256k1'] as CryptoCurve[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setSignCurve(c)}
                  className={`py-1 text-xs font-mono font-medium rounded transition-colors ${
                    signCurve === c
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={signMessage}
              onChange={(e) => setSignMessage(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            <button
              type="submit"
              disabled={!derivedWallet}
              className="w-full rounded-md bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900"
            >
              Sign &amp; Verify with {signCurve}
            </button>

            {signErr && <p className="text-xs text-red-600 dark:text-red-400">{signErr}</p>}

            {signResult && (
              <div className="rounded-md bg-slate-50 p-3 text-[11px] space-y-1 dark:bg-slate-950/70">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">{signResult.signerLabel}</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {signResult.verified ? 'Signature Verified' : 'Failed'}
                  </span>
                </div>
                <div className="font-mono text-slate-700 dark:text-slate-300 break-all">
                  sig: {signResult.signatureHex.slice(0, 68)}...
                </div>
              </div>
            )}
          </form>
        </div>
      </div>

      {/* Send Crypto & Fiat On/Off-Ramp + Activity Ledger */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-6 glass-panel rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Send Assets &amp; Fiat On/Off-Ramp (Paper trade)
            </h3>
            <div className="inline-flex rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => {
                  setActionMode('send');
                  setActionFeedback(null);
                }}
                className={`px-3 py-1 text-xs font-medium rounded ${
                  actionMode === 'send'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Send Crypto
              </button>
              <button
                type="button"
                onClick={() => {
                  setActionMode('ramp');
                  setActionFeedback(null);
                }}
                className={`px-3 py-1 text-xs font-medium rounded ${
                  actionMode === 'ramp'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Buy / Sell USD
              </button>
            </div>
          </div>

          {actionMode === 'send' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const res = onTransfer({
                  symbol: sendSymbol,
                  chain: sendChain,
                  recipient: sendRecipient,
                  amount: Number(sendAmount),
                });
                setActionFeedback({ ok: res.ok, text: res.message });
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Asset
                  </label>
                  <select
                    value={sendSymbol}
                    onChange={(e) => setSendSymbol(e.target.value as CryptoSymbol)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {(Object.keys(cryptoState.balances) as CryptoSymbol[]).map((s) => (
                      <option key={s} value={s}>
                        {s} (Bal: {cryptoState.balances[s]})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Destination Network
                  </label>
                  <select
                    value={sendChain}
                    onChange={(e) => setSendChain(e.target.value as ChainNetwork)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {[
                      'Bitcoin UTXO',
                      'Ethereum EVM',
                      'Solana SVM',
                      'Polkadot Substrate',
                      'Cosmos IBC',
                      'Interledger ILP',
                    ].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Recipient Address
                </label>
                <input
                  type="text"
                  value={sendRecipient}
                  onChange={(e) => setSendRecipient(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Amount ({sendSymbol})
                </label>
                <input
                  type="number"
                  step="any"
                  value={sendAmount}
                  onChange={(e) => setSendAmount(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" />
                Broadcast Paper Transfer
              </button>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const res = onFiatRamp({
                  side: rampSide,
                  symbol: rampSymbol,
                  cryptoAmount: Number(rampAmount),
                  priceUsd: priceMap[rampSymbol] || 1,
                });
                setActionFeedback({ ok: res.ok, text: res.message });
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Side
                  </label>
                  <select
                    value={rampSide}
                    onChange={(e) => setRampSide(e.target.value as 'buy' | 'sell')}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="buy">Buy with USD</option>
                    <option value="sell">Sell to USD</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Asset
                  </label>
                  <select
                    value={rampSymbol}
                    onChange={(e) => setRampSymbol(e.target.value as CryptoSymbol)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {(Object.keys(cryptoState.balances) as CryptoSymbol[]).map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Quantity
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={rampAmount}
                    onChange={(e) => setRampAmount(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="rounded-md bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 dark:bg-slate-950/70 dark:text-slate-300 tabular-nums">
                Quote: {rampAmount || '0'} {rampSymbol} ≈ $
                {((Number(rampAmount) || 0) * (priceMap[rampSymbol] || 0)).toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap"
              >
                <ArrowDownUp className="h-3.5 w-3.5" />
                {rampSide === 'buy' ? 'Paper Trade Buy' : 'Simulated Cash Out (Paper)'}
              </button>
            </form>
          )}

          {actionFeedback && (
            <p
              className={`text-xs font-medium ${
                actionFeedback.ok
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {actionFeedback.text}
            </p>
          )}
        </div>

        {/* Multi-Chain Explorer / Activity Log */}
        <div className="lg:col-span-6 glass-panel rounded-xl p-6 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Multi-Chain Transaction Explorer ({cryptoState.activity.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={handleExportActivityCsv}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Download className="h-3 w-3" />
              Export CSV
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {cryptoState.activity.slice(0, 10).map((act) => (
              <div key={act.id} className="py-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {act.category} · {act.chain}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {act.timestamp}
                  </span>
                </div>
                <div className="text-slate-700 dark:text-slate-300">{act.summary}</div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Fee: {act.feeLabel} · Tx: {act.txHash.slice(0, 18)}...
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
