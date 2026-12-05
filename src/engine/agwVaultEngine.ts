import { CryptoAppState } from './cryptoPlatformSimulator';

export interface AgwVaultAction {
  id: string;
  timestamp: string;
  mode: 'Paper';
  action: 'WRAP' | 'UNWRAP';
  collateralAsset: 'BTC' | 'ETH';
  collateralAmount: number;
  agwAmount: number;
  feeUsd: number;
  navPerAgwUsd: number;
  note: string;
}

export interface OnChainVaultTxRecord {
  id: string;
  txHash: string;
  approveTxHash?: string;
  blockNumber: number;
  chainId: number;
  timestamp: string;
  action: 'WRAP' | 'UNWRAP';
  method: 'wrapNative' | 'wrapERC20' | 'unwrap';
  assetSymbol: string;
  assetAddress: string;
  amountFormatted: string;
  walletAddress: string;
  contractAddress: string;
}

export interface AgwVaultState {
  lockedBtc: number;
  lockedEth: number;
  agwSupply: number;
  wrapFeeBps: number;
  verifiedRealReserves: boolean;
  btcCustodyAddress: string;
  ethCustodyAddress: string;
  wrapperContractAddress: string;
  history: AgwVaultAction[];
  onChainHistory: OnChainVaultTxRecord[];
}

const STORAGE_KEY = 'alpha_genesis_agw_vault_v1';

const LEGACY_PLACEHOLDER_BTC = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
const LEGACY_PLACEHOLDER_ETH = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

export function isValidBtcAddress(address: string): boolean {
  const trimmed = address.trim();
  if (!trimmed) return false;
  // Bech32 / Bech32m (bc1q..., bc1p...) or Base58 P2PKH/P2SH (1..., 3...)
  return /^(bc1[ac-hj-np-z02-9]{25,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(trimmed);
}

export function isValidEthAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address.trim());
}

export function createInitialAgwVaultState(): AgwVaultState {
  return {
    lockedBtc: 0,
    lockedEth: 0,
    agwSupply: 2.25,
    wrapFeeBps: 15, // 0.15%
    verifiedRealReserves: false,
    btcCustodyAddress: '',
    ethCustodyAddress: '',
    wrapperContractAddress: '',
    history: [],
    onChainHistory: [],
  };
}

export function loadAgwVaultState(): AgwVaultState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialAgwVaultState();
    const parsed = JSON.parse(raw) as Partial<AgwVaultState>;
    const fallback = createInitialAgwVaultState();
    const savedBtc =
      typeof parsed.btcCustodyAddress === 'string' &&
      parsed.btcCustodyAddress.trim() !== LEGACY_PLACEHOLDER_BTC &&
      isValidBtcAddress(parsed.btcCustodyAddress)
        ? parsed.btcCustodyAddress.trim()
        : '';
    const savedEth =
      typeof parsed.ethCustodyAddress === 'string' &&
      parsed.ethCustodyAddress.trim() !== LEGACY_PLACEHOLDER_ETH &&
      isValidEthAddress(parsed.ethCustodyAddress)
        ? parsed.ethCustodyAddress.trim()
        : '';
    const savedWrapper =
      typeof parsed.wrapperContractAddress === 'string' &&
      parsed.wrapperContractAddress.trim() !== LEGACY_PLACEHOLDER_ETH &&
      isValidEthAddress(parsed.wrapperContractAddress)
        ? parsed.wrapperContractAddress.trim()
        : '';
    return {
      lockedBtc: typeof parsed.lockedBtc === 'number' ? parsed.lockedBtc : fallback.lockedBtc,
      lockedEth: typeof parsed.lockedEth === 'number' ? parsed.lockedEth : fallback.lockedEth,
      agwSupply: typeof parsed.agwSupply === 'number' ? parsed.agwSupply : fallback.agwSupply,
      wrapFeeBps: typeof parsed.wrapFeeBps === 'number' ? parsed.wrapFeeBps : fallback.wrapFeeBps,
      verifiedRealReserves: false,
      btcCustodyAddress: savedBtc,
      ethCustodyAddress: savedEth,
      wrapperContractAddress: savedWrapper,
      history: Array.isArray(parsed.history) ? parsed.history : [],
      onChainHistory: Array.isArray(parsed.onChainHistory) ? parsed.onChainHistory : [],
    };
  } catch {
    return createInitialAgwVaultState();
  }
}

