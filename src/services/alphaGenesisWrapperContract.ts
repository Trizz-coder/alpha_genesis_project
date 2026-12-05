import {
  Contract,
  Interface,
  JsonRpcProvider,
  ZeroAddress,
  formatEther,
  formatUnits,
  isAddress,
  parseUnits,
} from 'ethers';
import AlphaGenesisWrapperBasketAbi from '../contract/AlphaGenesisWrapperBasket.abi.json';
import {
  DEFAULT_RPCS,
  previewUnwrapAgw,
  previewWrapAgw,
  readBasketState,
} from '../components/AlphaGenesisWalletSigning';

export const NATIVE_ASSET_ADDRESS = ZeroAddress;
export const MAINNET_WETH_ADDRESS = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
export const MAINNET_WBTC_ADDRESS = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599';
export const SEPOLIA_CHAIN_ID = 11155111;

const basketInterface = new Interface(AlphaGenesisWrapperBasketAbi);

export interface WrappableTokenPreset {
  id: 'ETH' | 'WBTC' | 'CUSTOM';
  label: string;
  symbol: string;
  address: string;
  defaultDecimals: number;
  isNative: boolean;
}

export const WRAPPABLE_ASSET_PRESETS: WrappableTokenPreset[] = [
  {
    id: 'ETH',
    label: 'Native ETH (address(0))',
    symbol: 'ETH',
    address: NATIVE_ASSET_ADDRESS,
    defaultDecimals: 18,
    isNative: true,
  },
  {
    id: 'WBTC',
    label: 'Wrapped Bitcoin (WBTC ERC-20)',
    symbol: 'WBTC',
    address: MAINNET_WBTC_ADDRESS,
    defaultDecimals: 8,
    isNative: false,
  },
  {
    id: 'CUSTOM',
    label: 'Custom ERC-20 Token Address',
    symbol: 'ERC20',
    address: '',
    defaultDecimals: 18,
    isNative: false,
  },
];

const ERC20_MINIMAL_ABI = [
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
];

export interface BasketAssetEntry {
  address: string;
  symbol: string;
  decimals: number;
  isNative: boolean;
  isTestToken: boolean;
  depositsEnabled: boolean;
  lockedRaw: string;
  lockedFormatted: string;
  priceUsdFormatted: string;
  valueUsdFormatted: string;
  compositionBps: number;
  oracleHealthy: boolean;
}

export interface OnChainVaultSnapshot {
  contractAddress: string;
  rpcUrl: string;
  chainIdNumber: number;
  isSepoliaTestnet: boolean;
  deployed: boolean;
  verifiedAt: string;
  agwDecimals: number;
  agwTotalSupplyRaw: string;
  agwTotalSupplyFormatted: string;
  userAgwBalanceRaw: string;
  userAgwBalanceFormatted: string;
  userAgwValueUsd: number;
  basketValueUsdRaw: string;
  basketValueUsdFormatted: string;
  navPerShareUsdRaw: string;
  navPerShareUsdFormatted: string;
  pricesStale: boolean;
  wrapFeeBps: number;
  unwrapFeeBps: number;
  treasuryAddress: string;
  paused: boolean;
  listedAssets: BasketAssetEntry[];
}

export interface WrapPreviewResult {
  sharesMintedFormatted: string;
  feeAmountFormatted: string;
  valueUsdFormatted: string;
}

export interface UnwrapPreviewPayout {
  assetAddress: string;
  symbol: string;
  decimals: number;
  isTestToken: boolean;
  amountFormatted: string;
  feeAmountFormatted: string;
}

export interface UnwrapPreviewResult {
  payouts: UnwrapPreviewPayout[];
}

export function isDeployedWrapperAddress(address: string): boolean {
  const trimmed = address.trim();
  if (!trimmed || !isAddress(trimmed)) return false;
  return trimmed.toLowerCase() !== ZeroAddress.toLowerCase();
}

