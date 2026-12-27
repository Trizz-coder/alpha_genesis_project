import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  DollarSign,
  Globe,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { CryptoAppState, CryptoSymbol, MarketAsset } from '../engine/cryptoPlatformSimulator';
import {
  ALPHA_GENESIS_ZONE_INFO,
  isValidAlphaZoneAddress,
  type TendermintProbeResult,
} from '../services/AlphaGenesisZoneHop';
import { alphaGenesisNetworkConfig } from '../engine/walletIdentity';
import { ChainNetwork3D, type ChainConnectionState, type ChainNetworkNodeData } from '../three/ChainNetwork3D';
import type { WalletAddresses } from './AlphaGenesisMultiChainWallet';
import { TokenBadge } from './TokenBadges';
import { fetchJson } from '../services/fetchJson';

interface RpcTipEntry {
  chain: string;
  metric: string;
  value: number | string;
  live: boolean;
  endpoint: string;
}

interface ZoneStatusResponse {
  ok?: boolean;
  checkedAt?: string;
  hopConfig?: {
    rpcUrl: string;
    chainId: string;
    channelId: string;
    denom: string;
    addressPrefix: string;
    counterpartyAddress: string;
    counterpartyChainId: string;
    counterpartyRpcUrl: string;
    ibcVoucherDenom: string;
  };
  hopSecrets?: {
    mnemonicConfigured: boolean;
    mnemonicValid?: boolean;
    counterpartyAddressConfigured: boolean;
    counterpartyAddressValid?: boolean;
    hopZoneAddress: string | null;
  };
  hopWallet?: { address: string | null; balanceChecked: boolean; balanceAmount: string | null; minBalance: string; denom: string };
  publicRpc?: { configured: boolean; url: string | null; live: boolean };
  steps?: Array<{ step: number; title: string; status: string; detail: string; travisAction: string | null }>;
  zoneRpcStatus?: {
    rpcUrl: string;
    live: boolean;
    network: string | null;
    latestBlockHeight: number | null;
    error: string | null;
  };
  counterpartyRpcStatus?: {
    rpcUrl: string;
    live: boolean;
    network: string | null;
    latestBlockHeight: number | null;
    error: string | null;
  };
}

interface InterledgerZoneScreenProps {
  markets: MarketAsset[];
  cryptoState: CryptoAppState;
  walletAddresses?: WalletAddresses | null;
  onOpenWallet?: () => void;
  onPaperOrder: (params: {
    side: 'buy' | 'sell';
    symbol: CryptoSymbol;
    cryptoAmount: number;
    priceUsd: number;
  }) => { ok: boolean; message: string };
  onSimulateCashOut: (usdAmount: number) => { ok: boolean; message: string };
  substrateWorkbench: React.ReactNode;
  ilpWorkbench: React.ReactNode;
  evmWorkbench: React.ReactNode;
}

