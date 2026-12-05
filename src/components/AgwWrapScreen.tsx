import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Layers,
  Lock,
  RefreshCw,
  ShieldAlert,
  Unlock,
  Wallet,
} from 'lucide-react';
import { isAddress } from 'ethers';
import { CryptoAppState, MarketAsset } from '../engine/cryptoPlatformSimulator';
import {
  AgwVaultState,
  OnChainVaultTxRecord,
  isValidBtcAddress,
  isValidEthAddress,
} from '../engine/agwVaultEngine';
import { deriveMultiChainAccounts } from '../engine/multichainCrypto';
import {
  NATIVE_ASSET_ADDRESS,
  OnChainVaultSnapshot,
  UnwrapPreviewResult,
  WRAPPABLE_ASSET_PRESETS,
  WrapPreviewResult,
  estimatePublicEvmFee,
  extractEvmErrorMessage,
  fetchPreviewUnwrap,
  fetchPreviewWrap,
  fetchPublicTxReceiptSummary,
  isDeployedWrapperAddress,
  readAlphaGenesisWrapperVault,
  readSelectedWalletAssetBalance,
} from '../services/alphaGenesisWrapperContract';
import { AgwCoin3D } from '../three/AgwCoin3D';
import { alphaGenesisNetworkConfig } from '../engine/walletIdentity';
import { DEFAULT_RPCS } from './AlphaGenesisWalletSigning';
import type { BuiltInWalletSigningSession, WalletAddresses } from './AlphaGenesisMultiChainWallet';
import { TokenBadge } from './TokenBadges';

const LazyModelViewer3D = lazy(() =>
  import('../three/ModelViewer3D').then((m) => ({ default: m.ModelViewer3D }))
);

export interface BasketPriceSnapshotUpdate {
  deployed: boolean;
  isSepoliaTestnet: boolean;
  pricesStale: boolean;
  totalSupply: number;
  navPerShareUsd: number;
  basketValueUsd: number;
}

interface AgwWrapScreenProps {
  markets: MarketAsset[];
  cryptoState: CryptoAppState;
  vaultState: AgwVaultState;
  walletAddress?: string | null;
  walletAddresses?: WalletAddresses | null;
  signingSession?: BuiltInWalletSigningSession | null;
  liveTradingAllowed?: boolean;
  chainId?: string | null;
  onConnectWallet?: () => void;
  onOpenWallet?: () => void;
  onOpenLiveTradingSettings?: () => void;
  onCommitWrapUnwrap: (nextVault: AgwVaultState, nextCrypto: CryptoAppState) => void;
  onBasketPriceSnapshot?: (snap: BasketPriceSnapshotUpdate | null) => void;
}

interface PendingVaultTxConfirm {
  mode: 'wrap' | 'unwrap';
  method: 'wrapNative' | 'wrapERC20' | 'unwrap';
  assetSymbol: string;
  assetAddress: string;
  amountFormatted: string;
  contractAddress: string;
  rpcUrl: string;
  signerAddress: string;
  estimatedFee: string;
  wrapPreview?: WrapPreviewResult;
  unwrapPreview?: UnwrapPreviewResult;
}

interface WrapAssetChoice {
  key: string;
  label: string;
  symbol: string;
  address: string;
  decimals: number;
  isNative: boolean;
  isTestToken: boolean;
  depositsEnabled?: boolean;
}