export function extractEvmErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null) {
    const maybeErr = err as {
      data?: unknown;
      shortMessage?: unknown;
      reason?: unknown;
      message?: unknown;
      code?: unknown;
    };
    if (maybeErr.code === 4001 || maybeErr.code === 'ACTION_REJECTED') {
      return 'Signature cancelled by user.';
    }
    if (typeof maybeErr.data === 'string' && maybeErr.data.startsWith('0x') && maybeErr.data.length >= 10) {
      try {
        const parsed = basketInterface.parseError(maybeErr.data);
        if (parsed?.name) {
          if (parsed.name === 'EnforcedPause') return 'The basket vault is currently paused.';
          if (parsed.name === 'ERC20InsufficientBalance') return 'Insufficient AGW or token balance for this transaction.';
          if (parsed.name === 'ERC20InsufficientAllowance') return 'Token allowance is lower than the wrap amount.';
          if (parsed.name === 'SafeERC20FailedOperation') return 'ERC-20 token transfer or approval failed.';
          return `Contract reverted: ${parsed.name}`;
        }
      } catch {
        // ignore unknown error selector
      }
    }
    if (typeof maybeErr.reason === 'string' && maybeErr.reason.trim()) {
      return maybeErr.reason.trim();
    }
    if (typeof maybeErr.shortMessage === 'string' && maybeErr.shortMessage.trim()) {
      return maybeErr.shortMessage.trim();
    }
    if (typeof maybeErr.message === 'string' && maybeErr.message.trim()) {
      return maybeErr.message.trim();
    }
  }
  return fallback;
}

async function resolveAssetMeta(
  provider: JsonRpcProvider,
  assetAddress: string,
  isSepoliaTestnet: boolean,
  fallbackDecimals = 18
): Promise<{ symbol: string; decimals: number; isNative: boolean; isTestToken: boolean }> {
  if (assetAddress.toLowerCase() === ZeroAddress.toLowerCase()) {
    return { symbol: 'ETH', decimals: 18, isNative: true, isTestToken: false };
  }
  const preset = WRAPPABLE_ASSET_PRESETS.find(
    (p) => p.address && p.address.toLowerCase() === assetAddress.toLowerCase()
  );
  const erc20 = new Contract(assetAddress, ERC20_MINIMAL_ABI, provider);
  const [sym, dec] = await Promise.all([
    (erc20.symbol() as Promise<string>).catch(() => preset?.symbol || 'ERC20'),
    (erc20.decimals() as Promise<bigint | number>).catch(() => preset?.defaultDecimals ?? fallbackDecimals),
  ]);
  const symbol = sym || preset?.symbol || 'ERC20';
  return {
    symbol,
    decimals: Number(dec) || preset?.defaultDecimals || fallbackDecimals,
    isNative: false,
    isTestToken: isSepoliaTestnet,
  };
}