export function saveAgwVaultState(state: AgwVaultState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function resetAgwVaultState(): AgwVaultState {
  const fresh = createInitialAgwVaultState();
  saveAgwVaultState(fresh);
  return fresh;
}

export function computeAgwVaultMath(
  vault: AgwVaultState,
  btcUsd: number,
  ethUsd: number
): {
  btcValueUsd: number;
  ethValueUsd: number;
  totalLockedUsd: number;
  agwSupply: number;
  impliedNavUsd: number;
  backingActive: boolean;
} {
  const btcValueUsd = vault.lockedBtc * btcUsd;
  const ethValueUsd = vault.lockedEth * ethUsd;
  const totalLockedUsd = btcValueUsd + ethValueUsd;
  const backingActive = vault.lockedBtc > 0 || vault.lockedEth > 0;
  const impliedNavUsd =
    backingActive && vault.agwSupply > 0 ? totalLockedUsd / vault.agwSupply : ethUsd;

  return {
    btcValueUsd,
    ethValueUsd,
    totalLockedUsd,
    agwSupply: vault.agwSupply,
    impliedNavUsd,
    backingActive,
  };
}

export function quotePaperWrap(params: {
  asset: 'BTC' | 'ETH';
  amount: number;
  btcUsd: number;
  ethUsd: number;
  vault: AgwVaultState;
}): {
  grossUsd: number;
  feeUsd: number;
  netUsd: number;
  agwMinted: number;
  navPerAgw: number;
} {
  const { asset, amount, btcUsd, ethUsd, vault } = params;
  const unitPrice = asset === 'BTC' ? btcUsd : ethUsd;
  const math = computeAgwVaultMath(vault, btcUsd, ethUsd);
  const navPerAgw = math.impliedNavUsd > 0 ? math.impliedNavUsd : ethUsd;

  if (!(amount > 0) || !(unitPrice > 0) || !(navPerAgw > 0)) {
    return { grossUsd: 0, feeUsd: 0, netUsd: 0, agwMinted: 0, navPerAgw };
  }

  const grossUsd = amount * unitPrice;
  const feeUsd = grossUsd * (vault.wrapFeeBps / 10000);
  const netUsd = Math.max(0, grossUsd - feeUsd);
  const agwMinted = netUsd / navPerAgw;

  return { grossUsd, feeUsd, netUsd, agwMinted, navPerAgw };
}

export function quotePaperUnwrap(params: {
  targetAsset: 'BTC' | 'ETH';
  agwAmount: number;
  btcUsd: number;
  ethUsd: number;
  vault: AgwVaultState;
}): {
  grossUsd: number;
  feeUsd: number;
  netUsd: number;
  assetUnlocked: number;
  availableVaultAsset: number;
  exceedsLockedVault: boolean;
  navPerAgw: number;
} {
  const { targetAsset, agwAmount, btcUsd, ethUsd, vault } = params;
  const unitPrice = targetAsset === 'BTC' ? btcUsd : ethUsd;
  const math = computeAgwVaultMath(vault, btcUsd, ethUsd);
  const navPerAgw = math.impliedNavUsd > 0 ? math.impliedNavUsd : ethUsd;
  const availableVaultAsset = targetAsset === 'BTC' ? vault.lockedBtc : vault.lockedEth;

  if (!(agwAmount > 0) || !(unitPrice > 0) || !(navPerAgw > 0)) {
    return {
      grossUsd: 0,
      feeUsd: 0,
      netUsd: 0,
      assetUnlocked: 0,
      availableVaultAsset,
      exceedsLockedVault: false,
      navPerAgw,
    };
  }

  const grossUsd = agwAmount * navPerAgw;
  const feeUsd = grossUsd * (vault.wrapFeeBps / 10000);
  const netUsd = Math.max(0, grossUsd - feeUsd);
  const assetUnlocked = netUsd / unitPrice;

  return {
    grossUsd,
    feeUsd,
    netUsd,
    assetUnlocked,
    availableVaultAsset,
    exceedsLockedVault: assetUnlocked > availableVaultAsset,
    navPerAgw,
  };
}

export function executePaperWrap(params: {
  asset: 'BTC' | 'ETH';
  amount: number;
  btcUsd: number;
  ethUsd: number;
  vault: AgwVaultState;
  cryptoState: CryptoAppState;
}): {
  ok: boolean;
  message: string;
  vaultNext: AgwVaultState;
  cryptoNext: CryptoAppState;
} {
  const { asset, amount, btcUsd, ethUsd, vault, cryptoState } = params;
  if (!(amount > 0)) {
    return { ok: false, message: 'Enter a positive collateral amount to wrap.', vaultNext: vault, cryptoNext: cryptoState };
  }
  if ((cryptoState.balances[asset] || 0) < amount) {
    return { ok: false, message: `Insufficient demo ${asset} balance to lock in paper vault.`, vaultNext: vault, cryptoNext: cryptoState };
  }

  const quote = quotePaperWrap({ asset, amount, btcUsd, ethUsd, vault });
  if (!(quote.agwMinted > 0)) {
    return { ok: false, message: 'Quote returned zero AGW.', vaultNext: vault, cryptoNext: cryptoState };
  }

  const cryptoNext: CryptoAppState = JSON.parse(JSON.stringify(cryptoState));
  cryptoNext.balances[asset] = Number((cryptoNext.balances[asset] - amount).toFixed(6));
  cryptoNext.balances.AGW = Number(((cryptoNext.balances.AGW || 0) + quote.agwMinted).toFixed(6));
  cryptoNext.activity = [
    {
      id: `agw-wrap-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      category: 'Bridge',
      chain: 'Interledger ILP',
      summary: `Paper wrap: locked ${amount.toFixed(4)} ${asset} -> minted ${quote.agwMinted.toFixed(4)} AGW`,
      feeLabel: `$${quote.feeUsd.toFixed(2)} Paper fee`,
      txHash: `paper-wrap-${Date.now().toString(16)}`,
    },
    ...cryptoNext.activity,
  ];

  const vaultNext: AgwVaultState = {
    ...vault,
    lockedBtc: asset === 'BTC' ? Number((vault.lockedBtc + amount).toFixed(6)) : vault.lockedBtc,
    lockedEth: asset === 'ETH' ? Number((vault.lockedEth + amount).toFixed(6)) : vault.lockedEth,
    agwSupply: Number((vault.agwSupply + quote.agwMinted).toFixed(6)),
    history: [
      {
        id: `vw-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        mode: 'Paper',
        action: 'WRAP',
        collateralAsset: asset,
        collateralAmount: amount,
        agwAmount: Number(quote.agwMinted.toFixed(6)),
        feeUsd: Number(quote.feeUsd.toFixed(2)),
        navPerAgwUsd: Number(quote.navPerAgw.toFixed(2)),
        note: `Paper wrap: locked ${amount.toFixed(4)} ${asset} in simulated vault to mint ${quote.agwMinted.toFixed(4)} AGW`,
      },
      ...vault.history,
    ],
  };

  return {
    ok: true,
    message: `Paper trade: locked ${amount.toFixed(4)} ${asset} in simulated vault and minted ${quote.agwMinted.toFixed(4)} AGW.`,
    vaultNext,
    cryptoNext,
  };
}