export const AgwWrapScreen: React.FC<AgwWrapScreenProps> = ({
  cryptoState,
  vaultState,
  walletAddresses = null,
  signingSession = null,
  liveTradingAllowed = false,
  chainId,
  onOpenWallet,
  onOpenLiveTradingSettings,
  onCommitWrapUnwrap,
  onBasketPriceSnapshot,
}) => {
  const [mode, setMode] = useState<'wrap' | 'unwrap'>('wrap');
  const [selectedAssetKey, setSelectedAssetKey] = useState<string>(NATIVE_ASSET_ADDRESS);
  const [customTokenAddress, setCustomTokenAddress] = useState('');
  const [amountInput, setAmountInput] = useState('0.01');
  const [rpcPreset, setRpcPreset] = useState<'sepolia' | 'mainnet' | 'custom'>('sepolia');
  const [customRpcUrl, setCustomRpcUrl] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<PendingVaultTxConfirm | null>(null);
  const [txProgress, setTxProgress] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
    txHash?: string;
    receiptDetails?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showModelViewer, setShowModelViewer] = useState(false);

  // Saved Basket Wrapper contract address (owner setting)
  const [contractAddressInput, setContractAddressInput] = useState(
    vaultState.wrapperContractAddress || ''
  );
  const [contractSettingFeedback, setContractSettingFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Live Basket State via readBasketState()
  const [vaultSnapshot, setVaultSnapshot] = useState<OnChainVaultSnapshot | null>(null);
  const [loadingVault, setLoadingVault] = useState(false);
  const [vaultReadError, setVaultReadError] = useState<string | null>(null);
  const [walletTokenBalance, setWalletTokenBalance] = useState<{
    symbol: string;
    decimals: number;
    balanceFormatted: string;
  } | null>(null);
  const [wrapPreview, setWrapPreview] = useState<WrapPreviewResult | null>(null);
  const [unwrapPreview, setUnwrapPreview] = useState<UnwrapPreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Custody addresses & public block explorer checks
  const [editingCustody, setEditingCustody] = useState(false);
  const [btcInput, setBtcInput] = useState(vaultState.btcCustodyAddress);
  const [ethInput, setEthInput] = useState(vaultState.ethCustodyAddress);
  const [custodyFeedback, setCustodyFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [generatedBackupPhrase, setGeneratedBackupPhrase] = useState<string | null>(null);
  const [copiedPhrase, setCopiedPhrase] = useState(false);
  const [btcChainCheck, setBtcChainCheck] = useState<{
    loading: boolean;
    error: string | null;
    confirmedBtc: number | null;
    unconfirmedBtc: number | null;
    txCount: number | null;
    source: string | null;
    checkedAt: string | null;
  }>({
    loading: false,
    error: null,
    confirmedBtc: null,
    unconfirmedBtc: null,
    txCount: null,
    source: null,
    checkedAt: null,
  });
  const [ethChainCheck, setEthChainCheck] = useState<{
    loading: boolean;
    error: string | null;
    ethBalance: number | null;
    isContract: boolean;
    blockNumber: number | null;
    network: string | null;
    source: string | null;
    checkedAt: string | null;
  }>({
    loading: false,
    error: null,
    ethBalance: null,
    isContract: false,
    blockNumber: null,
    network: null,
    source: null,
    checkedAt: null,
  });

  const deployedContractAddress = (vaultState.wrapperContractAddress || '').trim();
  const hasSavedAddress = isDeployedWrapperAddress(deployedContractAddress);
  const activeRpcUrl =
    rpcPreset === 'sepolia'
      ? DEFAULT_RPCS.sepolia
      : rpcPreset === 'mainnet'
        ? DEFAULT_RPCS.ethereum
        : customRpcUrl.trim() || DEFAULT_RPCS.ethereum;
  const isSepoliaNetwork =
    vaultSnapshot?.deployed
      ? vaultSnapshot.isSepoliaTestnet
      : rpcPreset === 'sepolia';
  const builtInEthAddress =
    signingSession?.addresses.ethereum.address || walletAddresses?.ethereum.address || null;
  const activeBtcPorAddress =
    vaultState.btcCustodyAddress.trim() || walletAddresses?.bitcoin.address || '';
  const activeEthPorAddress =
    vaultState.ethCustodyAddress.trim() || builtInEthAddress || '';

  useEffect(() => {
    setContractAddressInput(vaultState.wrapperContractAddress || '');
  }, [vaultState.wrapperContractAddress]);

  const wrapAssetChoices: WrapAssetChoice[] = useMemo(() => {
    if (vaultSnapshot?.deployed && vaultSnapshot.listedAssets.length > 0) {
      const fromChain: WrapAssetChoice[] = vaultSnapshot.listedAssets.map((a) => ({
        key: a.address,
        label: a.isNative
          ? 'ETH (Native Coin)'
          : `${a.symbol}${a.isTestToken ? ' (Test token)' : ''} (${a.address.slice(0, 6)}...${a.address.slice(-4)})`,
        symbol: a.symbol,
        address: a.address,
        decimals: a.decimals,
        isNative: a.isNative,
        isTestToken: a.isTestToken,
        depositsEnabled: a.depositsEnabled,
      }));
      fromChain.push({
        key: 'CUSTOM',
        label: 'Custom ERC-20 Token Address',
        symbol: 'ERC20',
        address: '',
        decimals: 18,
        isNative: false,
        isTestToken: vaultSnapshot.isSepoliaTestnet,
      });
      return fromChain;
    }
    return WRAPPABLE_ASSET_PRESETS.map((p) => ({
      key: p.id === 'CUSTOM' ? 'CUSTOM' : p.address,
      label:
        p.id === 'WBTC' && isSepoliaNetwork
          ? 'WBTC (Sepolia test token)'
          : p.label,
      symbol: p.symbol,
      address: p.address,
      decimals: p.defaultDecimals,
      isNative: p.isNative,
      isTestToken: !p.isNative && isSepoliaNetwork,
    }));
  }, [vaultSnapshot, isSepoliaNetwork]);

  const activeWrapChoice = useMemo(() => {
    return (
      wrapAssetChoices.find((c) => c.key.toLowerCase() === selectedAssetKey.toLowerCase()) ||
      wrapAssetChoices[0]
    );
  }, [wrapAssetChoices, selectedAssetKey]);

  const resolvedWrapAddress =
    activeWrapChoice.key === 'CUSTOM' ? customTokenAddress.trim() : activeWrapChoice.address;
  const isNativeSelected =
    activeWrapChoice.isNative ||
    resolvedWrapAddress.toLowerCase() === NATIVE_ASSET_ADDRESS.toLowerCase();

  const onBasketPriceSnapshotRef = useRef(onBasketPriceSnapshot);
  onBasketPriceSnapshotRef.current = onBasketPriceSnapshot;
  const lastReportedBasketRef = useRef<string>('__INIT__');

  const emitBasketPriceSnapshot = useCallback((next: BasketPriceSnapshotUpdate | null) => {
    const serialized = next ? JSON.stringify(next) : 'null';
    if (lastReportedBasketRef.current === serialized) return;
    lastReportedBasketRef.current = serialized;
    onBasketPriceSnapshotRef.current?.(next);
  }, []);

  const refreshContractVault = useCallback(async () => {
    if (!hasSavedAddress) {
      setVaultSnapshot(null);
      setVaultReadError(null);
      emitBasketPriceSnapshot(null);
      return;
    }

    setLoadingVault(true);
    setVaultReadError(null);
    try {
      const snap = await readAlphaGenesisWrapperVault({
        contractAddress: deployedContractAddress,
        walletAddress: builtInEthAddress,
        rpcUrl: activeRpcUrl,
      });
      setVaultSnapshot(snap);
      emitBasketPriceSnapshot(
        snap.deployed
          ? {
              deployed: true,
              isSepoliaTestnet: snap.isSepoliaTestnet,
              pricesStale: snap.pricesStale,
              totalSupply: Number(snap.agwTotalSupplyFormatted) || 0,
              navPerShareUsd: Number(snap.navPerShareUsdFormatted) || 0,
              basketValueUsd: Number(snap.basketValueUsdFormatted) || 0,
            }
          : null
      );
    } catch (err) {
      setVaultSnapshot(null);
      emitBasketPriceSnapshot(null);
      setVaultReadError(
        extractEvmErrorMessage(err, 'Unable to read basket state via public RPC.')
      );
    } finally {
      setLoadingVault(false);
    }
  }, [hasSavedAddress, deployedContractAddress, builtInEthAddress, activeRpcUrl, emitBasketPriceSnapshot]);

  useEffect(() => {
    void refreshContractVault();
  }, [refreshContractVault, chainId]);

  useEffect(() => {
    if (!vaultSnapshot?.deployed) {
      setWalletTokenBalance(null);
      return;
    }
    let cancelled = false;
    void readSelectedWalletAssetBalance({
      rpcUrl: activeRpcUrl,
      walletAddress: builtInEthAddress,
      assetAddress: resolvedWrapAddress || NATIVE_ASSET_ADDRESS,
      fallbackSymbol: activeWrapChoice.symbol,
      fallbackDecimals: activeWrapChoice.decimals,
    })
      .then((res) => {
        if (!cancelled) setWalletTokenBalance(res);
      })
      .catch(() => {
        if (!cancelled) setWalletTokenBalance(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    vaultSnapshot?.deployed,
    activeRpcUrl,
    builtInEthAddress,
    resolvedWrapAddress,
    activeWrapChoice.symbol,
    activeWrapChoice.decimals,
  ]);

  const isContractDeployed = Boolean(hasSavedAddress && vaultSnapshot?.deployed);
  const wrapBlockedByStalePrices = Boolean(isContractDeployed && vaultSnapshot?.pricesStale);
  const vaultPaused = Boolean(isContractDeployed && vaultSnapshot?.paused);

  // Live previewWrapAgw / previewUnwrapAgw quotes
  useEffect(() => {
    if (!isContractDeployed || !vaultSnapshot) {
      setWrapPreview(null);
      setUnwrapPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    const cleanAmt = amountInput.trim();
    const numAmt = Number(cleanAmt);
    if (!cleanAmt || !Number.isFinite(numAmt) || numAmt <= 0) {
      setWrapPreview(null);
      setUnwrapPreview(null);
      setPreviewError(null);
      return;
    }

    if (mode === 'wrap' && (!isNativeSelected && !isAddress(resolvedWrapAddress))) {
      setWrapPreview(null);
      setPreviewError('Enter a valid ERC-20 token address (0x...) to preview wrap.');
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        setPreviewLoading(true);
        setPreviewError(null);
        try {
          if (mode === 'wrap') {
            if (vaultSnapshot.pricesStale) {
              if (!cancelled) {
                setWrapPreview(null);
                setPreviewError('Prices paused — minting quotes resume when Chainlink feeds update.');
              }
              return;
            }
            const assetDecimals = walletTokenBalance?.decimals ?? activeWrapChoice.decimals;
            const res = await fetchPreviewWrap({
              rpcUrl: activeRpcUrl,
              contractAddress: deployedContractAddress,
              assetAddress: isNativeSelected ? NATIVE_ASSET_ADDRESS : resolvedWrapAddress,
              assetDecimals,
              amount: cleanAmt,
            });
            if (!cancelled) {
              setWrapPreview(res);
              setUnwrapPreview(null);
            }
          } else {
            const res = await fetchPreviewUnwrap({
              rpcUrl: activeRpcUrl,
              contractAddress: deployedContractAddress,
              amountAgw: cleanAmt,
              isSepoliaTestnet: vaultSnapshot.isSepoliaTestnet,
              knownAssets: vaultSnapshot.listedAssets.map((a) => ({
                address: a.address,
                symbol: a.symbol,
                decimals: a.decimals,
                isTestToken: a.isTestToken,
              })),
            });
            if (!cancelled) {
              setUnwrapPreview(res);
              setWrapPreview(null);
            }
          }
        } catch (err) {
          if (!cancelled) {
            setWrapPreview(null);
            setUnwrapPreview(null);
            setPreviewError(
              extractEvmErrorMessage(
                err,
                mode === 'wrap' ? 'Unable to preview wrap shares.' : 'Unable to preview unwrap payouts.'
              )
            );
          }
        } finally {
          if (!cancelled) setPreviewLoading(false);
        }
      })();
    }, 240);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    isContractDeployed,
    vaultSnapshot,
    mode,
    amountInput,
    activeRpcUrl,
    deployedContractAddress,
    isNativeSelected,
    resolvedWrapAddress,
    walletTokenBalance?.decimals,
    activeWrapChoice.decimals,
  ]);

  const handleSaveWrapperAddress = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = contractAddressInput.trim();
    if (clean && !isDeployedWrapperAddress(clean)) {
      setContractSettingFeedback({
        ok: false,
        text: 'Invalid contract address. Enter a deployed 0x... EVM contract address (not the zero address), or clear the field.',
      });
      return;
    }
    onCommitWrapUnwrap(
      {
        ...vaultState,
        wrapperContractAddress: clean,
        verifiedRealReserves: false,
      },
      cryptoState
    );
    setFeedback(null);
    setVaultReadError(null);
    setPendingConfirm(null);
    setContractSettingFeedback({
      ok: true,
      text: clean
        ? `Saved basket wrapper address (${clean}). Reading live basket state...`
        : 'Cleared deployed contract address. Wrapper is marked Wrapper not deployed yet.',
    });
  };

  const handleClearWrapperAddress = () => {
    setContractAddressInput('');
    onCommitWrapUnwrap(
      {
        ...vaultState,
        wrapperContractAddress: '',
        verifiedRealReserves: false,
      },
      cryptoState
    );
    setVaultSnapshot(null);
    setVaultReadError(null);
    setFeedback(null);
    setPendingConfirm(null);
    emitBasketPriceSnapshot(null);
    setContractSettingFeedback({
      ok: true,
      text: 'Cleared contract address. Status: Wrapper not deployed yet.',
    });
  };

  const handleSaveCustodyAddresses = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanBtc = btcInput.trim();
    const cleanEth = ethInput.trim();
    if (cleanBtc && !isValidBtcAddress(cleanBtc)) {
      setCustodyFeedback({
        ok: false,
        text: 'Invalid Bitcoin mainnet address. Use Bech32 (bc1q.../bc1p...) or Legacy/P2SH (1.../3...).',
      });
      return;
    }
    if (cleanEth && !isValidEthAddress(cleanEth)) {
      setCustodyFeedback({
        ok: false,
        text: 'Invalid Ethereum address. Must be 0x followed by 40 hex characters.',
      });
      return;
    }
    onCommitWrapUnwrap(
      {
        ...vaultState,
        btcCustodyAddress: cleanBtc,
        ethCustodyAddress: cleanEth,
        verifiedRealReserves: false,
      },
      cryptoState
    );
    setBtcChainCheck({
      loading: false,
      error: null,
      confirmedBtc: null,
      unconfirmedBtc: null,
      txCount: null,
      source: null,
      checkedAt: null,
    });
    setEditingCustody(false);
    setCustodyFeedback({
      ok: true,
      text: cleanBtc
        ? 'Saved Bitcoin custody address locally. AGW stays Unverified until reserves are verified.'
        : 'Cleared placeholder custody addresses.',
    });
  };

  const handleGenerateLocalCustodyKey = async () => {
    setCustodyFeedback(null);
    try {
      const derived = await deriveMultiChainAccounts(undefined, 24);
      setBtcInput(derived.bitcoin.address);
      setEthInput(derived.ethereum.address);
      setGeneratedBackupPhrase(derived.mnemonic);
      setCopiedPhrase(false);
      onCommitWrapUnwrap(
        {
          ...vaultState,
          btcCustodyAddress: derived.bitcoin.address,
          ethCustodyAddress: derived.ethereum.address,
          verifiedRealReserves: false,
        },
        cryptoState
      );
      setBtcChainCheck({
        loading: false,
        error: null,
        confirmedBtc: null,
        unconfirmedBtc: null,
        txCount: null,
        source: null,
        checkedAt: null,
      });
      setCustodyFeedback({
        ok: true,
        text: 'Generated local Bitcoin & Ethereum custody addresses. Back up the 24-word phrase offline before sending funds.',
      });
    } catch (err) {
      setCustodyFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to generate custody keys.',
      });
    }
  };

  const handleVerifyBtcOnChain = async () => {
    if (!activeBtcPorAddress) return;
    setBtcChainCheck((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const resp = await fetch(`/api/vault/btc-address/${encodeURIComponent(activeBtcPorAddress)}`);
      const data = (await resp.json()) as {
        error?: string;
        confirmedBtc?: number;
        unconfirmedBtc?: number;
        txCount?: number;
        source?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setBtcChainCheck({
        loading: false,
        error: null,
        confirmedBtc: Number(data.confirmedBtc || 0),
        unconfirmedBtc: Number(data.unconfirmedBtc || 0),
        txCount: Number(data.txCount || 0),
        source: data.source || 'Blockstream',
        checkedAt: new Date().toLocaleTimeString('en-US', { hour12: false }),
      });
    } catch (err) {
      setBtcChainCheck({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to inspect BTC address.',
        confirmedBtc: null,
        unconfirmedBtc: null,
        txCount: null,
        source: null,
        checkedAt: null,
      });
    }
  };

  const handleVerifyEthOnChain = async (overrideAddress?: string, overrideNetwork?: 'mainnet' | 'sepolia') => {
    const targetAddr = (overrideAddress ?? (hasSavedAddress ? deployedContractAddress : activeEthPorAddress)).trim();
    if (!targetAddr) return;
    setEthChainCheck((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const netParam = overrideNetwork ?? (isSepoliaNetwork ? 'sepolia' : 'mainnet');
      const resp = await fetch(`/api/vault/eth-address/${encodeURIComponent(targetAddr)}?network=${netParam}`);
      const data = (await resp.json()) as {
        error?: string;
        ethBalance?: number;
        isContract?: boolean;
        blockNumber?: number;
        network?: string;
        source?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setEthChainCheck({
        loading: false,
        error: null,
        ethBalance: Number(data.ethBalance || 0),
        isContract: Boolean(data.isContract),
        blockNumber: Number(data.blockNumber || 0),
        network: data.network || netParam,
        source: data.source || 'Ethereum RPC',
        checkedAt: new Date().toLocaleTimeString('en-US', { hour12: false }),
      });
    } catch (err) {
      setEthChainCheck({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to verify EVM ETH backing.',
        ethBalance: null,
        isContract: false,
        blockNumber: null,
        network: null,
        source: null,
        checkedAt: null,
      });
    }
  };

  const handlePrepareOnChainSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setTxProgress(null);
    setPendingConfirm(null);

    if (!isContractDeployed || !vaultSnapshot) {
      setFeedback({
        ok: false,
        text:
          vaultReadError ||
          'Wrapper not deployed yet. Deploy AlphaGenesisWrapperBasket and save its address above before wrapping or unwrapping.',
      });
      return;
    }

    if (vaultSnapshot.paused) {
      setFeedback({
        ok: false,
        text: 'Vault is paused by its owner. Wrapping and unwrapping are currently disabled.',
      });
      return;
    }

    if (mode === 'wrap' && vaultSnapshot.pricesStale) {
      setFeedback({
        ok: false,
        text: 'Prices paused — a Chainlink price feed is stale, so minting new AGW is disabled. Unwrap continues to work.',
      });
      return;
    }

    if (!signingSession) {
      setFeedback({
        ok: false,
        text: 'Built-in wallet is locked. Unlock your wallet with your password before signing.',
      });
      onOpenWallet?.();
      return;
    }

    const cleanAmount = amountInput.trim();
    const numericAmt = Number(cleanAmount);
    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      setFeedback({ ok: false, text: 'Enter a valid positive amount.' });
      return;
    }

    if (mode === 'wrap') {
      if (!isNativeSelected && !isAddress(resolvedWrapAddress)) {
        setFeedback({ ok: false, text: 'Enter a valid ERC-20 token address (0x...).' });
        return;
      }
      if (activeWrapChoice.depositsEnabled === false) {
        setFeedback({
          ok: false,
          text: `${activeWrapChoice.symbol} deposits are currently disabled on this basket contract.`,
        });
        return;
      }
    }

    const assetSymbol =
      mode === 'unwrap'
        ? 'AGW'
        : walletTokenBalance?.symbol || activeWrapChoice.symbol;
    const assetDecimals =
      mode === 'unwrap'
        ? vaultSnapshot.agwDecimals
        : walletTokenBalance?.decimals ?? activeWrapChoice.decimals;
    const assetAddr =
      mode === 'unwrap' || isNativeSelected ? NATIVE_ASSET_ADDRESS : resolvedWrapAddress;
    const method: PendingVaultTxConfirm['method'] =
      mode === 'wrap' ? (isNativeSelected ? 'wrapNative' : 'wrapERC20') : 'unwrap';

    try {
      const [estimatedFee, freshWrapPreview, freshUnwrapPreview] = await Promise.all([
        estimatePublicEvmFee({
          rpcUrl: activeRpcUrl,
          gasUnits: method === 'wrapERC20' ? 210_000n : method === 'unwrap' ? 175_000n : 150_000n,
        }),
        mode === 'wrap'
          ? fetchPreviewWrap({
              rpcUrl: activeRpcUrl,
              contractAddress: deployedContractAddress,
              assetAddress: assetAddr,
              assetDecimals,
              amount: cleanAmount,
            })
          : Promise.resolve(undefined),
        mode === 'unwrap'
          ? fetchPreviewUnwrap({
              rpcUrl: activeRpcUrl,
              contractAddress: deployedContractAddress,
              amountAgw: cleanAmount,
              isSepoliaTestnet: vaultSnapshot.isSepoliaTestnet,
              knownAssets: vaultSnapshot.listedAssets.map((a) => ({
                address: a.address,
                symbol: a.symbol,
                decimals: a.decimals,
                isTestToken: a.isTestToken,
              })),
            })
          : Promise.resolve(undefined),
      ]);

      setPendingConfirm({
        mode,
        method,
        assetSymbol,
        assetAddress: assetAddr,
        amountFormatted: cleanAmount,
        contractAddress: deployedContractAddress,
        rpcUrl: activeRpcUrl,
        signerAddress: signingSession.addresses.ethereum.address,
        estimatedFee,
        wrapPreview: freshWrapPreview,
        unwrapPreview: freshUnwrapPreview,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: extractEvmErrorMessage(
          err,
          mode === 'wrap'
            ? 'Unable to compute previewWrapAgw() before signing.'
            : 'Unable to compute previewUnwrapAgw() before signing.'
        ),
      });
    }
  };

  const handleConfirmBuiltInWrapUnwrap = async () => {
    if (!pendingConfirm) return;
    if (!signingSession) {
      setFeedback({
        ok: false,
        text: 'Built-in wallet is locked. Unlock it with your password first — nothing was signed.',
      });
      setPendingConfirm(null);
      return;
    }
    if (!liveTradingAllowed) {
      setFeedback({
        ok: false,
        text: 'Live-trading gate is closed. Enable the Owner Live Switch in Trading Bots & Arb first.',
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    setTxProgress(`Signing ${pendingConfirm.method}() with built-in Genesis Key Wallet...`);
    try {
      let txHash = '';
      if (pendingConfirm.method === 'wrapNative') {
        txHash = await signingSession.wrapNativeEth({
          rpcUrl: pendingConfirm.rpcUrl,
          wrapperAddress: pendingConfirm.contractAddress,
          amountEth: pendingConfirm.amountFormatted,
        });
      } else if (pendingConfirm.method === 'wrapERC20') {
        txHash = await signingSession.wrapErc20Agw({
          rpcUrl: pendingConfirm.rpcUrl,
          wrapperAddress: pendingConfirm.contractAddress,
          tokenAddress: pendingConfirm.assetAddress,
          amount: pendingConfirm.amountFormatted,
        });
      } else {
        txHash = await signingSession.unwrapAgw({
          rpcUrl: pendingConfirm.rpcUrl,
          wrapperAddress: pendingConfirm.contractAddress,
          amountAgw: pendingConfirm.amountFormatted,
        });
      }

      const receiptInfo = await fetchPublicTxReceiptSummary({
        rpcUrl: pendingConfirm.rpcUrl,
        txHash,
      });

      const record: OnChainVaultTxRecord = {
        id: `onchain-${Date.now()}`,
        txHash,
        blockNumber: receiptInfo.blockNumber,
        chainId: receiptInfo.chainId,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        action: pendingConfirm.mode === 'wrap' ? 'WRAP' : 'UNWRAP',
        method: pendingConfirm.method,
        assetSymbol: pendingConfirm.assetSymbol,
        assetAddress: pendingConfirm.assetAddress,
        amountFormatted: pendingConfirm.amountFormatted,
        walletAddress: pendingConfirm.signerAddress,
        contractAddress: pendingConfirm.contractAddress,
      };

      const receiptDetails =
        pendingConfirm.mode === 'wrap' && pendingConfirm.wrapPreview
          ? `Received ~${Number(pendingConfirm.wrapPreview.sharesMintedFormatted).toFixed(6)} AGW · Owner fee ${Number(pendingConfirm.wrapPreview.feeAmountFormatted).toFixed(6)} ${pendingConfirm.assetSymbol}`
          : pendingConfirm.mode === 'unwrap' && pendingConfirm.unwrapPreview
            ? `Received ${pendingConfirm.unwrapPreview.payouts
                .filter((p) => Number(p.amountFormatted) > 0)
                .map((p) => `${Number(p.amountFormatted).toFixed(6)} ${p.symbol}`)
                .join(' + ')}`
            : undefined;

      setFeedback({
        ok: true,
        text: `Confirmed ${pendingConfirm.method}() for ${pendingConfirm.amountFormatted} ${pendingConfirm.assetSymbol}${receiptInfo.blockNumber ? ` in block #${receiptInfo.blockNumber}` : ''}.`,
        txHash,
        receiptDetails,
      });

      onCommitWrapUnwrap(
        {
          ...vaultState,
          onChainHistory: [record, ...(vaultState.onChainHistory || [])].slice(0, 50),
        },
        cryptoState
      );
      setPendingConfirm(null);
      await refreshContractVault();
    } catch (err) {
      setFeedback({
        ok: false,
        text: extractEvmErrorMessage(err, 'Built-in wallet transaction failed.'),
      });
    } finally {
      setSubmitting(false);
      setTxProgress(null);
    }
  };

  const explorerBaseUrl =
    vaultSnapshot?.chainIdNumber === 11155111 || isSepoliaNetwork
      ? 'https://sepolia.etherscan.io'
      : vaultSnapshot?.chainIdNumber === 8453
        ? 'https://basescan.org'
        : vaultSnapshot?.chainIdNumber === 42161
          ? 'https://arbiscan.io'
          : 'https://etherscan.io';

  const onChainHistory = vaultState.onChainHistory || [];

  // Fallback rows showing exact zeros when wrapper is not deployed yet
  const displayBasketRows =
    isContractDeployed && vaultSnapshot
      ? vaultSnapshot.listedAssets
      : [
          {
            address: NATIVE_ASSET_ADDRESS,
            symbol: 'ETH',
            decimals: 18,
            isNative: true,
            isTestToken: false,
            depositsEnabled: false,
            lockedRaw: '0',
            lockedFormatted: '0',
            priceUsdFormatted: '0',
            valueUsdFormatted: '0',
            compositionBps: 0,
            oracleHealthy: false,
          },
          {
            address: '0x0000000000000000000000000000000000000000',
            symbol: 'WBTC',
            decimals: 8,
            isNative: false,
            isTestToken: isSepoliaNetwork,
            depositsEnabled: false,
            lockedRaw: '0',
            lockedFormatted: '0',
            priceUsdFormatted: '0',
            valueUsdFormatted: '0',
            compositionBps: 0,
            oracleHealthy: false,
          },
        ];

  return (
    <div className="space-y-6">
      {/* Top Status Banner */}
      <div
        className={`glass-panel rounded-xl p-4 text-xs flex items-start gap-2.5 ${
          isContractDeployed && !vaultPaused && !wrapBlockedByStalePrices
            ? 'border-emerald-500/35 text-emerald-950 dark:text-emerald-100'
            : 'border-amber-500/35 text-amber-950 dark:text-amber-100'
        }`}
      >
        {isContractDeployed && !vaultPaused && !wrapBlockedByStalePrices ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
        ) : (
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        )}
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 font-semibold text-sm">
            {!isContractDeployed ? (
              <>
                <span>Wrapper not deployed yet</span>
                <span className="font-mono text-xs text-amber-700 dark:text-amber-300">
                  No Contract · Zeros Shown
                </span>
              </>
            ) : (
              <>
                <span>
                  AlphaGenesisWrapperBasket Live (Chain ID {vaultSnapshot?.chainIdNumber})
                </span>
                {isSepoliaNetwork && (
                  <span className="font-mono text-xs text-amber-700 dark:text-amber-300">
                    Sepolia testnet — test coins only
                  </span>
                )}
                {vaultPaused && (
                  <span className="font-mono text-xs text-rose-600 dark:text-rose-400">
                    Vault paused
                  </span>
                )}
                {!vaultPaused && wrapBlockedByStalePrices && (
                  <span className="font-mono text-xs text-amber-700 dark:text-amber-300">
                    Prices paused (Wrap disabled · Unwrap active)
                  </span>
                )}
              </>
            )}
          </div>
          <p className="opacity-85">
            {!isContractDeployed
              ? 'No real reserves locked yet — AGW is a demo token until then. Save a deployed AlphaGenesisWrapperBasket address below to read the vault via public RPC and sign with your built-in wallet (no external browser wallet).'
              : isSepoliaNetwork
                ? 'Sepolia testnet — test coins only. Testnet AGW is never shown as real value anywhere in the app. All reads go through public RPC with the built-in wallet as the sole signer.'
                : 'Vault reads run via public RPC via readBasketState(). Wrapping mints pro-rata basket shares via Chainlink feeds; unwrapping burns AGW to redeem every locked coin proportionally.'}
          </p>
        </div>
      </div>

      {/* Interactive 3D AGW Coin OR Light 3D File Viewer (.glb / .stl) — strictly 1 WebGL canvas */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {showModelViewer
              ? 'Viewing local 3D model (.glb / .stl) — coin canvas paused'
              : 'Interactive 3D AGW coin · visual showcase only'}
          </span>
          <button
            type="button"
            onClick={() => setShowModelViewer((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Box className="h-3.5 w-3.5 text-sky-500" />
            {showModelViewer ? 'Show AGW Coin' : '3D Viewer (.glb / .stl)'}
          </button>
        </div>

        {showModelViewer ? (
          <Suspense
            fallback={
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-6 text-center text-xs text-slate-400">
                Loading 3D file viewer...
              </div>
            }
          >
            <LazyModelViewer3D onClose={() => setShowModelViewer(false)} />
          </Suspense>
        ) : (
          <AgwCoin3D
            honestyLabel={
              !isContractDeployed
                ? 'Demo / App-assigned'
                : isSepoliaNetwork
                  ? 'Sepolia testnet — test coins only'
                  : vaultState.verifiedRealReserves
                    ? 'Verified Mainnet Reserves'
                    : 'Mainnet Wrapper (App-assigned)'
            }
            statusDetail={
              !isContractDeployed
                ? 'No real reserves locked yet — AGW keeps demo/app-assigned labeling until deployed.'
                : isSepoliaNetwork
                  ? 'Sepolia testnet AGW holds no real financial value.'
                  : 'Pro-rata NAV synced directly from AlphaGenesisWrapperBasket RPC.'
            }
            navDisplay={
              !isContractDeployed || !vaultSnapshot
                ? '$0.0000 / AGW'
                : vaultSnapshot.pricesStale
                  ? 'Prices paused'
                  : `$${Number(vaultSnapshot.navPerShareUsdFormatted).toLocaleString('en-US', {
                      minimumFractionDigits: 4,
                      maximumFractionDigits: 4,
                    })} / AGW`
            }
          />
        )}
      </div>

      {/* Basket Vault Overview + Owner Read-Only Display */}
      <section className="glass-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <TokenBadge ticker="AGW" size={28} />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                AGW Basket Proof-of-Reserve Vault (AlphaGenesisWrapperBasket)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                RPC: <span className="font-mono">{activeRpcUrl}</span> ·{' '}
                {isContractDeployed ? (
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {isSepoliaNetwork ? 'Sepolia testnet — test coins only' : 'Mainnet Basket Contract'}
                  </span>
                ) : (
                  <span className="font-semibold text-amber-700 dark:text-amber-400">
                    Wrapper not deployed yet
                  </span>
                )}
              </p>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Spec: {alphaGenesisNetworkConfig.chainName} ({alphaGenesisNetworkConfig.chainId}) · Native{' '}
                {alphaGenesisNetworkConfig.nativeAsset.symbol} ({alphaGenesisNetworkConfig.nativeAsset.decimals}d) · Wrapped{' '}
                {alphaGenesisNetworkConfig.wrappedAssets[0].symbol} [{alphaGenesisNetworkConfig.wrappedAssets[0].underlying.join(', ')}]
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasSavedAddress && (
              <button
                type="button"
                disabled={loadingVault}
                onClick={() => void refreshContractVault()}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingVault ? 'animate-spin' : ''}`} />
                {loadingVault ? 'Reading RPC...' : 'Refresh Basket'}
              </button>
            )}
            {!signingSession ? (
              <button
                type="button"
                onClick={onOpenWallet}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
              >
                <Wallet className="h-3.5 w-3.5" />
                Unlock Built-In Wallet
              </button>
            ) : (
              <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400">
                Built-In Wallet: {signingSession.addresses.ethereum.address.slice(0, 6)}...
                {signingSession.addresses.ethereum.address.slice(-4)}
              </span>
            )}
          </div>
        </div>

        {/* Owner Contract Address & RPC Network Setting + Read-Only Fees/Treasury */}
        <form
          onSubmit={handleSaveWrapperAddress}
          className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-3 dark:border-slate-800 dark:bg-slate-950"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="font-semibold text-slate-800 dark:text-slate-200">
              Owner Setting: Basket Wrapper Contract &amp; Public RPC
            </label>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {isContractDeployed
                ? isSepoliaNetwork
                  ? 'Sepolia testnet — test coins only'
                  : 'Deployed · Read-only contract settings'
                : 'Wrapper not deployed yet'}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
            <select
              value={rpcPreset}
              onChange={(e) => setRpcPreset(e.target.value as 'sepolia' | 'mainnet' | 'custom')}
              aria-label="Select EVM public RPC network"
              className="md:col-span-5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <option value="sepolia">Sepolia Testnet (https://ethereum-sepolia-rpc.publicnode.com)</option>
              <option value="mainnet">Ethereum Mainnet (https://ethereum-rpc.publicnode.com)</option>
              <option value="custom">Custom RPC URL</option>
            </select>
            {rpcPreset === 'custom' && (
              <input
                type="url"
                value={customRpcUrl}
                onChange={(e) => setCustomRpcUrl(e.target.value)}
                placeholder="https://..."
                className="md:col-span-7 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={contractAddressInput}
              onChange={(e) => setContractAddressInput(e.target.value)}
              placeholder="Paste deployed AlphaGenesisWrapperBasket address (0x...)"
              className="flex-1 min-w-[240px] rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap"
            >
              Save Wrapper Address
            </button>
            {hasSavedAddress && (
              <button
                type="button"
                onClick={handleClearWrapperAddress}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
          {/* Read-only Contract Treasury & Fees */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-2.5 text-[11px] font-mono tabular-nums text-slate-600 dark:border-slate-800 dark:text-slate-400">
            <div>
              <span className="font-sans font-medium text-slate-700 dark:text-slate-300">
                Treasury (read-only):{' '}
              </span>
              {isContractDeployed && vaultSnapshot ? vaultSnapshot.treasuryAddress : '0x0000000000000000000000000000000000000000'}
            </div>
            <div>
              <span className="font-sans font-medium text-slate-700 dark:text-slate-300">
                Owner Fees (read-only):{' '}
              </span>
              {isContractDeployed && vaultSnapshot
                ? `${(vaultSnapshot.wrapFeeBps / 100).toFixed(2)}% wrap / ${(vaultSnapshot.unwrapFeeBps / 100).toFixed(2)}% unwrap`
                : '0.00% wrap / 0.00% unwrap'}
            </div>
          </div>
          {contractSettingFeedback && (
            <div
              className={`text-[11px] ${
                contractSettingFeedback.ok
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {contractSettingFeedback.text}
            </div>
          )}
          {vaultReadError && (
            <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              {vaultReadError}
            </div>
          )}
        </form>

        {/* 4 Summary Metrics (Always numeric zeros when not deployed) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 font-mono tabular-nums">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
              Basket Total Value (basketValueUsd)
            </div>
            <div className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
              {!isContractDeployed || !vaultSnapshot
                ? '$0.00'
                : vaultSnapshot.pricesStale
                  ? 'Prices paused'
                  : `$${Number(vaultSnapshot.basketValueUsdFormatted).toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}`}
            </div>
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
              {!isContractDeployed
                ? 'Wrapper not deployed yet'
                : vaultSnapshot?.pricesStale
                  ? 'Price feed stale — balances below'
                  : isSepoliaNetwork
                    ? 'Testnet USD valuation (no real value)'
                    : 'Chainlink USD sum of locked coins'}
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
              Price of 1 AGW (navPerShare)
            </div>
            <div className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
              {!isContractDeployed || !vaultSnapshot
                ? '$0.0000'
                : vaultSnapshot.pricesStale
                  ? 'Prices paused'
                  : `$${Number(vaultSnapshot.navPerShareUsdFormatted).toLocaleString('en-US', {
                      minimumFractionDigits: 4,
                      maximumFractionDigits: 4,
                    })} / AGW`}
            </div>
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
              {!isContractDeployed
                ? 'Wrapper not deployed yet'
                : isSepoliaNetwork
                  ? 'Sepolia testnet — test coins only'
                  : 'Basket value divided by supply'}
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
              Your AGW Balance &amp; Worth
            </div>
            <div className="mt-1 text-base font-bold text-sky-700 dark:text-sky-400">
              {isContractDeployed && vaultSnapshot && builtInEthAddress
                ? `${Number(vaultSnapshot.userAgwBalanceFormatted).toFixed(6)} AGW`
                : '0.000000 AGW'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {!isContractDeployed
                ? 'Worth: $0.00 (not deployed)'
                : !builtInEthAddress
                  ? 'Worth: $0.00 (unlock wallet to read)'
                  : vaultSnapshot?.pricesStale
                    ? 'Worth: Prices paused'
                    : `Worth: $${vaultSnapshot!.userAgwValueUsd.toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}`}
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
              Total AGW Supply &amp; Fees
            </div>
            <div className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
              {isContractDeployed && vaultSnapshot
                ? `${Number(vaultSnapshot.agwTotalSupplyFormatted).toFixed(6)} AGW`
                : '0.000000 AGW'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {isContractDeployed && vaultSnapshot
                ? `Fees: ${(vaultSnapshot.wrapFeeBps / 100).toFixed(2)}% wrap / ${(vaultSnapshot.unwrapFeeBps / 100).toFixed(2)}% unwrap`
                : 'Fees: 0.00% wrap / 0.00% unwrap'}
            </div>
          </div>
        </div>

        {/* Basket Composition Table */}
        <div className="rounded-md border border-slate-200 bg-slate-50/70 overflow-hidden dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Basket Coins ({isContractDeployed && vaultSnapshot ? vaultSnapshot.listedAssets.length : 0} listed)
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {isContractDeployed && vaultSnapshot?.pricesStale
                ? 'Prices paused — locked coin balances stay readable and Unwrap remains active'
                : 'Pro-rata backing across every listed vault asset'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="px-4 py-2 font-medium">Coin</th>
                  <th className="px-4 py-2 font-medium text-right">Amount Locked</th>
                  <th className="px-4 py-2 font-medium text-right">USD Value</th>
                  <th className="px-4 py-2 font-medium text-right">Basket Share</th>
                  <th className="px-4 py-2 font-medium text-right">Deposits</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 font-mono tabular-nums dark:divide-slate-800/80">
                {displayBasketRows.map((item, idx) => (
                  <tr key={`${item.address}-${idx}`}>
                    <td className="px-4 py-2.5 font-sans">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {item.symbol}
                        </span>
                        {item.isTestToken && (
                          <span className="text-[11px] text-amber-700 dark:text-amber-300">
                            Test token
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-800 dark:text-slate-200">
                      {Number(item.lockedFormatted).toFixed(6)} {item.symbol}
                    </td>
                    <td className="px-4 py-2.5 text-right text-slate-700 dark:text-slate-300">
                      {!isContractDeployed
                        ? '$0.00'
                        : item.oracleHealthy
                          ? `$${Number(item.valueUsdFormatted).toLocaleString('en-US', {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}`
                          : 'Prices paused'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-sky-700 dark:text-sky-400">
                      {(item.compositionBps / 100).toFixed(2)}%
                    </td>
                    <td className="px-4 py-2.5 text-right font-sans">
                      {!isContractDeployed ? (
                        <span className="text-slate-500">Not deployed</span>
                      ) : item.depositsEnabled ? (
                        <span className="text-emerald-700 dark:text-emerald-400">Enabled</span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400">Paused</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Custody Addresses & Public Block Explorers */}
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Reserve Custody Addresses &amp; Public Block Explorers
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setBtcInput(vaultState.btcCustodyAddress);
                  setEthInput(vaultState.ethCustodyAddress);
                  setEditingCustody((v) => !v);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {editingCustody ? 'Cancel Edit' : 'Set Custody Addresses'}
              </button>
              <button
                type="button"
                onClick={() => void handleGenerateLocalCustodyKey()}
                className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
              >
                <KeyRound className="h-3 w-3" />
                Generate Fresh BTC Custody Key
              </button>
            </div>
          </div>

          {generatedBackupPhrase && (
            <div className="rounded-md border border-rose-500/40 bg-rose-500/10 p-3 text-xs space-y-2 text-rose-950 dark:text-rose-200">
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>Save Your 24-Word Custody Recovery Phrase Offline (Shown Once)</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(generatedBackupPhrase);
                      setCopiedPhrase(true);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-rose-400/50 px-2 py-0.5 text-[11px] font-medium hover:bg-rose-500/15"
                  >
                    <Copy className="h-3 w-3" />
                    {copiedPhrase ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGeneratedBackupPhrase(null)}
                    className="rounded border border-rose-400/50 px-2 py-0.5 text-[11px] font-medium hover:bg-rose-500/15"
                  >
                    Hide
                  </button>
                </div>
              </div>
              <div className="font-mono text-[11px] break-words rounded bg-white/70 dark:bg-slate-950/70 p-2 text-slate-900 dark:text-slate-100">
                {generatedBackupPhrase}
              </div>
            </div>
          )}

          {editingCustody && (
            <form
              onSubmit={handleSaveCustodyAddresses}
              className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-3 dark:border-slate-800 dark:bg-slate-950"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Bitcoin Custody Address
                  </label>
                  <input
                    type="text"
                    value={btcInput}
                    onChange={(e) => setBtcInput(e.target.value)}
                    placeholder="bc1q..."
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Ethereum Custody Address
                  </label>
                  <input
                    type="text"
                    value={ethInput}
                    onChange={(e) => setEthInput(e.target.value)}
                    placeholder="0x..."
                    className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="rounded-md bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
                >
                  Save Custody Addresses
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBtcInput('');
                    setEthInput('');
                  }}
                  className="rounded-md border border-slate-300 px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Clear Fields
                </button>
              </div>
            </form>
          )}

          {custodyFeedback && (
            <div
              className={`rounded-md border px-3 py-2 text-xs ${
                custodyFeedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
              }`}
            >
              {custodyFeedback.text}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="rounded-md border border-slate-200 px-3.5 py-2.5 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Bitcoin Custody Explorer ·{' '}
                    <span className="text-amber-700 dark:text-amber-400">
                      {btcChainCheck.confirmedBtc && btcChainCheck.confirmedBtc > 0
                        ? 'On-Chain Balance Found'
                        : 'Unverified'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
                    {activeBtcPorAddress || 'Custody address not deployed yet'}
                  </div>
                </div>
                {activeBtcPorAddress && (
                  <a
                    href={`https://blockstream.info/address/${activeBtcPorAddress}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open Bitcoin custody address in Blockstream explorer"
                    className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
              {activeBtcPorAddress && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={btcChainCheck.loading}
                    onClick={() => void handleVerifyBtcOnChain()}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <RefreshCw className={`h-3 w-3 ${btcChainCheck.loading ? 'animate-spin' : ''}`} />
                    {btcChainCheck.loading ? 'Checking Mempool...' : 'Check Live On-Chain BTC'}
                  </button>
                  {btcChainCheck.confirmedBtc !== null && (
                    <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {btcChainCheck.confirmedBtc.toFixed(8)} BTC ({btcChainCheck.txCount} txs)
                    </span>
                  )}
                  {btcChainCheck.error && (
                    <span className="text-[11px] text-rose-600 dark:text-rose-400">
                      {btcChainCheck.error}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-md border border-slate-200 px-3.5 py-2.5 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Ethereum Vault / Custody Explorer ·{' '}
                    <span
                      className={
                        ethChainCheck.ethBalance !== null && ethChainCheck.ethBalance > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }
                    >
                      {ethChainCheck.ethBalance !== null
                        ? ethChainCheck.ethBalance > 0
                          ? `Verified ${ethChainCheck.isContract ? 'Contract' : 'ETH'} Balance`
                          : 'Verified 0 ETH On-Chain'
                        : isContractDeployed && !isSepoliaNetwork
                          ? 'Mainnet Contract'
                          : 'Unverified'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
                    {hasSavedAddress
                      ? deployedContractAddress
                      : activeEthPorAddress || 'Custody address not deployed yet'}
                  </div>
                </div>
                {(hasSavedAddress || activeEthPorAddress) && (
                  <a
                    href={`${explorerBaseUrl}/address/${hasSavedAddress ? deployedContractAddress : activeEthPorAddress}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open Ethereum address in explorer"
                    className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
              {(hasSavedAddress || activeEthPorAddress) ? (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    disabled={ethChainCheck.loading}
                    onClick={() => void handleVerifyEthOnChain()}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <RefreshCw className={`h-3 w-3 ${ethChainCheck.loading ? 'animate-spin' : ''}`} />
                    {ethChainCheck.loading ? 'Checking EVM RPC...' : 'Check Live ETH Backing'}
                  </button>
                  {ethChainCheck.ethBalance !== null && (
                    <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {ethChainCheck.ethBalance.toFixed(6)} ETH ({ethChainCheck.isContract ? 'Contract' : 'EOA'} · #{ethChainCheck.blockNumber})
                    </span>
                  )}
                  {ethChainCheck.error && (
                    <span className="text-[11px] text-rose-600 dark:text-rose-400">
                      {ethChainCheck.error}
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                    Sepolia Basket Deployer: 0xd352D7F6a82265923D1Ce2CE17d6b73D3CaF46ef
                  </span>
                  <button
                    type="button"
                    disabled={ethChainCheck.loading}
                    onClick={() =>
                      void handleVerifyEthOnChain('0xd352D7F6a82265923D1Ce2CE17d6b73D3CaF46ef', 'sepolia')
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <RefreshCw className={`h-3 w-3 ${ethChainCheck.loading ? 'animate-spin' : ''}`} />
                    {ethChainCheck.loading ? 'Checking Sepolia...' : 'Check Sepolia Deployer ETH'}
                  </button>
                  {ethChainCheck.ethBalance !== null && (
                    <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {ethChainCheck.ethBalance.toFixed(6)} Sepolia ETH ({ethChainCheck.isContract ? 'Contract' : 'EOA'} · #{ethChainCheck.blockNumber})
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Wrap / Unwrap Form + On-Chain Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={(e) => void handlePrepareOnChainSubmit(e)}
          className="lg:col-span-6 glass-panel rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Wrap &amp; Unwrap Basket Shares (Built-In Wallet)
              </h3>
            </div>
            <div className="inline-flex rounded-md bg-slate-100 p-1 dark:bg-slate-950 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMode('wrap');
                  setPendingConfirm(null);
                  setFeedback(null);
                }}
                className={`inline-flex items-center gap-1 rounded px-3 py-1 font-semibold ${
                  mode === 'wrap'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Lock className="h-3 w-3" />
                Wrap (Mint AGW)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('unwrap');
                  setPendingConfirm(null);
                  setFeedback(null);
                }}
                className={`inline-flex items-center gap-1 rounded px-3 py-1 font-semibold ${
                  mode === 'unwrap'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Unlock className="h-3 w-3" />
                Unwrap (Burn AGW)
              </button>
            </div>
          </div>

          {!isContractDeployed && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              Wrapper not deployed yet. Tap Wrap or Unwrap below after saving a deployed AlphaGenesisWrapperBasket address above.
            </div>
          )}

          {vaultPaused && (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              Vault is paused by its owner. Both Wrap and Unwrap are disabled until unpaused.
            </div>
          )}

          {!vaultPaused && wrapBlockedByStalePrices && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              Prices paused — a Chainlink feed is stale. Wrapping is disabled because minting requires fresh prices, while Unwrap stays active (redemption needs no price feed).
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {mode === 'wrap' ? (
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Basket Coin to Wrap
                </label>
                <select
                  value={activeWrapChoice.key}
                  onChange={(e) => {
                    setSelectedAssetKey(e.target.value);
                    setPendingConfirm(null);
                    setFeedback(null);
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                >
                  {wrapAssetChoices.map((choice) => (
                    <option key={choice.key} value={choice.key}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-slate-800 dark:text-slate-200 flex flex-col justify-center">
                <span className="font-semibold text-sky-800 dark:text-sky-300">
                  Pro-Rata Basket Redemption
                </span>
                <span className="mt-0.5 opacity-90">
                  Burns AGW and pays a proportional slice of every locked basket coin.
                </span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-medium text-slate-700 dark:text-slate-300">
                  {mode === 'wrap'
                    ? `Amount (${walletTokenBalance?.symbol || activeWrapChoice.symbol})`
                    : 'AGW Shares to Burn (AGW)'}
                </label>
                {mode === 'unwrap' && isContractDeployed && vaultSnapshot && Number(vaultSnapshot.userAgwBalanceFormatted) > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAmountInput(vaultSnapshot.userAgwBalanceFormatted);
                      setPendingConfirm(null);
                    }}
                    className="font-mono text-[10px] text-sky-600 hover:underline dark:text-sky-400"
                  >
                    Max AGW
                  </button>
                )}
              </div>
              <input
                type="number"
                min="0"
                step="any"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setPendingConfirm(null);
                }}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          {mode === 'wrap' && activeWrapChoice.key === 'CUSTOM' && (
            <div className="text-xs">
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Custom ERC-20 Token Address (0x...)
              </label>
              <input
                type="text"
                value={customTokenAddress}
                onChange={(e) => {
                  setCustomTokenAddress(e.target.value);
                  setPendingConfirm(null);
                }}
                placeholder="0x..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          )}

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5 font-mono tabular-nums dark:border-slate-800 dark:bg-slate-950">
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">Contract Call</span>
              <span>
                {mode === 'wrap'
                  ? isNativeSelected
                    ? 'wrapNative() payable'
                    : 'wrapERC20(token, amount)'
                  : 'unwrap(uint256 shares)'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">
                {mode === 'unwrap' ? 'Your AGW Balance' : 'Your Wallet Balance'}
              </span>
              <span>
                {!isContractDeployed
                  ? '0.000000'
                  : !builtInEthAddress
                    ? 'Unlock built-in wallet'
                    : mode === 'unwrap'
                      ? `${Number(vaultSnapshot?.userAgwBalanceFormatted || 0).toFixed(6)} AGW`
                      : `${Number(walletTokenBalance?.balanceFormatted || 0).toFixed(6)} ${walletTokenBalance?.symbol || activeWrapChoice.symbol}`}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="font-sans text-slate-500 dark:text-slate-400">Owner Fee Rate</span>
              <span>
                {isContractDeployed && vaultSnapshot
                  ? mode === 'wrap'
                    ? `${(vaultSnapshot.wrapFeeBps / 100).toFixed(2)}% in ${walletTokenBalance?.symbol || activeWrapChoice.symbol}`
                    : `${(vaultSnapshot.unwrapFeeBps / 100).toFixed(2)}% per payout coin`
                  : '0.00%'}
              </span>
            </div>
          </div>

          {/* Live On-Chain previewWrapAgw / previewUnwrapAgw Estimate */}
          {isContractDeployed && (
            <div className="rounded-md border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs space-y-1.5 font-mono tabular-nums">
              <div className="flex items-center justify-between font-sans font-semibold text-slate-900 dark:text-slate-100">
                <span>
                  {mode === 'wrap' ? 'Live Wrap Quote (previewWrapAgw)' : 'Live Unwrap Quote (previewUnwrapAgw)'}
                </span>
                {previewLoading && <span className="text-[11px] text-sky-700 dark:text-sky-400">Reading...</span>}
              </div>
              {previewError ? (
                <div className="font-sans text-[11px] text-rose-700 dark:text-rose-300">
                  {previewError}
                </div>
              ) : mode === 'wrap' && wrapPreview ? (
                <>
                  <div className="flex justify-between">
                    <span className="font-sans text-slate-600 dark:text-slate-300">AGW Shares You Receive</span>
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      {Number(wrapPreview.sharesMintedFormatted).toFixed(6)} AGW
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-slate-600 dark:text-slate-300">Fee Paid to Owner</span>
                    <span>
                      {Number(wrapPreview.feeAmountFormatted).toFixed(6)} {walletTokenBalance?.symbol || activeWrapChoice.symbol}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-slate-600 dark:text-slate-300">USD Value Backing Shares</span>
                    <span>
                      ${Number(wrapPreview.valueUsdFormatted).toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </span>
                  </div>
                </>
              ) : mode === 'unwrap' && unwrapPreview ? (
                unwrapPreview.payouts.length === 0 ? (
                  <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                    No locked basket payouts for this share amount.
                  </div>
                ) : (
                  <div className="space-y-1">
                    {unwrapPreview.payouts.map((p) => (
                      <div key={p.assetAddress} className="flex justify-between text-[11px]">
                        <span className="font-sans text-slate-700 dark:text-slate-200">
                          {p.symbol}
                          {p.isTestToken ? ' (Test token)' : ''}
                        </span>
                        <span>
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            {Number(p.amountFormatted).toFixed(6)} {p.symbol}
                          </strong>{' '}
                          <span className="text-slate-500">
                            (fee {Number(p.feeAmountFormatted).toFixed(6)})
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                  Enter a positive amount above to preview shares, payouts, and fees.
                </div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={
              submitting ||
              vaultPaused ||
              (mode === 'wrap' && wrapBlockedByStalePrices)
            }
            className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-45 dark:bg-sky-600 dark:hover:bg-sky-500"
          >
            {!isContractDeployed
              ? mode === 'wrap'
                ? 'Wrap (Wrapper not deployed yet)'
                : 'Unwrap (Wrapper not deployed yet)'
              : vaultPaused
                ? 'Vault Paused (Disabled)'
                : mode === 'wrap' && wrapBlockedByStalePrices
                  ? 'Wrap Disabled (Prices Paused)'
                  : !signingSession
                    ? 'Unlock Built-In Wallet to Sign'
                    : submitting
                      ? 'Signing & Confirming...'
                      : mode === 'wrap'
                        ? isNativeSelected
                          ? `Review Wrap — ${amountInput || '0'} ETH`
                          : `Review Wrap — ${amountInput || '0'} ${walletTokenBalance?.symbol || activeWrapChoice.symbol}`
                        : `Review Unwrap — Burn ${amountInput || '0'} AGW`}
          </button>

          {/* Explicit Confirmation Screen Before Signing */}
          {pendingConfirm && (
            <div className="rounded-md border border-sky-500/40 bg-sky-500/10 p-3.5 text-xs space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-slate-100">
                  Confirm {pendingConfirm.method}() Before Signing
                </span>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    liveTradingAllowed
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {liveTradingAllowed ? 'Gate Open' : 'Gate Locked'}
                </span>
              </div>

              <div className="space-y-1 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                <div>
                  Input Amount: {pendingConfirm.amountFormatted} {pendingConfirm.assetSymbol}
                </div>
                {pendingConfirm.mode === 'wrap' && pendingConfirm.wrapPreview && (
                  <div className="rounded bg-white/60 dark:bg-slate-950/60 p-2 space-y-0.5">
                    <div className="text-emerald-700 dark:text-emerald-300 font-semibold">
                      AGW Shares You Will Receive: {Number(pendingConfirm.wrapPreview.sharesMintedFormatted).toFixed(6)} AGW
                    </div>
                    <div>
                      Owner Fee: {Number(pendingConfirm.wrapPreview.feeAmountFormatted).toFixed(6)} {pendingConfirm.assetSymbol}
                    </div>
                    <div>
                      USD Value Backing Shares: ${Number(pendingConfirm.wrapPreview.valueUsdFormatted).toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}
                    </div>
                  </div>
                )}
                {pendingConfirm.mode === 'unwrap' && pendingConfirm.unwrapPreview && (
                  <div className="rounded bg-white/60 dark:bg-slate-950/60 p-2 space-y-0.5">
                    <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                      Pro-Rata Coin Payouts &amp; Owner Fees:
                    </div>
                    {pendingConfirm.unwrapPreview.payouts.map((p) => (
                      <div key={p.assetAddress}>
                        {p.symbol}: {Number(p.amountFormatted).toFixed(6)} {p.symbol} (fee {Number(p.feeAmountFormatted).toFixed(6)} {p.symbol})
                      </div>
                    ))}
                  </div>
                )}
                <div className="break-all">Destination Contract: {pendingConfirm.contractAddress}</div>
                <div className="break-all">Signer: {pendingConfirm.signerAddress}</div>
                <div>Estimated Gas Fee: {pendingConfirm.estimatedFee}</div>
                <div className="break-all text-slate-500 dark:text-slate-400">RPC: {pendingConfirm.rpcUrl}</div>
              </div>

              {!liveTradingAllowed && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-amber-500/15 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                  <span>Owner Live-Trading Switch must be enabled before signing real txs.</span>
                  {onOpenLiveTradingSettings && (
                    <button
                      type="button"
                      onClick={onOpenLiveTradingSettings}
                      className="underline font-semibold"
                    >
                      Open Gate Settings
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setPendingConfirm(null)}
                  className="rounded border border-slate-300 bg-white px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting || !liveTradingAllowed}
                  onClick={() => void handleConfirmBuiltInWrapUnwrap()}
                  className="rounded bg-emerald-600 px-3.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-45"
                >
                  {submitting ? 'Signing...' : 'Confirm & Sign'}
                </button>
              </div>
            </div>
          )}

          {txProgress && (
            <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 font-mono text-[11px] text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200 break-all">
              {txProgress}
            </div>
          )}

          {feedback && (
            <div
              className={`rounded-md border px-3 py-2 text-xs space-y-1 ${
                feedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300'
              }`}
            >
              <div>{feedback.text}</div>
              {feedback.receiptDetails && (
                <div className="font-mono text-[11px] font-semibold">{feedback.receiptDetails}</div>
              )}
              {feedback.txHash && (
                <a
                  href={`${explorerBaseUrl}/tx/${feedback.txHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] underline"
                >
                  View transaction ({feedback.txHash.slice(0, 10)}...)
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}
        </form>

        <div className="lg:col-span-6 glass-panel rounded-xl overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3.5 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              On-Chain Basket Activity ({onChainHistory.length})
            </h3>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Real Wallet Txs Only
            </span>
          </div>
          {onChainHistory.length === 0 ? (
            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
              {isContractDeployed
                ? 'No on-chain wrap or unwrap transactions submitted from this browser yet.'
                : 'Wrapper not deployed yet. No simulated transactions are shown as on-chain.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {onChainHistory.map((item) => (
                <div key={item.id} className="px-5 py-3 text-xs space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span className="font-mono text-emerald-700 dark:text-emerald-400">
                      [On-Chain] {item.method}() · {item.amountFormatted} {item.assetSymbol}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Block #{item.blockNumber} · {item.timestamp}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 break-all">
                    Tx: {item.txHash}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