export async function readAlphaGenesisWrapperVault(params: {
  contractAddress: string;
  walletAddress: string | null;
  rpcUrl?: string;
}): Promise<OnChainVaultSnapshot> {
  const rpcUrl = (params.rpcUrl || DEFAULT_RPCS.sepolia).trim();
  const cleanContract = params.contractAddress.trim();
  const provider = new JsonRpcProvider(rpcUrl);
  const network = await provider.getNetwork();
  const chainIdNumber = Number(network.chainId);
  const isSepoliaTestnet = chainIdNumber === SEPOLIA_CHAIN_ID;

  if (!isDeployedWrapperAddress(cleanContract)) {
    return {
      contractAddress: cleanContract,
      rpcUrl,
      chainIdNumber,
      isSepoliaTestnet,
      deployed: false,
      verifiedAt: new Date().toISOString(),
      agwDecimals: 18,
      agwTotalSupplyRaw: '0',
      agwTotalSupplyFormatted: '0',
      userAgwBalanceRaw: '0',
      userAgwBalanceFormatted: '0',
      userAgwValueUsd: 0,
      basketValueUsdRaw: '0',
      basketValueUsdFormatted: '0',
      navPerShareUsdRaw: '0',
      navPerShareUsdFormatted: '0',
      pricesStale: false,
      wrapFeeBps: 0,
      unwrapFeeBps: 0,
      treasuryAddress: ZeroAddress,
      paused: false,
      listedAssets: [],
    };
  }

  const userAddress = params.walletAddress && isAddress(params.walletAddress)
    ? params.walletAddress
    : ZeroAddress;

  const basket = await readBasketState({
    rpcUrl,
    wrapperAddress: cleanContract,
    userAddress,
  });

  if (!basket.deployed) {
    return {
      contractAddress: cleanContract,
      rpcUrl,
      chainIdNumber,
      isSepoliaTestnet,
      deployed: false,
      verifiedAt: new Date().toISOString(),
      agwDecimals: 18,
      agwTotalSupplyRaw: '0',
      agwTotalSupplyFormatted: '0',
      userAgwBalanceRaw: '0',
      userAgwBalanceFormatted: '0',
      userAgwValueUsd: 0,
      basketValueUsdRaw: '0',
      basketValueUsdFormatted: '0',
      navPerShareUsdRaw: '0',
      navPerShareUsdFormatted: '0',
      pricesStale: false,
      wrapFeeBps: 0,
      unwrapFeeBps: 0,
      treasuryAddress: ZeroAddress,
      paused: false,
      listedAssets: [],
    };
  }

  const wrapper = new Contract(cleanContract, AlphaGenesisWrapperBasketAbi, provider);
  const [agwDecimalsRaw, treasuryAddr] = await Promise.all([
    (wrapper.decimals() as Promise<bigint>).catch(() => 18n),
    (wrapper.treasury() as Promise<string>).catch(() => ZeroAddress),
  ]);
  const agwDecimals = Number(agwDecimalsRaw) || 18;

  const listedAssets: BasketAssetEntry[] = await Promise.all(
    basket.assets.map(async (item) => {
      const meta = await resolveAssetMeta(provider, item.asset, isSepoliaTestnet, item.decimals);
      const dec = item.decimals || meta.decimals;
      const oracleHealthy = item.priceUsd18 > 0n;
      const scale = 10n ** BigInt(dec);
      const valueUsdWei = oracleHealthy ? (item.lockedWei * item.priceUsd18) / scale : 0n;
      return {
        address: item.asset,
        symbol: meta.symbol,
        decimals: dec,
        isNative: meta.isNative,
        isTestToken: meta.isTestToken,
        depositsEnabled: item.depositsEnabled,
        lockedRaw: item.lockedWei.toString(),
        lockedFormatted: formatUnits(item.lockedWei, dec),
        priceUsdFormatted: formatUnits(item.priceUsd18, 18),
        valueUsdFormatted: formatUnits(valueUsdWei, 18),
        compositionBps: Number(item.compositionBps) || 0,
        oracleHealthy,
      };
    })
  );

  const agwTotalSupplyFormatted = formatUnits(basket.totalSupplyWei, agwDecimals);
  const userAgwBalanceFormatted = formatUnits(basket.agwBalanceWei, agwDecimals);
  const navPerShareUsdFormatted = formatUnits(basket.navPerShareUsd18, 18);
  const userAgwValueUsd = basket.pricesStale
    ? 0
    : (Number(userAgwBalanceFormatted) || 0) * (Number(navPerShareUsdFormatted) || 0);

  return {
    contractAddress: cleanContract,
    rpcUrl,
    chainIdNumber,
    isSepoliaTestnet,
    deployed: true,
    verifiedAt: new Date().toISOString(),
    agwDecimals,
    agwTotalSupplyRaw: basket.totalSupplyWei.toString(),
    agwTotalSupplyFormatted,
    userAgwBalanceRaw: basket.agwBalanceWei.toString(),
    userAgwBalanceFormatted,
    userAgwValueUsd,
    basketValueUsdRaw: basket.basketValueUsd18.toString(),
    basketValueUsdFormatted: formatUnits(basket.basketValueUsd18, 18),
    navPerShareUsdRaw: basket.navPerShareUsd18.toString(),
    navPerShareUsdFormatted,
    pricesStale: basket.pricesStale,
    wrapFeeBps: Number(basket.wrapFeeBps),
    unwrapFeeBps: Number(basket.unwrapFeeBps),
    treasuryAddress: treasuryAddr,
    paused: basket.paused,
    listedAssets,
  };
}

export async function readSelectedWalletAssetBalance(params: {
  rpcUrl: string;
  walletAddress: string | null;
  assetAddress: string;
  fallbackSymbol: string;
  fallbackDecimals: number;
}): Promise<{ symbol: string; decimals: number; balanceFormatted: string }> {
  const cleanAsset = params.assetAddress.trim() || ZeroAddress;
  const isNative = cleanAsset.toLowerCase() === ZeroAddress.toLowerCase();
  if (!isNative && !isAddress(cleanAsset)) {
    return {
      symbol: params.fallbackSymbol,
      decimals: params.fallbackDecimals,
      balanceFormatted: '0',
    };
  }
  const provider = new JsonRpcProvider(params.rpcUrl);
  const hasWallet = Boolean(params.walletAddress && isAddress(params.walletAddress));
  if (isNative) {
    const bal = hasWallet ? await provider.getBalance(params.walletAddress!).catch(() => 0n) : 0n;
    return {
      symbol: 'ETH',
      decimals: 18,
      balanceFormatted: formatEther(bal),
    };
  }
  const erc20 = new Contract(cleanAsset, ERC20_MINIMAL_ABI, provider);
  const [sym, dec, bal] = await Promise.all([
    (erc20.symbol() as Promise<string>).catch(() => params.fallbackSymbol),
    (erc20.decimals() as Promise<bigint | number>).catch(() => params.fallbackDecimals),
    hasWallet ? (erc20.balanceOf(params.walletAddress!) as Promise<bigint>).catch(() => 0n) : Promise.resolve(0n),
  ]);
  const decimals = Number(dec) || params.fallbackDecimals;
  return {
    symbol: sym || params.fallbackSymbol,
    decimals,
    balanceFormatted: formatUnits(bal, decimals),
  };
}