export const InterledgerZoneScreen: React.FC<InterledgerZoneScreenProps> = ({
  markets,
  cryptoState,
  walletAddresses = null,
  onOpenWallet,
  onPaperOrder,
  onSimulateCashOut,
  substrateWorkbench,
  ilpWorkbench,
  evmWorkbench,
}) => {
  const [selectedSymbol, setSelectedSymbol] = useState<CryptoSymbol>('BTC');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [qty, setQty] = useState('0.05');
  const [orderFeedback, setOrderFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [cashOutUsd, setCashOutUsd] = useState('500');
  const [cashOutFeedback, setCashOutFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [showWorkbench, setShowWorkbench] = useState(false);
  const [activeProtocol, setActiveProtocol] = useState<'substrate' | 'ilp' | 'evm'>('substrate');
  const [zoneStatus, setZoneStatus] = useState<ZoneStatusResponse | null>(null);
  // 'unknown' until the server actually answers: a loading/failed fetch
  // must never render as mnemonic/counterparty/hop "unset" — that false
  // unset contradicted /api/zone/status (set+valid, hop derived).
  const [zoneStatusState, setZoneStatusState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingZone, setLoadingZone] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [hopRecipient, setHopRecipient] = useState<string>(ALPHA_GENESIS_ZONE_INFO.zoneAccounts.testUser);
  const [hopAmount, setHopAmount] = useState<string>('100');
  const [testingHop, setTestingHop] = useState(false);
  const [hopResult, setHopResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [rpcTips, setRpcTips] = useState<RpcTipEntry[] | null>(null);
  const [customZoneRpc, setCustomZoneRpc] = useState('');
  const [probingCustomRpc, setProbingCustomRpc] = useState(false);
  const [customProbeNote, setCustomProbeNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [chainBinaryName, setChainBinaryName] = useState('alphagenesiszoned');
  const [fundedSourceKey, setFundedSourceKey] = useState('validator');
  const [customStep5Address, setCustomStep5Address] = useState('');
  const [checkingStep5Bal, setCheckingStep5Bal] = useState(false);
  const [step5BalNote, setStep5BalNote] = useState<{ ok: boolean; text: string } | null>(null);

  const fetchZoneStatus = async () => {
    setLoadingZone(true);
    try {
      const [data, tipsData] = await Promise.all([
        fetchJson<ZoneStatusResponse>('/api/zone/status').catch(() => null),
        fetchJson<{ tips?: RpcTipEntry[] }>('/api/crypto/rpc-tips').catch(() => null),
      ]);
      if (data && data.hopSecrets) {
        setZoneStatus(data);
        setZoneStatusState('ready');
        if (
          data.hopConfig?.counterpartyAddress &&
          isValidAlphaZoneAddress(data.hopConfig.counterpartyAddress)
        ) {
          setHopRecipient(data.hopConfig.counterpartyAddress);
        }
      }
      if (tipsData && Array.isArray(tipsData.tips)) {
        setRpcTips(tipsData.tips);
      }
      if (!data?.hopSecrets) {
        // Keep last good status; without one this stays unknown.
        setZoneStatusState((prev) => (prev === 'ready' ? 'ready' : 'error'));
      }
    } catch {
      setZoneStatusState((prev) => (prev === 'ready' ? 'ready' : 'error'));
    } finally {
      setLoadingZone(false);
    }
  };

  useEffect(() => {
    void fetchZoneStatus();
    const t = setInterval(() => void fetchZoneStatus(), 30000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleProbeCustomRpc = async () => {
    setProbingCustomRpc(true);
    setCustomProbeNote(null);
    try {
      const data = await fetchJson<{
        ok?: boolean;
        error?: string;
        probe?: TendermintProbeResult;
      }>('/api/zone/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rpcUrl: customZoneRpc }),
      });
      if (!data.probe) {
        setCustomProbeNote({
          ok: false,
          text: data.error || 'Custom RPC probe failed.',
        });
        return;
      }
      if (data.probe.live) {
        setZoneStatus((prev) =>
          prev
            ? {
                ...prev,
                zoneRpcStatus: data.probe!,
                hopConfig: prev.hopConfig
                  ? { ...prev.hopConfig, rpcUrl: data.probe!.rpcUrl }
                  : prev.hopConfig,
              }
            : prev
        );
        setCustomProbeNote({
          ok: true,
          text: `Live Tendermint RPC via ${data.probe.rpcUrl}: network ${data.probe.network || 'unknown'}, block #${data.probe.latestBlockHeight ?? '?'}.`,
        });
      } else {
        setCustomProbeNote({
          ok: false,
          text: data.probe.error || `RPC reachable check failed for ${data.probe.rpcUrl}.`,
        });
      }
    } catch (err) {
      setCustomProbeNote({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to probe custom tunnel URL.',
      });
    } finally {
      setProbingCustomRpc(false);
    }
  };

  const step5TargetAddress =
    customStep5Address.trim() ||
    walletAddresses?.alpha.address ||
    zoneStatus?.hopSecrets?.hopZoneAddress ||
    '<your-copied-alpha1-address>';

  const step5FundCommand = `${chainBinaryName.trim() || '<your-chain-binary>'} tx bank send ${fundedSourceKey.trim() || '<funded-key-or-address>'} ${step5TargetAddress} 1000stake --chain-id ${zoneStatus?.hopConfig?.chainId || ALPHA_GENESIS_ZONE_INFO.chainId} --keyring-backend test -y`;

  const handleCheckStep5Balance = async () => {
    if (!isValidAlphaZoneAddress(step5TargetAddress)) {
      setStep5BalNote({
        ok: false,
        text: 'Unlock your wallet, configure a valid ALPHA_ZONE_MNEMONIC, or paste a valid alpha1... address first.',
      });
      return;
    }
    setCheckingStep5Bal(true);
    setStep5BalNote(null);
    try {
      const qs = customZoneRpc.trim()
        ? `?rpcUrl=${encodeURIComponent(customZoneRpc.trim())}`
        : '';
      const data = await fetchJson<{
        ok?: boolean;
        amount?: string;
        denom?: string;
        allBalances?: Array<{ denom: string; amount: string }>;
        error?: string;
      }>(`/api/zone/balance/${encodeURIComponent(step5TargetAddress)}${qs}`);
      if (!data.ok) {
        setStep5BalNote({
          ok: false,
          text: data.error || 'Unable to query Zone account balance.',
        });
        return;
      }
      const summary =
        data.allBalances && data.allBalances.length > 0
          ? data.allBalances.map((b) => `${b.amount}${b.denom}`).join(', ')
          : `0${data.denom || ALPHA_GENESIS_ZONE_INFO.denom}`;
      setStep5BalNote({
        ok: Number(data.amount || 0) > 0,
        text: `Balance for ${step5TargetAddress}: ${summary}`,
      });
    } catch (err) {
      setStep5BalNote({
        ok: false,
        text: err instanceof Error ? err.message : 'Balance query failed.',
      });
    } finally {
      setCheckingStep5Bal(false);
    }
  };

  const networkNodes: ChainNetworkNodeData[] = useMemo(() => {
    const findPriceText = (sym: CryptoSymbol): { text: string; note: string } => {
      const m = markets.find((item) => item.symbol === sym);
      if (!m || !Number.isFinite(m.priceUsd)) {
        return { text: 'Unavailable', note: 'No feed quote available yet' };
      }
      const formatted = `$${m.priceUsd.toLocaleString('en-US', {
        minimumFractionDigits: m.priceUsd >= 100 ? 2 : 2,
        maximumFractionDigits: m.priceUsd >= 100 ? 2 : 4,
      })}`;
      const chg = Number.isFinite(m.change24h)
        ? ` (${m.change24h >= 0 ? '+' : ''}${m.change24h.toFixed(2)}% 24h)`
        : '';
      return {
        text: formatted,
        note: `Matches 2D market feed${chg}`,
      };
    };

    const resolveRpcNodeStatus = (
      matchKey: string
    ): { status: ChainConnectionState; detail: string; endpoint?: string } => {
      if (!rpcTips) {
        return {
          status: 'unknown',
          detail: 'Status unknown — awaiting RPC client check',
        };
      }
      const tip = rpcTips.find((t) => t.chain.toLowerCase().includes(matchKey.toLowerCase()));
      if (!tip) {
        return {
          status: 'not_configured',
          detail: 'Not configured in RPC client',
        };
      }
      if (tip.live) {
        return {
          status: 'connected',
          detail: `${tip.metric}: #${Number(tip.value).toLocaleString('en-US')}`,
          endpoint: tip.endpoint,
        };
      }
      return {
        status: 'paused',
        detail: `RPC unreachable (${tip.endpoint})`,
        endpoint: tip.endpoint,
      };
    };

    const zoneRpc = zoneStatus?.zoneRpcStatus;
    let zoneConn: { status: ChainConnectionState; detail: string; endpoint?: string };
    if (!zoneRpc) {
      zoneConn = {
        status: 'unknown',
        detail: 'Status unknown — awaiting Zone RPC check',
      };
    } else if (zoneRpc.live) {
      zoneConn = {
        status: 'connected',
        detail: `Block #${zoneRpc.latestBlockHeight ?? '?'} (${zoneStatus?.hopConfig?.chainId || 'alphagenesiszone'})`,
        endpoint: zoneRpc.rpcUrl,
      };
    } else if (/localhost|127\.0\.0\.1/.test(zoneRpc.rpcUrl)) {
      zoneConn = {
        status: 'not_configured',
        detail: 'Not configured for cloud (local devnet pending Step 8 public RPC)',
        endpoint: zoneRpc.rpcUrl,
      };
    } else {
      zoneConn = {
        status: 'paused',
        detail: zoneRpc.error || 'Zone RPC paused / unreachable',
        endpoint: zoneRpc.rpcUrl,
      };
    }

    const btcPrice = findPriceText('BTC');
    const btcRpc = resolveRpcNodeStatus('Bitcoin');
    const ethPrice = findPriceText('ETH');
    const ethRpc = resolveRpcNodeStatus('Ethereum');
    const solPrice = findPriceText('SOL');
    const solRpc = resolveRpcNodeStatus('Solana');
    const dotPrice = findPriceText('DOT');
    const dotRpc = resolveRpcNodeStatus('Polkadot');
    const atomPrice = findPriceText('ATOM');
    const atomRpc = resolveRpcNodeStatus('Cosmos');

    return [
      {
        id: 'ALPHA_ZONE',
        name: 'Alpha Genesis Zone',
        symbol: 'stake',
        priceText: 'Test coin (no real value)',
        priceNote: 'App / devnet test token · Cosmos SDK Zone',
        status: zoneConn.status,
        statusDetail: zoneConn.detail,
        endpointLabel: zoneConn.endpoint,
        colorHex: 0x38bdf8,
        cssColor: '#38BDF8',
      },
      {
        id: 'BTC',
        name: 'Bitcoin',
        symbol: 'BTC',
        priceText: btcPrice.text,
        priceNote: btcPrice.note,
        status: btcRpc.status,
        statusDetail: btcRpc.detail,
        endpointLabel: btcRpc.endpoint,
        colorHex: 0xf7931a,
        cssColor: '#F7931A',
      },
      {
        id: 'ETH',
        name: 'Ethereum',
        symbol: 'ETH',
        priceText: ethPrice.text,
        priceNote: ethPrice.note,
        status: ethRpc.status,
        statusDetail: ethRpc.detail,
        endpointLabel: ethRpc.endpoint,
        colorHex: 0x627eea,
        cssColor: '#627EEA',
      },
      {
        id: 'SOL',
        name: 'Solana',
        symbol: 'SOL',
        priceText: solPrice.text,
        priceNote: solPrice.note,
        status: solRpc.status,
        statusDetail: solRpc.detail,
        endpointLabel: solRpc.endpoint,
        colorHex: 0x14f195,
        cssColor: '#14F195',
      },
      {
        id: 'DOT',
        name: 'Polkadot',
        symbol: 'DOT',
        priceText: dotPrice.text,
        priceNote: dotPrice.note,
        status: dotRpc.status,
        statusDetail: dotRpc.detail,
        endpointLabel: dotRpc.endpoint,
        colorHex: 0xe6007a,
        cssColor: '#E6007A',
      },
      {
        id: 'ATOM',
        name: 'Cosmos',
        symbol: 'ATOM',
        priceText: atomPrice.text,
        priceNote: atomPrice.note,
        status: atomRpc.status,
        statusDetail: atomRpc.detail,
        endpointLabel: atomRpc.endpoint,
        colorHex: 0x818cf8,
        cssColor: '#818CF8',
      },
    ];
  }, [markets, rpcTips, zoneStatus]);

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handleDryRunHop = async () => {
    setTestingHop(true); setHopResult(null);
    try {
      const data = await fetchJson<{ ok?: boolean; blockers?: string[] }>('/api/zone/hop-packet/dry-run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: hopAmount, counterpartyAddress: hopRecipient }),
      });
      setHopResult({ ok: Boolean(data.ok), text: data.ok
        ? 'Dry-run passed — nothing sent. Owner sign-in + Send broadcasts one capped test packet.'
        : `Dry-run blockers (nothing sent): ${(data.blockers || []).join(' ')}` });
    } catch (err) {
      setHopResult({ ok: false, text: err instanceof Error ? err.message : 'Dry-run failed.' });
    } finally { setTestingHop(false); }
  };

  const handleTestHopPacket = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingHop(true);
    setHopResult(null);
    try {
      const data = await fetchJson<{
        ok?: boolean;
        txHash?: string;
        fromAddress?: string;
        toAddress?: string;
        amount?: string;
        denom?: string;
        channelId?: string;
        error?: string;
      }>('/api/zone/hop-packet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: hopAmount,
          counterpartyAddress: hopRecipient,
        }),
      });
      if (data.ok) {
        setHopResult({
          ok: true,
          text: `Sent ${data.amount} ${data.denom} via ${data.channelId} to ${data.toAddress}. Tx: ${data.txHash}`,
        });
      } else {
        setHopResult({
          ok: false,
          text: data.error || 'Unable to execute IBC hop packet test yet.',
        });
      }
    } catch (err) {
      setHopResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Network error running IBC hop test.',
      });
    } finally {
      setTestingHop(false);
    }
  };

  const selectedAsset = markets.find((m) => m.symbol === selectedSymbol) || markets[0];
  const priceUsd = selectedAsset?.priceUsd || 0;
  const estTotal = (Number(qty) || 0) * priceUsd;

  const handleOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onPaperOrder({
      side,
      symbol: selectedSymbol,
      cryptoAmount: Number(qty),
      priceUsd,
    });
    setOrderFeedback({
      ok: res.ok,
      text: res.ok ? `Paper trade: ${res.message}` : res.message,
    });
  };

  const handleCashOut = (e: React.FormEvent) => {
    e.preventDefault();
    const res = onSimulateCashOut(Number(cashOutUsd));
    setCashOutFeedback({
      ok: res.ok,
      text: res.ok ? `Paper trade (Simulated Cash-Out): ${res.message}` : res.message,
    });
  };

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-xl border-amber-500/35 p-4 text-xs text-amber-950 dark:text-amber-100 flex items-start gap-2.5">
        <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div>
          <div className="font-semibold text-sm">
            Unified Interledger Trading Zone — Paper trade execution across all 7 coins
          </div>
          <p className="mt-0.5 opacity-85">
            Combines Substrate Parachain, Interledger ILPv4, and EVM wrapper into one unified spot &amp; cash-out desk.
          </p>
        </div>
      </div>

      {/* 3D Chain Network centered on Alpha Genesis Zone (Real RPC & Price Feed) */}
      <ChainNetwork3D
        nodes={networkNodes}
        activeHopLabel={
          testingHop
            ? `Sending ${hopAmount || '0'} ${ALPHA_GENESIS_ZONE_INFO.denom} over ${ALPHA_GENESIS_ZONE_INFO.ibc.channelId}`
            : null
        }
        activeHopChainId={testingHop ? 'ATOM' : null}
      />

      {/* Unified 7-Coin Order Ticket + Simulated Cash-Out View */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleOrder}
          className="lg:col-span-7 glass-panel rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ArrowDownUp className="h-4 w-4 text-sky-700 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Unified 7-Coin Order Ticket (Paper trade)
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
              Demo USD Cash: ${cryptoState.fiatUsdBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {markets.map((m) => (
              <button
                key={m.symbol}
                type="button"
                onClick={() => {
                  setSelectedSymbol(m.symbol);
                  setOrderFeedback(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                  selectedSymbol === m.symbol
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                }`}
              >
                <TokenBadge ticker={m.symbol} size={18} />
                <span className="font-mono">{m.symbol}</span>
                <span className="font-mono opacity-80 tabular-nums">
                  ${m.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                </span>
              </button>
            ))}
          </div>

          {selectedSymbol === 'AGW' && (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
              <strong>App-assigned:</strong> AGW price is assigned by the app and pegged to ETH — AGW has no real market.
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            {(['buy', 'sell'] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setSide(opt)}
                className={`rounded-md py-2 text-xs font-semibold uppercase ${
                  side === opt
                    ? opt === 'buy'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-rose-700 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                Paper {opt} {selectedSymbol}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Quantity ({selectedSymbol}) · Demo balance: {(cryptoState.balances[selectedSymbol] || 0).toFixed(4)}
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Execution Price ({selectedSymbol === 'AGW' ? 'App-assigned' : 'Live'})
              </label>
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs font-semibold text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 tabular-nums">
                ${priceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · Est: $
                {estTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
          >
            Submit Paper Trade ({side.toUpperCase()} {qty} {selectedSymbol})
          </button>

          {orderFeedback && (
            <div
              className={`rounded-md border px-3 py-2 text-xs ${
                orderFeedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
              }`}
            >
              {orderFeedback.text}
            </div>
          )}
        </form>

        {/* Cash-Out Preview & Verbatim Disclosure */}
        <form
          onSubmit={handleCashOut}
          className="lg:col-span-5 glass-panel rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <DollarSign className="h-4 w-4 text-sky-700 dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Cash-Out View (Simulated)
            </h2>
          </div>

          <div className="rounded-md border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            Cash-out to real fiat needs a real exchange or bank rail and is not live until one is connected. Until then, cash-out is simulated.
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Available Demo Cash Balance</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                ${cryptoState.fiatUsdBalance.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Requested Cash-Out Amount</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                ${(Number(cashOutUsd) || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-1.5 dark:border-slate-800">
              <span className="text-slate-500 dark:text-slate-400">Projected Remaining Demo Cash</span>
              <span className="font-mono font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
                ${Math.max(0, cryptoState.fiatUsdBalance - (Number(cashOutUsd) || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          <div className="text-xs">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Cash-Out Amount (USD)
            </label>
            <input
              type="number"
              min="1"
              step="any"
              value={cashOutUsd}
              onChange={(e) => setCashOutUsd(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-md border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            Confirm Simulated Cash-Out (Paper)
          </button>

          {cashOutFeedback && (
            <div
              className={`rounded-md border px-3 py-2 text-xs ${
                cashOutFeedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
              }`}
            >
              {cashOutFeedback.text}
            </div>
          )}
        </form>
      </section>

      {/* Alpha Genesis Zone (Cosmos SDK) & IBC Channel-0 Live Hop Card */}
      <section className="glass-panel rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Globe className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Alpha Genesis Zone · {ALPHA_GENESIS_ZONE_INFO.chainId} &amp; IBC ({ALPHA_GENESIS_ZONE_INFO.ibc.channelId})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Custom Cosmos chain ({ALPHA_GENESIS_ZONE_INFO.addressPrefix} prefix · {ALPHA_GENESIS_ZONE_INFO.denom} test coin) · Relayer {ALPHA_GENESIS_ZONE_INFO.ibc.relayer}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void fetchZoneStatus()}
            disabled={loadingZone}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingZone ? 'animate-spin' : ''}`} />
            {loadingZone ? 'Probing RPC...' : 'Check Zone & IBC Status'}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          {/* Chain Specs + IBC Link */}
          <div className="lg:col-span-6 space-y-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 space-y-2 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Zone RPC ({zoneStatus?.hopConfig?.chainId || ALPHA_GENESIS_ZONE_INFO.chainId})</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {zoneStatus?.hopConfig?.rpcUrl || ALPHA_GENESIS_ZONE_INFO.defaultRpcUrl}{' '}
                  <span className={zoneStatus?.zoneRpcStatus?.live ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                    · {zoneStatus?.zoneRpcStatus?.live ? `Live #${zoneStatus.zoneRpcStatus.latestBlockHeight}` : 'Local / Testnet pending'}
                  </span>
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Counterparty ({ALPHA_GENESIS_ZONE_INFO.ibc.counterpartyChainId})</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {zoneStatus?.hopConfig?.counterpartyRpcUrl || ALPHA_GENESIS_ZONE_INFO.ibc.counterpartyRpcUrl}{' '}
                  <span className={zoneStatus?.counterpartyRpcStatus?.live ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                    · {zoneStatus?.counterpartyRpcStatus?.live ? `Live #${zoneStatus.counterpartyRpcStatus.latestBlockHeight}` : 'Local devnet'}
                  </span>
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">IBC Channel / Connection</span>
                <span className="font-mono text-slate-900 dark:text-slate-100">
                  {ALPHA_GENESIS_ZONE_INFO.ibc.portId}/{ALPHA_GENESIS_ZONE_INFO.ibc.channelId} · {ALPHA_GENESIS_ZONE_INFO.ibc.connectionId} · {ALPHA_GENESIS_ZONE_INFO.ibc.clientId}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">HTLC Escrow Module</span>
                <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  Built &amp; tested (create · claim · refund)
                </span>
              </div>
              {zoneStatus?.zoneRpcStatus && !zoneStatus.zoneRpcStatus.live && zoneStatus.zoneRpcStatus.error && (
                <div className="pt-1 text-[11px] text-amber-800 dark:text-amber-300">
                  {zoneStatus.zoneRpcStatus.error}
                </div>
              )}
              <div className="pt-2 mt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1 text-[11px]">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Target Network Profile</span>
                  <span className="font-mono text-slate-800 dark:text-slate-200">
                    {alphaGenesisNetworkConfig.chainId} · {alphaGenesisNetworkConfig.nativeAsset.symbol} ({alphaGenesisNetworkConfig.nativeAsset.decimals}d) · {alphaGenesisNetworkConfig.wrappedAssets[0].symbol} [{alphaGenesisNetworkConfig.wrappedAssets[0].underlying.join(', ')}]
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Target RPCs (Unverified)</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
                    {alphaGenesisNetworkConfig.rpcEndpoints.mainnet} · {alphaGenesisNetworkConfig.rpcEndpoints.testnet}
                  </span>
                </div>
              </div>

              <div className="pt-2 mt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Test Public / Ngrok Zone RPC Tunnel (https://&lt;tunnel-id&gt;.ngrok-free.app)
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="url"
                    value={customZoneRpc}
                    onChange={(e) => setCustomZoneRpc(e.target.value)}
                    placeholder="https://your-tunnel.ngrok-free.app"
                    className="flex-1 min-w-[200px] rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={probingCustomRpc || !customZoneRpc.trim()}
                    onClick={() => void handleProbeCustomRpc()}
                    className="rounded border border-sky-600 bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                  >
                    {probingCustomRpc ? 'Probing...' : 'Probe Tunnel'}
                  </button>
                </div>
                {customProbeNote && (
                  <p
                    className={`text-[11px] ${
                      customProbeNote.ok
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {customProbeNote.text}
                  </p>
                )}
              </div>
            </div>

            {/* Step 5: User's App Alpha Zone Address */}
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Your Alpha Genesis Zone Address (Step 5 Funding)
                </span>
                {!walletAddresses && onOpenWallet && (
                  <button
                    type="button"
                    onClick={onOpenWallet}
                    className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                  >
                    Open Wallet
                  </button>
                )}
              </div>
              {walletAddresses ? (
                <div className="flex items-center justify-between gap-2 rounded bg-white/80 dark:bg-slate-950/70 px-2.5 py-2 font-mono text-[11px]">
                  <span className="truncate text-slate-900 dark:text-slate-100">{walletAddresses.alpha.address}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyText('my-alpha', walletAddresses.alpha.address)}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 shrink-0"
                  >
                    {copiedKey === 'my-alpha' ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'my-alpha' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  Unlock your built-in wallet (Wallet -&gt; Alpha Genesis Zone -&gt; Receive -&gt; Copy) to copy your derived <span className="font-mono">alpha1...</span> address for test <span className="font-mono">stake</span> funding.
                </p>
              )}
              <div className="pt-2 mt-2 border-t border-sky-500/20 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Step 5 CLI Funding Command (1000stake)
                  </span>
                  <button
                    type="button"
                    disabled={checkingStep5Bal}
                    onClick={() => void handleCheckStep5Balance()}
                    className="rounded border border-sky-500/40 bg-white/80 px-2.5 py-0.5 text-[10px] font-semibold text-sky-700 hover:bg-sky-50 disabled:opacity-50 dark:bg-slate-900 dark:text-sky-300"
                  >
                    {checkingStep5Bal ? 'Checking...' : 'Check Balance (stake)'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                      Chain Binary
                    </label>
                    <input
                      type="text"
                      value={chainBinaryName}
                      onChange={(e) => setChainBinaryName(e.target.value)}
                      placeholder="<your-chain-binary>"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                      Funded Key / Address
                    </label>
                    <input
                      type="text"
                      value={fundedSourceKey}
                      onChange={(e) => setFundedSourceKey(e.target.value)}
                      placeholder="validator"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                    Target Recipient (alpha1... override or wallet address)
                  </label>
                  <input
                    type="text"
                    value={customStep5Address}
                    onChange={(e) => setCustomStep5Address(e.target.value)}
                    placeholder={
                      walletAddresses?.alpha.address ||
                      zoneStatus?.hopSecrets?.hopZoneAddress ||
                      'alpha1...'
                    }
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-start justify-between gap-2 rounded bg-slate-900 px-2.5 py-2 font-mono text-[10px] text-sky-200 dark:bg-black/60">
                  <code className="break-all leading-relaxed">{step5FundCommand}</code>
                  <button
                    type="button"
                    onClick={() => void handleCopyText('step5-cli', step5FundCommand)}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-100 hover:bg-slate-700 shrink-0"
                  >
                    {copiedKey === 'step5-cli' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'step5-cli' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                {step5BalNote && (
                  <p
                    className={`text-[11px] font-mono break-all ${
                      step5BalNote.ok
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {step5BalNote.text}
                  </p>
                )}
              </div>

              <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                <div>
                  Server Secrets (Step 6):{' '}
                  <span className="font-mono">
                    ALPHA_ZONE_MNEMONIC={zoneStatusState !== 'ready' ? (zoneStatusState === 'loading' ? 'checking…' : 'unknown — status unreachable, not unset') : zoneStatus?.hopSecrets?.mnemonicConfigured ? (zoneStatus.hopSecrets.mnemonicValid ? 'configured (valid)' : 'configured (invalid)') : 'unset'} ·{' '}
                    ALPHA_ZONE_COUNTERPARTY_ADDRESS={zoneStatusState !== 'ready' ? (zoneStatusState === 'loading' ? 'checking…' : 'unknown — status unreachable, not unset') : zoneStatus?.hopSecrets?.counterpartyAddressConfigured ? (zoneStatus.hopSecrets.counterpartyAddressValid ? 'configured (valid)' : 'configured (invalid)') : 'unset'}
                  </span>
                </div>
                {zoneStatus?.hopSecrets?.mnemonicConfigured && !zoneStatus?.hopSecrets?.hopZoneAddress && (
                  <p className="text-amber-700 dark:text-amber-300">
                    ALPHA_ZONE_MNEMONIC is set, but could not derive a valid alpha1... address (check that it is a valid BIP39 mnemonic phrase).
                  </p>
                )}
                {zoneStatus?.hopSecrets?.counterpartyAddressConfigured &&
                  zoneStatus.hopConfig?.counterpartyAddress &&
                  !isValidAlphaZoneAddress(zoneStatus.hopConfig.counterpartyAddress) && (
                    <p className="text-amber-700 dark:text-amber-300">
                      ALPHA_ZONE_COUNTERPARTY_ADDRESS must be a valid Bech32 alpha1... address, not a URL.
                    </p>
                  )}
                {zoneStatus?.hopConfig?.rpcUrl?.includes('ngrok.zone.rpc.tunnel') && (
                  <p className="text-amber-700 dark:text-amber-300">
                    ALPHA_ZONE_RPC_URL is still set to the placeholder tunnel URL. Replace it with your live ngrok HTTPS URL for Tendermint RPC (port 26657).
                  </p>
                )}
              </div>
            </div>

            {/* Key Chain Addresses */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-1.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="font-semibold text-slate-800 dark:text-slate-200 mb-1">
                Verified Devnet &amp; Related Addresses
              </div>
              {[
                { key: 'test-user', label: 'Zone Test User', addr: ALPHA_GENESIS_ZONE_INFO.zoneAccounts.testUser },
                { key: 'z-relayer', label: 'Zone Relayer', addr: ALPHA_GENESIS_ZONE_INFO.zoneAccounts.relayer },
                { key: 'z-val', label: 'Zone Validator', addr: ALPHA_GENESIS_ZONE_INFO.zoneAccounts.validator },
                { key: 'cp-relayer', label: 'Counterparty Relayer', addr: ALPHA_GENESIS_ZONE_INFO.counterpartyAccounts.relayer },
                { key: 'sepolia-dep', label: 'Sepolia AGW Deployer', addr: ALPHA_GENESIS_ZONE_INFO.relatedAddresses.sepoliaBasketDeployer },
                { key: 'ibc-denom', label: 'Counterparty Voucher Denom', addr: ALPHA_GENESIS_ZONE_INFO.ibc.voucherDenom },
              ].map((entry) => (
                <div key={entry.key} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">{entry.label}</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-slate-800 dark:text-slate-200 truncate">{entry.addr}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText(entry.key, entry.addr)}
                      className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
                      aria-label={`Copy ${entry.label}`}
                    >
                      {copiedKey === entry.key ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Build Roadmap + Step 7 Packet Test */}
          <div className="lg:col-span-6 space-y-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 space-y-2 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                Rollout Progress (Mainnet Last)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {(zoneStatus?.steps?.length ? [...ALPHA_GENESIS_ZONE_INFO.roadmapSteps.slice(0,4), ...zoneStatus.steps] : ALPHA_GENESIS_ZONE_INFO.roadmapSteps).map((st) => (
                  <div
                    key={st.step}
                    className={`flex items-start gap-1.5 rounded px-2 py-1 text-[11px] ${
                      st.status === 'done'
                        ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                        : st.status === 'ready'
                          ? 'bg-sky-500/15 text-sky-900 dark:text-sky-200 font-semibold'
                          : st.status === 'next' || st.status === 'blocked'
                          ? 'bg-amber-500/15 text-amber-900 dark:text-amber-200 font-semibold'
                          : 'bg-slate-200/60 text-slate-600 dark:bg-slate-800/70 dark:text-slate-400'
                    }`}
                  >
                    {st.status === 'done' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <span className="font-mono text-[10px] font-bold shrink-0 mt-0.5">#{st.step}</span>
                    )}
                    <span>{st.title}{'detail' in st && st.detail ? <span className="block font-normal opacity-80">{st.detail}{st.travisAction ? ` Travis: ${st.travisAction}` : ''}</span> : null}</span>
                  </div>
                ))}
              </div>
            </div>

            <form
              onSubmit={(e) => void handleTestHopPacket(e)}
              className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-950/70"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Step 7: Server IBC Hop Packet Test ({ALPHA_GENESIS_ZONE_INFO.ibc.channelId})
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {zoneStatus?.hopSecrets?.hopZoneAddress
                    ? `Hop: ${zoneStatus.hopSecrets.hopZoneAddress.slice(0, 11)}...`
                    : zoneStatusState === 'ready'
                      ? 'Hop wallet unset'
                      : zoneStatusState === 'loading'
                        ? 'Hop wallet checking…'
                        : 'Hop wallet unknown — status unreachable'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Counterparty Recipient (alpha1...)
                  </label>
                  <input
                    type="text"
                    value={hopRecipient}
                    onChange={(e) => setHopRecipient(e.target.value)}
                    placeholder="alpha1..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Amount ({ALPHA_GENESIS_ZONE_INFO.denom})
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={hopAmount}
                    onChange={(e) => setHopAmount(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <button type="button" disabled={testingHop} onClick={() => void handleDryRunHop()}
                className="w-full rounded-md border border-sky-500/40 px-3.5 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-50 disabled:opacity-50 dark:text-sky-300 dark:hover:bg-sky-950/40">
                Dry-run packet test (sends nothing)
              </button>
              <button
                type="submit"
                disabled={testingHop}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-600 dark:hover:bg-sky-500"
              >
                <Send className="h-3.5 w-3.5" />
                {testingHop ? 'Working...' : `Owner only: Send ${hopAmount || '0'} ${ALPHA_GENESIS_ZONE_INFO.denom} via ${ALPHA_GENESIS_ZONE_INFO.ibc.channelId}`}
              </button>
              {hopResult && (
                <div
                  className={`rounded border px-2.5 py-2 text-[11px] break-all ${
                    hopResult.ok
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                  }`}
                >
                  {hopResult.text}
                </div>
              )}
            </form>
          </div>
        </div>
      </section>

      {/* Collapsible Workbench Details Section */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Workbench details (Substrate Parachain · ILP Router · EVM Wrapper)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Expand to inspect underlying Substrate FRAME extrinsics, Interledger SHA-256 HTLC packets, and Solidity vault controls.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowWorkbench((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
          >
            {showWorkbench ? 'Hide Workbench details' : 'Show Workbench details'}
            {showWorkbench ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </div>

        {showWorkbench && (
          <div className="p-5 space-y-5">
            <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-4 dark:border-slate-800">
              {(
                [
                  { id: 'substrate', label: 'Substrate FRAME Workbench' },
                  { id: 'ilp', label: 'Interledger ILP Router' },
                  { id: 'evm', label: 'EVM Solidity Wrapper' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveProtocol(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeProtocol === tab.id
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'border border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeProtocol === 'substrate' && substrateWorkbench}
            {activeProtocol === 'ilp' && ilpWorkbench}
            {activeProtocol === 'evm' && evmWorkbench}
          </div>
        )}
      </section>
    </div>
  );
};
