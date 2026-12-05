import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  Plus,
  RefreshCw,
  Vote,
  XCircle,
} from 'lucide-react';
import {
  ChainNetwork,
  CryptoAppState,
} from '../engine/cryptoPlatformSimulator';
import {
  PLATFORM_ADAPTER_CODE,
  PlatformAdapterTab,
  PlatformRuntimeReport,
  detectPlatformCapabilities,
} from '../platform/cryptoAdapters';
import { AlphaGenesisLogo } from './AlphaGenesisLogo';
import { ALPHA_TOKEN_REGISTRY, AlphaTokenTicker, TokenBadge } from './TokenBadges';

interface CryptoGovernanceAndPlatformsProps {
  mode: 'governance_launch' | 'platforms_sdk';
  cryptoState: CryptoAppState;
  onVote: (proposalId: string, choice: 'Aye' | 'Nay' | 'Abstain') => void;
  onDeployAsset: (params: {
    kind: 'Fungible Token' | 'NFT Collection';
    name: string;
    symbol: string;
    chain: ChainNetwork;
    supplyOrEditions: string;
  }) => void;
}

export const CryptoGovernanceAndPlatforms: React.FC<CryptoGovernanceAndPlatformsProps> = ({
  mode,
  cryptoState,
  onVote,
  onDeployAsset,
}) => {
  // Token / NFT Launchpad form
  const [kind, setKind] = useState<'Fungible Token' | 'NFT Collection'>('Fungible Token');
  const [assetName, setAssetName] = useState('Omni USD Credit');
  const [assetSymbol, setAssetSymbol] = useState('OUSD');
  const [assetChain, setAssetChain] = useState<ChainNetwork>('Ethereum EVM');
  const [assetSupply, setAssetSupply] = useState('10,000,000');

  // Platform Capability Detection + Code Tabs
  const [report, setReport] = useState<PlatformRuntimeReport>(() => detectPlatformCapabilities());
  const [adapterTab, setAdapterTab] = useState<PlatformAdapterTab['id']>('web_extensions');
  const [copiedCode, setCopiedCode] = useState(false);

  const [extProbeResult, setExtProbeResult] = useState<string | null>(null);
  const [rpcTips, setRpcTips] = useState<
    { chain: string; metric: string; value: number; live: boolean; endpoint: string }[]
  >([]);
  const [loadingTips, setLoadingTips] = useState(false);

  const handleFetchRpcTips = async () => {
    setLoadingTips(true);
    try {
      const resp = await fetch('/api/crypto/rpc-tips');
      if (resp.ok) {
        const data = (await resp.json()) as {
          tips?: { chain: string; metric: string; value: number; live: boolean; endpoint: string }[];
        };
        if (Array.isArray(data.tips)) setRpcTips(data.tips);
      }
    } catch {
      // ignore offline
    } finally {
      setLoadingTips(false);
    }
  };

  const handleDownloadBrandSvg = async () => {
    const resp = await fetch('/icon.svg');
    const svgText = await resp.text();
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'alpha-genesis.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExport1024Png = async () => {
    const resp = await fetch('/icon.svg');
    const svgText = await resp.text();
    const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1024;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, 1024, 1024);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = 'icon.png';
          a.click();
          URL.revokeObjectURL(pngUrl);
        }, 'image/png');
      }
      URL.revokeObjectURL(svgUrl);
    };
    img.src = svgUrl;
  };

  const handleDownloadBadgeSvg = (ticker: AlphaTokenTicker, containerEl: HTMLElement) => {
    const svg = containerEl.querySelector('svg');
    if (!svg) return;
    const serialized = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${ticker.toLowerCase()}-badge.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    setReport(detectPlatformCapabilities());
  }, []);

  const activeAdapter =
    PLATFORM_ADAPTER_CODE.find((a) => a.id === adapterTab) || PLATFORM_ADAPTER_CODE[0];

  const handleProbeWalletProviders = async () => {
    const detected: string[] = [];
    const win = window as unknown as {
      ethereum?: { request: (a: { method: string }) => Promise<string[]> };
      injectedWeb3?: Record<string, unknown>;
      solana?: { isPhantom?: boolean };
      keplr?: unknown;
    };
    if (win.ethereum) detected.push('EIP-1193 (MetaMask/Rabby)');
    if (win.injectedWeb3 && Object.keys(win.injectedWeb3).length > 0) {
      detected.push(`Polkadot (${Object.keys(win.injectedWeb3).join(', ')})`);
    }
    if (win.solana) detected.push('Solana (Phantom/Solflare)');
    if (win.keplr) detected.push('Cosmos (Keplr)');
    setReport(detectPlatformCapabilities());
    setExtProbeResult(
      detected.length > 0
        ? `Detected browser extensions: ${detected.join(' · ')}`
        : 'No browser extension wallet injected in this window; ephemeral WebCrypto + server hdEthereum/sr25519 signers are active.'
    );
  };

  if (mode === 'governance_launch') {
    return (
      <div className="space-y-6">
        {/* On-Chain DAO Governance */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Vote className="h-4 w-4 text-sky-700 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Multi-Chain DAO Governance Referenda
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Token-weighted voting across Substrate OpenGov, EVM Governor, and ILP Connector parameters
            </p>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {cryptoState.proposals.map((p) => {
              const total = Math.max(1, p.ayeVotes + p.nayVotes + p.abstainVotes);
              const ayePct = (p.ayeVotes / total) * 100;
              return (
                <div key={p.id} className="p-6 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {p.id}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{p.chain}</span>
                        <span aria-hidden="true">·</span>
                        <span>Proposer {p.proposer}</span>
                        <span aria-hidden="true">·</span>
                        <span>Ends {p.endsIn}</span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {p.title}
                      </h3>
                    </div>

                    <div className="flex items-center gap-2">
                      {(['Aye', 'Nay', 'Abstain'] as const).map((choice) => (
                        <button
                          key={choice}
                          type="button"
                          onClick={() => onVote(p.id, choice)}
                          className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                            p.userVote === choice
                              ? choice === 'Aye'
                                ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                                : choice === 'Nay'
                                  ? 'border-red-600 bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-300'
                                  : 'border-sky-600 bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300'
                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          Vote {choice}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="h-2 w-full overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full bg-emerald-600 dark:bg-emerald-500"
                        style={{ width: `${ayePct.toFixed(1)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between text-xs font-mono text-slate-500 tabular-nums">
                      <span>Aye: {p.ayeVotes.toLocaleString('en-US')} ({ayePct.toFixed(1)}%)</span>
                      <span>Nay: {p.nayVotes.toLocaleString('en-US')}</span>
                      <span>Abstain: {p.abstainVotes.toLocaleString('en-US')}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Multi-Chain Token & NFT Launchpad */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!assetName.trim() || !assetSymbol.trim()) return;
              onDeployAsset({
                kind,
                name: assetName,
                symbol: assetSymbol,
                chain: assetChain,
                supplyOrEditions: assetSupply,
              });
            }}
            className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-100 pb-3 dark:border-slate-800">
              Multi-Chain Token &amp; NFT Launchpad
            </h3>

            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950 text-xs">
              {(['Fungible Token', 'NFT Collection'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={`py-1.5 rounded font-medium ${
                    kind === k
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Runtime Chain
              </label>
              <select
                value={assetChain}
                onChange={(e) => setAssetChain(e.target.value as ChainNetwork)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {['Ethereum EVM', 'Polkadot Substrate', 'Solana SVM', 'Cosmos IBC'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Name
                </label>
                <input
                  type="text"
                  value={assetName}
                  onChange={(e) => setAssetName(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Ticker Symbol
                </label>
                <input
                  type="text"
                  value={assetSymbol}
                  onChange={(e) => setAssetSymbol(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {kind === 'Fungible Token' ? 'Initial Supply' : 'Max Editions'}
              </label>
              <input
                type="text"
                value={assetSupply}
                onChange={(e) => setAssetSupply(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-700 py-2 text-xs font-semibold text-white hover:bg-sky-800"
            >
              <Plus className="h-3.5 w-3.5" />
              Deploy {kind}
            </button>
          </form>

          <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-3 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-100 pb-3 dark:border-slate-800">
              Deployed Multi-Chain Assets &amp; Collections ({cryptoState.deployedAssets.length})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {cryptoState.deployedAssets.map((d) => (
                <div key={d.id} className="py-3 text-xs flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {d.name} ({d.symbol}){' '}
                      <span className="font-normal text-slate-500">· {d.kind}</span>
                    </div>
                    <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                      {d.chain} · {d.standard} · Supply: {d.supplyOrEditions}
                    </div>
                  </div>
                  <div className="font-mono text-[11px] text-sky-700 dark:text-sky-400">
                    {d.contractOrId}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Every-Platform Runtime Probe & Cross-Platform SDK Code
  const capabilityRows: { label: string; ok: boolean; detail: string }[] = [
    { label: 'WebCrypto Hardware SHA-256 / AES', ok: report.webCryptoSupported, detail: 'crypto.subtle' },
    { label: 'PWA Service Worker Offline', ok: report.serviceWorkerSupported, detail: 'vite-plugin-pwa' },
    { label: 'Standalone App Mode', ok: report.pwaStandalone, detail: 'display-mode: standalone' },
    { label: 'WebAuthn Biometric Passkey', ok: report.webAuthnBiometrics, detail: 'FaceID / TouchID / FIDO2' },
    { label: 'Ledger / Trezor WebUSB', ok: report.webUsbHardwareWallet, detail: 'navigator.usb' },
    { label: 'Ledger Hardware WebHID', ok: report.webHidHardwareWallet, detail: 'navigator.hid' },
    { label: 'EVM Extension (EIP-1193)', ok: report.evmInjected, detail: 'window.ethereum' },
    { label: 'Polkadot Extension', ok: report.polkadotInjected, detail: 'window.injectedWeb3' },
    { label: 'Solana Phantom / Solflare', ok: report.solanaInjected, detail: 'window.solana' },
    { label: 'Cosmos Keplr / Leap', ok: report.keplrInjected, detail: 'window.keplr' },
  ];

  return (
    <div className="space-y-6">
      {/* Live Runtime Capability Matrix */}
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-sky-700 dark:text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Cross-Platform Runtime &amp; Hardware Capability Probe
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Host OS/Platform: <span className="font-mono">{report.userAgentSummary}</span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleFetchRpcTips}
              disabled={loadingTips}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingTips ? 'animate-spin' : ''}`} />
              Ping Live Chain RPCs
            </button>
            <button
              type="button"
              onClick={handleProbeWalletProviders}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Probe Wallets &amp; Hardware
            </button>
          </div>
        </div>

        {rpcTips.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {rpcTips.map((tip) => (
              <div
                key={tip.chain}
                className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-1 dark:border-slate-800 dark:bg-slate-950/70"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{tip.chain}</span>
                  <span
                    className={`font-mono text-[10px] ${
                      tip.live ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'
                    }`}
                  >
                    {tip.live ? 'LIVE RPC' : 'REFERENCE'}
                  </span>
                </div>
                <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  #{tip.value.toLocaleString('en-US')}
                </div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {tip.metric} · {tip.endpoint}
                </div>
              </div>
            ))}
          </div>
        )}

        {extProbeResult && (
          <div className="rounded-md bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 dark:bg-slate-950/70 dark:text-slate-300">
            {extProbeResult}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {capabilityRows.map((row) => (
            <div
              key={row.label}
              className="rounded-md bg-slate-50 p-3 text-xs space-y-1 dark:bg-slate-950/70"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {row.label}
                </span>
                {row.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                )}
              </div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {row.ok ? 'Available' : 'Not Detected'} · {row.detail}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* App Store Icon Bundle & ALPHA_TOKEN_REGISTRY Zone Badges */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-4 rounded-lg border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <AlphaGenesisLogo size={48} className="shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                App Store &amp; Native Icon Bundle
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                iOS AppIcon · Android Adaptive · Capacitor
              </p>
            </div>
          </div>
          <div className="space-y-1.5 rounded-md bg-slate-50 p-3 font-mono text-[11px] text-slate-700 dark:bg-slate-950/70 dark:text-slate-300">
            <div>SVG Source: assets/logos/alpha-genesis.svg</div>
            <div>Master PNG: assets/icon.png (1024×1024 RGBA)</div>
            <div>Web PWA: public/pwa-192x192.png · 512×512</div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleDownloadBrandSvg}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export SVG
            </button>
            <button
              type="button"
              onClick={handleExport1024Png}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Export 1024×1024 PNG
            </button>
          </div>
        </div>

        <div className="lg:col-span-8 rounded-lg border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                ALPHA_TOKEN_REGISTRY — Native &amp; Zone-Wrapped Badges
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any token badge to download its vector SVG emblem (SOL, DOT, USDC, BTC, ETH, ATOM, AGW)
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
            {(
              ['AGW', 'BTC', 'wBTC', 'ETH', 'wETH', 'SOL', 'wSOL', 'DOT', 'wDOT', 'ATOM', 'wATOM', 'USDC', 'wUSDC'] as AlphaTokenTicker[]
            ).map((ticker) => {
              const meta = ALPHA_TOKEN_REGISTRY[ticker];
              return (
                <button
                  key={ticker}
                  type="button"
                  onClick={(e) => handleDownloadBadgeSvg(ticker, e.currentTarget)}
                  title={`Download ${meta.ticker} SVG badge`}
                  className="flex flex-col items-center rounded-md bg-slate-50 p-2.5 text-center transition-colors hover:bg-slate-100 dark:bg-slate-950/70 dark:hover:bg-slate-800/70"
                >
                  <TokenBadge ticker={ticker} size={28} />
                  <span className="mt-1.5 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {meta.ticker}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-full">
                    {meta.isWrapped ? 'Zone Wrapped' : 'Native'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Multi-Platform SDK Code Browser */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
            {PLATFORM_ADAPTER_CODE.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setAdapterTab(item.id);
                  setCopiedCode(false);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  adapterTab === item.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(activeAdapter.code);
              setCopiedCode(true);
              setTimeout(() => setCopiedCode(false), 1800);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedCode ? 'Copied' : 'Copy Adapter'}
          </button>
        </div>

        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 text-xs">
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            {activeAdapter.filename}{' '}
            <span className="font-normal text-slate-500">· {activeAdapter.target}</span>
          </div>
          <p className="mt-1 text-slate-600 dark:text-slate-400">{activeAdapter.description}</p>
        </div>

        <div className="bg-slate-950 text-slate-100 overflow-x-auto py-4 font-mono text-xs leading-6">
          {activeAdapter.code.split('\n').map((line, idx) => (
            <div key={idx} className="flex px-6 hover:bg-slate-900/70">
              <span className="w-8 shrink-0 select-none pr-4 text-right text-slate-500 tabular-nums">
                {idx + 1}
              </span>
              <pre className="whitespace-pre">{line || ' '}</pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