export async function fetchPreviewWrap(params: {
  rpcUrl: string;
  contractAddress: string;
  assetAddress: string;
  assetDecimals: number;
  amount: string;
}): Promise<WrapPreviewResult> {
  const amountWei = parseUnits(params.amount, params.assetDecimals);
  const { sharesMinted, feeAmount, valueUsd18 } = await previewWrapAgw({
    rpcUrl: params.rpcUrl,
    wrapperAddress: params.contractAddress,
    assetAddress: params.assetAddress,
    amountWei,
  });
  return {
    sharesMintedFormatted: formatUnits(sharesMinted, 18),
    feeAmountFormatted: formatUnits(feeAmount, params.assetDecimals),
    valueUsdFormatted: formatUnits(valueUsd18, 18),
  };
}

export async function fetchPreviewUnwrap(params: {
  rpcUrl: string;
  contractAddress: string;
  amountAgw: string;
  isSepoliaTestnet: boolean;
  knownAssets?: Array<{ address: string; symbol: string; decimals: number; isTestToken: boolean }>;
}): Promise<UnwrapPreviewResult> {
  const provider = new JsonRpcProvider(params.rpcUrl);
  const sharesWei = parseUnits(params.amountAgw, 18);
  const { assets, amounts, feeAmounts } = await previewUnwrapAgw({
    rpcUrl: params.rpcUrl,
    wrapperAddress: params.contractAddress,
    sharesWei,
  });

  const knownMap = new Map(
    (params.knownAssets || []).map((a) => [a.address.toLowerCase(), a])
  );

  const payouts: UnwrapPreviewPayout[] = await Promise.all(
    assets.map(async (addr, idx) => {
      const known = knownMap.get(addr.toLowerCase());
      const meta = known || (await resolveAssetMeta(provider, addr, params.isSepoliaTestnet));
      return {
        assetAddress: addr,
        symbol: meta.symbol,
        decimals: meta.decimals,
        isTestToken: meta.isTestToken,
        amountFormatted: formatUnits(amounts[idx] ?? 0n, meta.decimals),
        feeAmountFormatted: formatUnits(feeAmounts[idx] ?? 0n, meta.decimals),
      };
    })
  );

  return { payouts };
}

export async function estimatePublicEvmFee(params: {
  rpcUrl: string;
  gasUnits?: bigint;
}): Promise<string> {
  const gasUnits = params.gasUnits ?? 140_000n;
  try {
    const provider = new JsonRpcProvider(params.rpcUrl);
    const feeData = await provider.getFeeData();
    const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice ?? 15_000_000_000n;
    const feeWei = gasUnits * gasPrice;
    const eth = Number(formatEther(feeWei));
    return `~${eth.toFixed(6)} ETH (${gasUnits.toLocaleString('en-US')} gas)`;
  } catch {
    const fallbackWei = gasUnits * 15_000_000_000n;
    return `~${Number(formatEther(fallbackWei)).toFixed(6)} ETH (est.)`;
  }
}

export async function fetchPublicTxReceiptSummary(params: {
  rpcUrl: string;
  txHash: string;
}): Promise<{ blockNumber: number; chainId: number }> {
  try {
    const provider = new JsonRpcProvider(params.rpcUrl);
    const [receipt, net] = await Promise.all([
      provider.getTransactionReceipt(params.txHash),
      provider.getNetwork(),
    ]);
    return {
      blockNumber: Number(receipt?.blockNumber ?? 0),
      chainId: Number(net.chainId),
    };
  } catch {
    return { blockNumber: 0, chainId: 1 };
  }
}