export function executePaperUnwrap(params: {
  targetAsset: 'BTC' | 'ETH';
  agwAmount: number;
  btcUsd: number;
  ethUsd: number;
  vault: AgwVaultState;
  cryptoState: CryptoAppState;
}): {
  ok: boolean;
  message: string;
  vaultNext: AgwVaultState;
  cryptoNext: CryptoAppState;
} {
  const { targetAsset, agwAmount, btcUsd, ethUsd, vault, cryptoState } = params;
  if (!(agwAmount > 0)) {
    return { ok: false, message: 'Enter a positive AGW amount to burn.', vaultNext: vault, cryptoNext: cryptoState };
  }
  if ((cryptoState.balances.AGW || 0) < agwAmount) {
    return { ok: false, message: 'Insufficient demo AGW balance to burn.', vaultNext: vault, cryptoNext: cryptoState };
  }

  const quote = quotePaperUnwrap({ targetAsset, agwAmount, btcUsd, ethUsd, vault });
  if (quote.exceedsLockedVault) {
    return {
      ok: false,
      message: `Cannot unlock ${quote.assetUnlocked.toFixed(4)} ${targetAsset} because only ${quote.availableVaultAsset.toFixed(4)} ${targetAsset} is locked in the paper vault. Wrap ${targetAsset} first.`,
      vaultNext: vault,
      cryptoNext: cryptoState,
    };
  }

  const cryptoNext: CryptoAppState = JSON.parse(JSON.stringify(cryptoState));
  cryptoNext.balances.AGW = Number((cryptoNext.balances.AGW - agwAmount).toFixed(6));
  cryptoNext.balances[targetAsset] = Number(
    ((cryptoNext.balances[targetAsset] || 0) + quote.assetUnlocked).toFixed(6)
  );
  cryptoNext.activity = [
    {
      id: `agw-unwrap-${Date.now()}`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      category: 'Bridge',
      chain: 'Interledger ILP',
      summary: `Paper unwrap: burned ${agwAmount.toFixed(4)} AGW -> unlocked ${quote.assetUnlocked.toFixed(4)} ${targetAsset}`,
      feeLabel: `$${quote.feeUsd.toFixed(2)} Paper fee`,
      txHash: `paper-unwrap-${Date.now().toString(16)}`,
    },
    ...cryptoNext.activity,
  ];

  const vaultNext: AgwVaultState = {
    ...vault,
    lockedBtc:
      targetAsset === 'BTC'
        ? Number(Math.max(0, vault.lockedBtc - quote.assetUnlocked).toFixed(6))
        : vault.lockedBtc,
    lockedEth:
      targetAsset === 'ETH'
        ? Number(Math.max(0, vault.lockedEth - quote.assetUnlocked).toFixed(6))
        : vault.lockedEth,
    agwSupply: Number(Math.max(0, vault.agwSupply - agwAmount).toFixed(6)),
    history: [
      {
        id: `vu-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        mode: 'Paper',
        action: 'UNWRAP',
        collateralAsset: targetAsset,
        collateralAmount: Number(quote.assetUnlocked.toFixed(6)),
        agwAmount,
        feeUsd: Number(quote.feeUsd.toFixed(2)),
        navPerAgwUsd: Number(quote.navPerAgw.toFixed(2)),
        note: `Paper unwrap: burned ${agwAmount.toFixed(4)} AGW to release ${quote.assetUnlocked.toFixed(4)} ${targetAsset} from simulated vault`,
      },
      ...vault.history,
    ],
  };

  return {
    ok: true,
    message: `Paper trade: burned ${agwAmount.toFixed(4)} AGW and unlocked ${quote.assetUnlocked.toFixed(4)} ${targetAsset} from the simulated vault.`,
    vaultNext,
    cryptoNext,
  };
}
