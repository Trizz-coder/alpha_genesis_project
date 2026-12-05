export type CryptoSymbol = 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM' | 'USDC' | 'AGW';
export type ChainNetwork =
  | 'Bitcoin UTXO'
  | 'Ethereum EVM'
  | 'Solana SVM'
  | 'Polkadot Substrate'
  | 'Cosmos IBC'
  | 'Interledger ILP';

export interface MarketAsset {
  symbol: CryptoSymbol;
  name: string;
  priceUsd: number;
  change24h: number;
  marketCapUsd: number;
  volume24hUsd: number;
  chain: string;
}

export interface AmmPool {
  id: string;
  tokenA: CryptoSymbol;
  tokenB: CryptoSymbol;
  reserveA: number;
  reserveB: number;
  feePct: number; // 0.30%
  lpSharesTotal: number;
  userLpShares: number;
  volume24hUsd: number;
}

export interface StakingPosition {
  symbol: CryptoSymbol;
  chain: ChainNetwork;
  validator: string;
  aprPct: number;
  stakedAmount: number;
  pendingRewards: number;
  unbondingPeriodDays: number;
}

export interface LendingCollateral {
  symbol: CryptoSymbol;
  supplied: number;
  ltvMaxPct: number;
  liquidationThresholdPct: number;
  supplyAprPct: number;
}

export interface LendingDebt {
  symbol: 'USDC' | 'AGW';
  borrowed: number;
  borrowAprPct: number;
}

export interface GovernanceProposal {
  id: string;
  title: string;
  chain: ChainNetwork;
  proposer: string;
  status: 'Active' | 'Passed' | 'Queued';
  endsIn: string;
  ayeVotes: number;
  nayVotes: number;
  abstainVotes: number;
  userVote?: 'Aye' | 'Nay' | 'Abstain';
}

export interface DeployedAssetToken {
  id: string;
  kind: 'Fungible Token' | 'NFT Collection';
  name: string;
  symbol: string;
  chain: ChainNetwork;
  standard: string;
  supplyOrEditions: string;
  contractOrId: string;
  createdAt: string;
}

export interface CryptoAppActivity {
  id: string;
  timestamp: string;
  category:
    | 'Swap'
    | 'Send'
    | 'Bridge'
    | 'Stake'
    | 'Lending'
    | 'Governance'
    | 'Fiat Ramp'
    | 'Deploy'
    | 'Import';
  chain: ChainNetwork;
  summary: string;
  feeLabel: string;
  txHash: string;
}

export const ASSET_NOTE_MAX_LENGTH = 280;

export interface CryptoAppState {
  balances: Record<CryptoSymbol, number>;
  assetNotes: Partial<Record<CryptoSymbol, string>>;
  fiatUsdBalance: number;
  pools: AmmPool[];
  staking: StakingPosition[];
  collateral: LendingCollateral[];
  debt: LendingDebt[];
  proposals: GovernanceProposal[];
  deployedAssets: DeployedAssetToken[];
  activity: CryptoAppActivity[];
}

const STORAGE_KEY = 'alpha_genesis_crypto_app_v1';

function randomTxHash(prefix = '0x'): string {
  const arr = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return (
    prefix +
    Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  );
}

function nowTs(): string {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

export function createInitialCryptoAppState(): CryptoAppState {
  return {
    balances: {
      BTC: 0.45,
      ETH: 4.8,
      SOL: 26.5,
      DOT: 420.0,
      ATOM: 185.0,
      USDC: 12500.0,
      AGW: 2.25,
    },
    assetNotes: {},
    fiatUsdBalance: 25000.0,
    pools: [
      {
        id: 'ETH-USDC',
        tokenA: 'ETH',
        tokenB: 'USDC',
        reserveA: 125.0,
        reserveB: 417500.0,
        feePct: 0.3,
        lpSharesTotal: 7224.0,
        userLpShares: 120.0,
        volume24hUsd: 1482000,
      },
      {
        id: 'BTC-ETH',
        tokenA: 'BTC',
        tokenB: 'ETH',
        reserveA: 14.0,
        reserveB: 395.0,
        feePct: 0.3,
        lpSharesTotal: 74.36,
        userLpShares: 0,
        volume24hUsd: 924000,
      },
      {
        id: 'DOT-USDC',
        tokenA: 'DOT',
        tokenB: 'USDC',
        reserveA: 45000.0,
        reserveB: 389250.0,
        feePct: 0.3,
        lpSharesTotal: 132349.0,
        userLpShares: 0,
        volume24hUsd: 412000,
      },
      {
        id: 'SOL-USDC',
        tokenA: 'SOL',
        tokenB: 'USDC',
        reserveA: 2400.0,
        reserveB: 524400.0,
        feePct: 0.3,
        lpSharesTotal: 35476.0,
        userLpShares: 0,
        volume24hUsd: 865000,
      },
      {
        id: 'AGW-ETH',
        tokenA: 'AGW',
        tokenB: 'ETH',
        reserveA: 160.0,
        reserveB: 160.0,
        feePct: 0.05,
        lpSharesTotal: 160.0,
        userLpShares: 10.0,
        volume24hUsd: 298000,
      },
    ],
    staking: [
      {
        symbol: 'ETH',
        chain: 'Ethereum EVM',
        validator: 'AlphaGenesis Lido/Eigen Validator #01',
        aprPct: 3.85,
        stakedAmount: 2.0,
        pendingRewards: 0.0142,
        unbondingPeriodDays: 7,
      },
      {
        symbol: 'DOT',
        chain: 'Polkadot Substrate',
        validator: 'Polkadot Relay Validator · Parity-04',
        aprPct: 11.4,
        stakedAmount: 250.0,
        pendingRewards: 4.82,
        unbondingPeriodDays: 28,
      },
      {
        symbol: 'SOL',
        chain: 'Solana SVM',
        validator: 'Helius/Jito MEV Validator',
        aprPct: 6.75,
        stakedAmount: 15.0,
        pendingRewards: 0.195,
        unbondingPeriodDays: 3,
      },
      {
        symbol: 'ATOM',
        chain: 'Cosmos IBC',
        validator: 'Cosmos Hub Sentinel Validator',
        aprPct: 14.2,
        stakedAmount: 100.0,
        pendingRewards: 2.31,
        unbondingPeriodDays: 21,
      },
      {
        symbol: 'AGW',
        chain: 'Interledger ILP',
        validator: 'ILP Connector Liquidity Bond',
        aprPct: 8.5,
        stakedAmount: 1.5,
        pendingRewards: 0.032,
        unbondingPeriodDays: 1,
      },
    ],
    collateral: [
      {
        symbol: 'ETH',
        supplied: 2.0,
        ltvMaxPct: 80,
        liquidationThresholdPct: 85,
        supplyAprPct: 2.1,
      },
      {
        symbol: 'BTC',
        supplied: 0.15,
        ltvMaxPct: 75,
        liquidationThresholdPct: 80,
        supplyAprPct: 1.4,
      },
    ],
    debt: [
      {
        symbol: 'USDC',
        borrowed: 4200,
        borrowAprPct: 4.65,
      },
    ],
    proposals: [
      {
        id: 'AGP-14',
        title: 'Increase ILP Route #101 Hourly Flow Breaker from 100 to 250 wBTC',
        chain: 'Polkadot Substrate',
        proposer: '5Grwva...HGKutQY',
        status: 'Active',
        endsIn: '3d 14h',
        ayeVotes: 184200,
        nayVotes: 14800,
        abstainVotes: 9200,
      },
      {
        id: 'AGP-15',
        title: 'Enable Base & Arbitrum L2 Cross-Domain AGW Bridge Settlement',
        chain: 'Ethereum EVM',
        proposer: '0xf39F...2266',
        status: 'Active',
        endsIn: '5d 06h',
        ayeVotes: 241500,
        nayVotes: 8400,
        abstainVotes: 12100,
      },
      {
        id: 'AGP-16',
        title: 'Reduce AGW/ETH AMM Stable-Peg Swap Fee from 5 bps to 2 bps',
        chain: 'Interledger ILP',
        proposer: '5FHneW...694ty',
        status: 'Queued',
        endsIn: '6d 22h',
        ayeVotes: 96400,
        nayVotes: 11200,
        abstainVotes: 4800,
      },
    ],
    deployedAssets: [
      {
        id: 'asset-boot-1',
        kind: 'Fungible Token',
        name: 'Alpha Genesis Wrapped',
        symbol: 'AGW',
        chain: 'Ethereum EVM',
        standard: 'ERC-20 (OpenZeppelin v5)',
        supplyOrEditions: '1:1 Reserve Backed',
        contractOrId: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
        createdAt: 'Genesis',
      },
      {
        id: 'asset-boot-2',
        kind: 'NFT Collection',
        name: 'Genesis Parachain Validator Pass',
        symbol: 'AGVP',
        chain: 'Polkadot Substrate',
        standard: 'pallet-nfts / XCM Transferable',
        supplyOrEditions: '1,000 Editions',
        contractOrId: 'Collection #42 · AssetHub',
        createdAt: 'Genesis',
      },
    ],
    activity: [
      {
        id: 'act-init-1',
        timestamp: '09:00:00',
        category: 'Stake',
        chain: 'Polkadot Substrate',
        summary: 'Bonded 250 DOT to Parity-04 Relay Validator (11.4% APR)',
        feeLabel: '0.015 DOT',
        txHash: '0x8b4c9e12a0f44d91a2c38f70e41b6d11',
      },
      {
        id: 'act-init-2',
        timestamp: '09:02:14',
        category: 'Lending',
        chain: 'Ethereum EVM',
        summary: 'Supplied 2.00 ETH collateral and borrowed 4,200 USDC',
        feeLabel: '0.0021 ETH',
        txHash: '0x3a91c0d47f22e9118c44a10f92b37d08',
      },
    ],
  };
}

export function sanitizeAssetNotes(raw: unknown): Partial<Record<CryptoSymbol, string>> {
  const out: Partial<Record<CryptoSymbol, string>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const sym of SUPPORTED_CRYPTO_SYMBOLS) {
    const val = (raw as Record<string, unknown>)[sym];
    if (typeof val === 'string') {
      const trimmed = val.trim().slice(0, ASSET_NOTE_MAX_LENGTH);
      if (trimmed.length > 0) {
        out[sym] = trimmed;
      }
    }
  }
  return out;
}

export function loadCryptoAppState(): CryptoAppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialCryptoAppState();
    const parsed = JSON.parse(raw) as Partial<CryptoAppState>;
    if (!parsed || !parsed.balances || !parsed.pools) return createInitialCryptoAppState();
    const fallback = createInitialCryptoAppState();
    return {
      balances: { ...fallback.balances, ...parsed.balances },
      assetNotes: sanitizeAssetNotes(parsed.assetNotes),
      fiatUsdBalance:
        typeof parsed.fiatUsdBalance === 'number' ? parsed.fiatUsdBalance : fallback.fiatUsdBalance,
      pools: Array.isArray(parsed.pools) ? parsed.pools : fallback.pools,
      staking: Array.isArray(parsed.staking) ? parsed.staking : fallback.staking,
      collateral: Array.isArray(parsed.collateral) ? parsed.collateral : fallback.collateral,
      debt: Array.isArray(parsed.debt) ? parsed.debt : fallback.debt,
      proposals: Array.isArray(parsed.proposals) ? parsed.proposals : fallback.proposals,
      deployedAssets: Array.isArray(parsed.deployedAssets)
        ? parsed.deployedAssets
        : fallback.deployedAssets,
      activity: Array.isArray(parsed.activity) ? parsed.activity : fallback.activity,
    };
  } catch {
    return createInitialCryptoAppState();
  }
}

export function saveCryptoAppState(state: CryptoAppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function resetCryptoAppState(): CryptoAppState {
  const fresh = createInitialCryptoAppState();
  saveCryptoAppState(fresh);
  return fresh;
}

export function quoteAmmSwap(
  pool: AmmPool,
  inputToken: CryptoSymbol,
  inputAmount: number
): {
  outputToken: CryptoSymbol;
  outputAmount: number;
  feePaid: number;
  priceImpactPct: number;
  effectiveRate: number;
} {
  const isAIn = inputToken === pool.tokenA;
  const reserveIn = isAIn ? pool.reserveA : pool.reserveB;
  const reserveOut = isAIn ? pool.reserveB : pool.reserveA;
  const outputToken = isAIn ? pool.tokenB : pool.tokenA;

  if (inputAmount <= 0 || reserveIn <= 0 || reserveOut <= 0) {
    return { outputToken, outputAmount: 0, feePaid: 0, priceImpactPct: 0, effectiveRate: 0 };
  }

  const feeFactor = 1 - pool.feePct / 100;
  const effectiveIn = inputAmount * feeFactor;
  const feePaid = inputAmount - effectiveIn;
  const outputAmount = (reserveOut * effectiveIn) / (reserveIn + effectiveIn);
  const spotRate = reserveOut / reserveIn;
  const effectiveRate = outputAmount / inputAmount;
  const priceImpactPct = spotRate > 0 ? Math.max(0, ((spotRate - effectiveRate) / spotRate) * 100) : 0;

  return {
    outputToken,
    outputAmount,
    feePaid,
    priceImpactPct,
    effectiveRate,
  };
}

export function execAmmSwap(
  state: CryptoAppState,
  poolId: string,
  inputToken: CryptoSymbol,
  inputAmount: number,
  slippagePct: number
): { next: CryptoAppState; ok: boolean; message: string } {
  const pool = state.pools.find((p) => p.id === poolId);
  if (!pool) return { next: state, ok: false, message: 'Liquidity pool not found' };
  if (!(inputAmount > 0)) return { next: state, ok: false, message: 'Enter a positive swap amount' };
  if ((state.balances[inputToken] || 0) < inputAmount) {
    return { next: state, ok: false, message: `Insufficient ${inputToken} balance` };
  }

  const quote = quoteAmmSwap(pool, inputToken, inputAmount);
  if (quote.priceImpactPct > slippagePct && quote.priceImpactPct > 25) {
    return {
      next: state,
      ok: false,
      message: `Price impact (${quote.priceImpactPct.toFixed(2)}%) exceeds slippage guard`,
    };
  }

  const next: CryptoAppState = JSON.parse(JSON.stringify(state));
  const targetPool = next.pools.find((p) => p.id === poolId)!;
  const isAIn = inputToken === targetPool.tokenA;

  if (isAIn) {
    targetPool.reserveA += inputAmount;
    targetPool.reserveB = Math.max(0.000001, targetPool.reserveB - quote.outputAmount);
  } else {
    targetPool.reserveB += inputAmount;
    targetPool.reserveA = Math.max(0.000001, targetPool.reserveA - quote.outputAmount);
  }

  next.balances[inputToken] = Number((next.balances[inputToken] - inputAmount).toFixed(6));
  next.balances[quote.outputToken] = Number(
    ((next.balances[quote.outputToken] || 0) + quote.outputAmount).toFixed(6)
  );

  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Swap',
      chain: poolId === 'AGW-ETH' ? 'Interledger ILP' : 'Ethereum EVM',
      summary: `Swapped ${inputAmount.toFixed(4)} ${inputToken} → ${quote.outputAmount.toFixed(4)} ${quote.outputToken}`,
      feeLabel: `${quote.feePaid.toFixed(5)} ${inputToken} (${pool.feePct}%)`,
      txHash: randomTxHash(),
    },
    ...next.activity,
  ];

  return {
    next,
    ok: true,
    message: `Swapped ${inputAmount} ${inputToken} for ${quote.outputAmount.toFixed(4)} ${quote.outputToken}`,
  };
}

export function execAddLiquidity(
  state: CryptoAppState,
  poolId: string,
  amountA: number
): { next: CryptoAppState; ok: boolean; message: string } {
  const pool = state.pools.find((p) => p.id === poolId);
  if (!pool || !(amountA > 0)) {
    return { next: state, ok: false, message: 'Invalid liquidity deposit amount' };
  }
  const amountB = (amountA * pool.reserveB) / pool.reserveA;
  if ((state.balances[pool.tokenA] || 0) < amountA || (state.balances[pool.tokenB] || 0) < amountB) {
    return {
      next: state,
      ok: false,
      message: `Need ${amountA.toFixed(4)} ${pool.tokenA} + ${amountB.toFixed(2)} ${pool.tokenB}`,
    };
  }

  const next: CryptoAppState = JSON.parse(JSON.stringify(state));
  const p = next.pools.find((x) => x.id === poolId)!;
  const mintedShares = (amountA / p.reserveA) * p.lpSharesTotal;
  p.reserveA += amountA;
  p.reserveB += amountB;
  p.lpSharesTotal += mintedShares;
  p.userLpShares += mintedShares;

  next.balances[p.tokenA] = Number((next.balances[p.tokenA] - amountA).toFixed(6));
  next.balances[p.tokenB] = Number((next.balances[p.tokenB] - amountB).toFixed(6));

  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Swap',
      chain: 'Ethereum EVM',
      summary: `Added LP: ${amountA.toFixed(4)} ${p.tokenA} + ${amountB.toFixed(2)} ${p.tokenB} (+${mintedShares.toFixed(2)} LP)`,
      feeLabel: '0.0018 ETH',
      txHash: randomTxHash(),
    },
    ...next.activity,
  ];
  return { next, ok: true, message: `Minted ${mintedShares.toFixed(2)} ${poolId} LP shares` };
}

export function execCryptoTransfer(
  state: CryptoAppState,
  params: { symbol: CryptoSymbol; chain: ChainNetwork; recipient: string; amount: number }
): { next: CryptoAppState; ok: boolean; message: string } {
  const { symbol, chain, recipient, amount } = params;
  if (!recipient.trim()) return { next: state, ok: false, message: 'Recipient address required' };
  if (!(amount > 0)) return { next: state, ok: false, message: 'Amount must be positive' };
  if ((state.balances[symbol] || 0) < amount) {
    return { next: state, ok: false, message: `Insufficient ${symbol} balance` };
  }

  const next: CryptoAppState = JSON.parse(JSON.stringify(state));
  next.balances[symbol] = Number((next.balances[symbol] - amount).toFixed(6));
  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Send',
      chain,
      summary: `Sent ${amount} ${symbol} on ${chain} to ${recipient.slice(0, 10)}...`,
      feeLabel:
        chain === 'Bitcoin UTXO'
          ? '0.000018 BTC'
          : chain === 'Solana SVM'
            ? '0.000005 SOL'
            : chain === 'Polkadot Substrate'
              ? '0.014 DOT'
              : '0.0009 ETH',
      txHash: randomTxHash(chain === 'Solana SVM' || chain === 'Bitcoin UTXO' ? '' : '0x'),
    },
    ...next.activity,
  ];
  return { next, ok: true, message: `Broadcasted ${amount} ${symbol} transfer on ${chain}` };
}

export function execFiatRamp(
  state: CryptoAppState,
  params: { side: 'buy' | 'sell'; symbol: CryptoSymbol; cryptoAmount: number; priceUsd: number }
): { next: CryptoAppState; ok: boolean; message: string } {
  const { side, symbol, cryptoAmount, priceUsd } = params;
  if (!(cryptoAmount > 0) || !(priceUsd > 0)) {
    return { next: state, ok: false, message: 'Invalid order amount' };
  }
  const usdTotal = cryptoAmount * priceUsd;
  const next: CryptoAppState = JSON.parse(JSON.stringify(state));

  if (side === 'buy') {
    if (next.fiatUsdBalance < usdTotal) {
      return { next: state, ok: false, message: 'Insufficient USD cash balance for on-ramp' };
    }
    next.fiatUsdBalance = Number((next.fiatUsdBalance - usdTotal).toFixed(2));
    next.balances[symbol] = Number(((next.balances[symbol] || 0) + cryptoAmount).toFixed(6));
  } else {
    if ((next.balances[symbol] || 0) < cryptoAmount) {
      return { next: state, ok: false, message: `Insufficient ${symbol} balance to sell` };
    }
    next.balances[symbol] = Number((next.balances[symbol] - cryptoAmount).toFixed(6));
    next.fiatUsdBalance = Number((next.fiatUsdBalance + usdTotal).toFixed(2));
  }

  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Fiat Ramp',
      chain: 'Ethereum EVM',
      summary: `${side === 'buy' ? 'Bought' : 'Sold'} ${cryptoAmount} ${symbol} @ $${priceUsd.toLocaleString('en-US')} ($${usdTotal.toFixed(2)})`,
      feeLabel: '$0.00 (Zero-Spread)',
      txHash: randomTxHash('ramp-'),
    },
    ...next.activity,
  ];
  return {
    next,
    ok: true,
    message: `${side === 'buy' ? 'Purchased' : 'Sold'} ${cryptoAmount} ${symbol} for $${usdTotal.toFixed(2)}`,
  };
}

export function execStakeAction(
  state: CryptoAppState,
  symbol: CryptoSymbol,
  action: 'stake' | 'unstake' | 'claim' | 'accrue',
  amount = 0
): { next: CryptoAppState; ok: boolean; message: string } {
  const next: CryptoAppState = JSON.parse(JSON.stringify(state));
  if (action === 'accrue') {
    for (const pos of next.staking) {
      const epochReward = (pos.stakedAmount * (pos.aprPct / 100)) / 365 * 7; // 7-day epoch reward
      pos.pendingRewards = Number((pos.pendingRewards + epochReward).toFixed(6));
    }
    return { next, ok: true, message: 'Simulated +7 days staking rewards across all chains' };
  }

  const pos = next.staking.find((s) => s.symbol === symbol);
  if (!pos) return { next: state, ok: false, message: 'Staking pool not found' };

  if (action === 'claim') {
    if (pos.pendingRewards <= 0) {
      return { next: state, ok: false, message: `No pending ${symbol} rewards` };
    }
    const reward = pos.pendingRewards;
    next.balances[symbol] = Number(((next.balances[symbol] || 0) + reward).toFixed(6));
    pos.pendingRewards = 0;
    next.activity = [
      {
        id: `act-${Date.now()}`,
        timestamp: nowTs(),
        category: 'Stake',
        chain: pos.chain,
        summary: `Claimed ${reward.toFixed(4)} ${symbol} validator rewards`,
        feeLabel: '0.0002 ' + symbol,
        txHash: randomTxHash(),
      },
      ...next.activity,
    ];
    return { next, ok: true, message: `Claimed ${reward.toFixed(4)} ${symbol} rewards` };
  }

  if (!(amount > 0)) return { next: state, ok: false, message: 'Enter positive amount' };
  if (action === 'stake') {
    if ((next.balances[symbol] || 0) < amount) {
      return { next: state, ok: false, message: `Insufficient ${symbol} wallet balance` };
    }
    next.balances[symbol] = Number((next.balances[symbol] - amount).toFixed(6));
    pos.stakedAmount = Number((pos.stakedAmount + amount).toFixed(6));
    next.activity = [
      {
        id: `act-${Date.now()}`,
        timestamp: nowTs(),
        category: 'Stake',
        chain: pos.chain,
        summary: `Staked ${amount} ${symbol} (${pos.aprPct}% APR)`,
        feeLabel: '0.0005 ' + symbol,
        txHash: randomTxHash(),
      },
      ...next.activity,
    ];
    return { next, ok: true, message: `Staked ${amount} ${symbol}` };
  }

  if (pos.stakedAmount < amount) {
    return { next: state, ok: false, message: `Insufficient staked ${symbol}` };
  }
  pos.stakedAmount = Number((pos.stakedAmount - amount).toFixed(6));
  next.balances[symbol] = Number(((next.balances[symbol] || 0) + amount).toFixed(6));
  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Stake',
      chain: pos.chain,
      summary: `Unstaked ${amount} ${symbol}`,
      feeLabel: '0.0005 ' + symbol,
      txHash: randomTxHash(),
    },
    ...next.activity,
  ];
  return { next, ok: true, message: `Unstaked ${amount} ${symbol}` };
}

export function computeLendingMetrics(
  collateral: LendingCollateral[],
  debt: LendingDebt[],
  priceMap: Record<CryptoSymbol, number>
) {
  let totalCollateralUsd = 0;
  let maxBorrowUsd = 0;
  let weightedThresholdUsd = 0;

  for (const c of collateral) {
    const usd = c.supplied * (priceMap[c.symbol] || 0);
    totalCollateralUsd += usd;
    maxBorrowUsd += usd * (c.ltvMaxPct / 100);
    weightedThresholdUsd += usd * (c.liquidationThresholdPct / 100);
  }

  let totalDebtUsd = 0;
  for (const d of debt) {
    totalDebtUsd += d.borrowed * (priceMap[d.symbol] || 1);
  }

  const healthFactor = totalDebtUsd > 0 ? weightedThresholdUsd / totalDebtUsd : 99.9;
  const availableToBorrowUsd = Math.max(0, maxBorrowUsd - totalDebtUsd);
  const currentLtvPct = totalCollateralUsd > 0 ? (totalDebtUsd / totalCollateralUsd) * 100 : 0;

  return {
    totalCollateralUsd,
    totalDebtUsd,
    maxBorrowUsd,
    availableToBorrowUsd,
    healthFactor,
    currentLtvPct,
  };
}

export function execLendingAction(
  state: CryptoAppState,
  priceMap: Record<CryptoSymbol, number>,
  action: 'supply' | 'withdraw' | 'borrow' | 'repay',
  symbol: CryptoSymbol,
  amount: number
): { next: CryptoAppState; ok: boolean; message: string } {
  if (!(amount > 0)) return { next: state, ok: false, message: 'Enter positive amount' };
  const next: CryptoAppState = JSON.parse(JSON.stringify(state));

  if (action === 'supply') {
    if ((next.balances[symbol] || 0) < amount) {
      return { next: state, ok: false, message: `Insufficient ${symbol} balance` };
    }
    next.balances[symbol] = Number((next.balances[symbol] - amount).toFixed(6));
    const existing = next.collateral.find((c) => c.symbol === symbol);
    if (existing) {
      existing.supplied = Number((existing.supplied + amount).toFixed(6));
    } else {
      next.collateral.push({
        symbol,
        supplied: amount,
        ltvMaxPct: 75,
        liquidationThresholdPct: 80,
        supplyAprPct: 1.8,
      });
    }
  } else if (action === 'withdraw') {
    const existing = next.collateral.find((c) => c.symbol === symbol);
    if (!existing || existing.supplied < amount) {
      return { next: state, ok: false, message: `Insufficient ${symbol} collateral` };
    }
    existing.supplied = Number((existing.supplied - amount).toFixed(6));
    const check = computeLendingMetrics(next.collateral, next.debt, priceMap);
    if (check.totalDebtUsd > 0 && check.healthFactor < 1.05) {
      return {
        next: state,
        ok: false,
        message: 'Withdrawal blocked: Health Factor would fall below 1.05',
      };
    }
    next.balances[symbol] = Number(((next.balances[symbol] || 0) + amount).toFixed(6));
  } else if (action === 'borrow') {
    const debtSym = symbol === 'AGW' ? 'AGW' : 'USDC';
    const borrowUsd = amount * (priceMap[debtSym] || 1);
    const current = computeLendingMetrics(next.collateral, next.debt, priceMap);
    if (borrowUsd > current.availableToBorrowUsd) {
      return {
        next: state,
        ok: false,
        message: `Borrow exceeds max LTV headroom ($${current.availableToBorrowUsd.toFixed(2)})`,
      };
    }
    const existing = next.debt.find((d) => d.symbol === debtSym);
    if (existing) existing.borrowed = Number((existing.borrowed + amount).toFixed(6));
    else next.debt.push({ symbol: debtSym, borrowed: amount, borrowAprPct: 4.5 });
    next.balances[debtSym] = Number(((next.balances[debtSym] || 0) + amount).toFixed(6));
  } else if (action === 'repay') {
    const debtSym = symbol === 'AGW' ? 'AGW' : 'USDC';
    const existing = next.debt.find((d) => d.symbol === debtSym);
    if (!existing || existing.borrowed <= 0) {
      return { next: state, ok: false, message: `No ${debtSym} debt to repay` };
    }
    const repayAmt = Math.min(amount, existing.borrowed);
    if ((next.balances[debtSym] || 0) < repayAmt) {
      return { next: state, ok: false, message: `Insufficient ${debtSym} balance to repay` };
    }
    existing.borrowed = Number((existing.borrowed - repayAmt).toFixed(6));
    next.balances[debtSym] = Number((next.balances[debtSym] - repayAmt).toFixed(6));
  }

  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Lending',
      chain: 'Ethereum EVM',
      summary: `${action.toUpperCase()} ${amount} ${symbol} in Collateral Vault`,
      feeLabel: '0.0014 ETH',
      txHash: randomTxHash(),
    },
    ...next.activity,
  ];
  return { next, ok: true, message: `Executed ${action} ${amount} ${symbol}` };
}

export function execGovernanceVote(
  state: CryptoAppState,
  proposalId: string,
  choice: 'Aye' | 'Nay' | 'Abstain'
): CryptoAppState {
  const next: CryptoAppState = JSON.parse(JSON.stringify(state));
  const prop = next.proposals.find((p) => p.id === proposalId);
  if (!prop) return state;

  const weight = Math.max(100, Math.round((next.balances.DOT || 0) + (next.balances.AGW || 0) * 100));
  if (prop.userVote === 'Aye') prop.ayeVotes -= weight;
  if (prop.userVote === 'Nay') prop.nayVotes -= weight;
  if (prop.userVote === 'Abstain') prop.abstainVotes -= weight;

  prop.userVote = choice;
  if (choice === 'Aye') prop.ayeVotes += weight;
  if (choice === 'Nay') prop.nayVotes += weight;
  if (choice === 'Abstain') prop.abstainVotes += weight;

  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Governance',
      chain: prop.chain,
      summary: `Voted ${choice} on ${prop.id} with ${weight.toLocaleString('en-US')} voting power`,
      feeLabel: '0.002 DOT',
      txHash: randomTxHash(),
    },
    ...next.activity,
  ];
  return next;
}

export function execDeployMultiChainAsset(
  state: CryptoAppState,
  params: {
    kind: 'Fungible Token' | 'NFT Collection';
    name: string;
    symbol: string;
    chain: ChainNetwork;
    supplyOrEditions: string;
  }
): CryptoAppState {
  const next: CryptoAppState = JSON.parse(JSON.stringify(state));
  const standard =
    params.chain === 'Ethereum EVM'
      ? params.kind === 'Fungible Token'
        ? 'ERC-20'
        : 'ERC-721'
      : params.chain === 'Solana SVM'
        ? 'SPL Token / Metaplex'
        : params.chain === 'Polkadot Substrate'
          ? 'pallet-assets / pallet-nfts'
          : params.chain === 'Cosmos IBC'
            ? 'CW-20 / CW-721'
            : 'Omni Asset';

  const idPrefix =
    params.chain === 'Ethereum EVM'
      ? '0x'
      : params.chain === 'Solana SVM'
        ? 'So1'
        : params.chain === 'Polkadot Substrate'
          ? 'Asset #'
          : 'ibc/';

  const contractOrId =
    idPrefix === 'Asset #'
      ? `Asset #${Math.floor(100 + Math.random() * 899)}`
      : randomTxHash(idPrefix).slice(0, 26);

  next.deployedAssets = [
    {
      id: `dep-${Date.now()}`,
      kind: params.kind,
      name: params.name.trim(),
      symbol: params.symbol.trim().toUpperCase(),
      chain: params.chain,
      standard,
      supplyOrEditions: params.supplyOrEditions.trim() || '1,000,000',
      contractOrId,
      createdAt: nowTs(),
    },
    ...next.deployedAssets,
  ];

  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Deploy',
      chain: params.chain,
      summary: `Deployed ${params.kind} ${params.name} (${params.symbol.toUpperCase()}) on ${params.chain}`,
      feeLabel: '0.004 ETH',
      txHash: randomTxHash(),
    },
    ...next.activity,
  ];
  return next;
}

export interface ParsedCsvTable {
  headers: string[];
  rows: string[][];
}

export type CsvValidationIssueKind =
  | 'missing_symbol'
  | 'unsupported_symbol'
  | 'invalid_quantity'
  | 'duplicate_entry'
  | 'column_conflict';

export interface CsvValidationIssue {
  kind: CsvValidationIssueKind;
  rowNumber?: number;
  rawSymbol: string;
  rawQuantity: string;
  message: string;
}

export interface MappedPortfolioCsvResult {
  balances: Partial<Record<CryptoSymbol, number>>;
  fiatUsdBalance: number | null;
  matchedRows: Array<{ symbol: CryptoSymbol | 'USD'; quantity: number; rawSymbol: string; rowNumber: number }>;
  skippedRows: Array<{ rowNumber: number; rawSymbol: string; rawQuantity: string; reason: string }>;
  validationIssues: CsvValidationIssue[];
  validationSummary: {
    missingSymbols: number;
    invalidQuantities: number;
    duplicateEntries: number;
    unsupportedSymbols: number;
    columnConflict: boolean;
  };
  isValid: boolean;
}

const SUPPORTED_CRYPTO_SYMBOLS: readonly CryptoSymbol[] = [
  'BTC',
  'ETH',
  'SOL',
  'DOT',
  'ATOM',
  'USDC',
  'AGW',
];

const SYMBOL_ALIASES: Record<string, CryptoSymbol | 'USD'> = {
  BTC: 'BTC',
  BITCOIN: 'BTC',
  XBT: 'BTC',
  ETH: 'ETH',
  ETHEREUM: 'ETH',
  SOL: 'SOL',
  SOLANA: 'SOL',
  DOT: 'DOT',
  POLKADOT: 'DOT',
  ATOM: 'ATOM',
  COSMOS: 'ATOM',
  'COSMOS HUB': 'ATOM',
  USDC: 'USDC',
  'USD COIN': 'USDC',
  AGW: 'AGW',
  'ALPHA GENESIS WRAPPED': 'AGW',
  USD: 'USD',
  CASH: 'USD',
  'USD CASH': 'USD',
  'USD CASH (DEMO)': 'USD',
};

export function parseCsvTable(csvText: string): ParsedCsvTable {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          currentCell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r') {
      if (cleanText[i + 1] === '\n') i += 1;
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell !== '' || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some((cell) => cell !== '')) {
      rows.push(currentRow);
    }
  }

  if (rows.length === 0) {
    return { headers: [], rows: [] };
  }

  const rawHeaders = rows[0];
  const headers = rawHeaders.map((h, idx) => h || `Column ${idx + 1}`);
  const dataRows = rows.slice(1).map((r) => headers.map((_, idx) => r[idx] ?? ''));
  return { headers, rows: dataRows };
}

export function detectPortfolioCsvColumns(headers: string[]): {
  symbolCol: number;
  quantityCol: number;
} {
  const lower = headers.map((h) => h.trim().toLowerCase());
  const symbolPriority = ['symbol', 'ticker', 'asset', 'coin', 'token', 'currency', 'name'];
  const qtyPriority = ['quantity', 'qty', 'amount', 'balance', 'holdings', 'units', 'shares'];

  let symbolCol = -1;
  for (const key of symbolPriority) {
    const idx = lower.findIndex((h) => h === key || h.includes(key));
    if (idx !== -1) {
      symbolCol = idx;
      break;
    }
  }
  if (symbolCol === -1 && headers.length > 0) symbolCol = 0;

  let quantityCol = -1;
  for (const key of qtyPriority) {
    const idx = lower.findIndex((h, i) => i !== symbolCol && (h === key || h.includes(key)));
    if (idx !== -1) {
      quantityCol = idx;
      break;
    }
  }
  if (quantityCol === -1) {
    quantityCol = headers.length > 1 ? (symbolCol === 0 ? 1 : 0) : 0;
  }

  return { symbolCol, quantityCol };
}

function parseStrictNonNegativeQuantity(rawQuantity: string): number | null {
  const trimmed = rawQuantity.trim();
  if (!trimmed) return null;
  // Allow optional leading $ and whitespace, then either plain digits or properly grouped 3-digit comma format, with optional decimal fraction
  const normalized = trimmed.replace(/^\$\s*/, '').trim();
  const validFormat = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$|^\.\d+$/.test(normalized);
  if (!validFormat) return null;
  const qty = Number(normalized.replace(/,/g, ''));
  if (!Number.isFinite(qty) || qty < 0) return null;
  return qty;
}

export function mapPortfolioCsvRows(
  table: ParsedCsvTable,
  symbolCol: number,
  quantityCol: number
): MappedPortfolioCsvResult {
  const balances: Partial<Record<CryptoSymbol, number>> = {};
  let fiatUsdBalance: number | null = null;
  const matchedRows: Array<{
    symbol: CryptoSymbol | 'USD';
    quantity: number;
    rawSymbol: string;
    rowNumber: number;
  }> = [];
  const skippedRows: Array<{
    rowNumber: number;
    rawSymbol: string;
    rawQuantity: string;
    reason: string;
  }> = [];
  const validationIssues: CsvValidationIssue[] = [];

  let missingSymbols = 0;
  let invalidQuantities = 0;
  let duplicateEntries = 0;
  let unsupportedSymbols = 0;
  const columnConflict = symbolCol === quantityCol;

  if (columnConflict) {
    validationIssues.push({
      kind: 'column_conflict',
      rawSymbol: '',
      rawQuantity: '',
      message: 'Asset Symbol and Quantity must be mapped to different CSV columns.',
    });
  }

  const seenRowBySymbol = new Map<CryptoSymbol | 'USD', number>();

  table.rows.forEach((row, idx) => {
    const rowNumber = idx + 2;
    const rawSymbol = (row[symbolCol] ?? '').trim();
    const rawQuantity = (row[quantityCol] ?? '').trim();
    const upperSym = rawSymbol.toUpperCase();

    if (upperSym === 'TOTAL') {
      skippedRows.push({
        rowNumber,
        rawSymbol,
        rawQuantity,
        reason: 'Summary TOTAL row ignored',
      });
      return;
    }

    if (!rawSymbol) {
      missingSymbols += 1;
      validationIssues.push({
        kind: 'missing_symbol',
        rowNumber,
        rawSymbol,
        rawQuantity,
        message: `Row ${rowNumber}: Missing asset symbol.`,
      });
      return;
    }

    const mappedSymbol = SYMBOL_ALIASES[upperSym];
    if (!mappedSymbol) {
      unsupportedSymbols += 1;
      validationIssues.push({
        kind: 'unsupported_symbol',
        rowNumber,
        rawSymbol,
        rawQuantity,
        message: `Row ${rowNumber}: Unsupported symbol "${rawSymbol}" (supported: BTC, ETH, SOL, DOT, ATOM, USDC, AGW, USD).`,
      });
      return;
    }

    const qty = parseStrictNonNegativeQuantity(rawQuantity);
    if (qty === null) {
      invalidQuantities += 1;
      validationIssues.push({
        kind: 'invalid_quantity',
        rowNumber,
        rawSymbol,
        rawQuantity,
        message: `Row ${rowNumber} (${mappedSymbol}): Invalid quantity format "${rawQuantity || '(empty)'}". Enter a non-negative decimal number.`,
      });
      return;
    }

    const firstRow = seenRowBySymbol.get(mappedSymbol);
    if (firstRow !== undefined) {
      duplicateEntries += 1;
      validationIssues.push({
        kind: 'duplicate_entry',
        rowNumber,
        rawSymbol,
        rawQuantity,
        message: `Row ${rowNumber} (${mappedSymbol}): Duplicate entry (already listed on Row ${firstRow}).`,
      });
      return;
    }

    seenRowBySymbol.set(mappedSymbol, rowNumber);

    if (mappedSymbol === 'USD') {
      fiatUsdBalance = Number(qty.toFixed(2));
      matchedRows.push({ symbol: 'USD', quantity: fiatUsdBalance, rawSymbol, rowNumber });
    } else {
      const nextQty = Number(qty.toFixed(8));
      balances[mappedSymbol] = nextQty;
      matchedRows.push({ symbol: mappedSymbol, quantity: nextQty, rawSymbol, rowNumber });
    }
  });

  const validationSummary = {
    missingSymbols,
    invalidQuantities,
    duplicateEntries,
    unsupportedSymbols,
    columnConflict,
  };

  return {
    balances,
    fiatUsdBalance,
    matchedRows,
    skippedRows,
    validationIssues,
    validationSummary,
    isValid: validationIssues.length === 0 && matchedRows.length > 0,
  };
}

export function execImportPortfolioBalances(
  state: CryptoAppState,
  params: {
    balances: Partial<Record<CryptoSymbol, number>>;
    fiatUsdBalance?: number | null;
    mode: 'update' | 'replace';
    fileName?: string;
    validationIssues?: CsvValidationIssue[];
  }
): { next: CryptoAppState; ok: boolean; message: string } {
  if (params.validationIssues && params.validationIssues.length > 0) {
    return {
      next: state,
      ok: false,
      message: `Import blocked: ${params.validationIssues.length} validation issue${params.validationIssues.length === 1 ? '' : 's'} detected (${params.validationIssues[0].message}).`,
    };
  }

  const entries = Object.entries(params.balances) as Array<[CryptoSymbol, number]>;
  const hasUsd =
    typeof params.fiatUsdBalance === 'number' &&
    Number.isFinite(params.fiatUsdBalance) &&
    params.fiatUsdBalance >= 0;

  if (entries.length === 0 && !hasUsd) {
    return {
      next: state,
      ok: false,
      message: 'No valid supported asset balances were found to import.',
    };
  }

  for (const [sym, qty] of entries) {
    if (!SUPPORTED_CRYPTO_SYMBOLS.includes(sym) || !Number.isFinite(qty) || qty < 0) {
      return {
        next: state,
        ok: false,
        message: `Invalid balance for ${sym}. Quantities must be finite numbers >= 0.`,
      };
    }
  }

  const next: CryptoAppState = JSON.parse(JSON.stringify(state));

  if (params.mode === 'replace') {
    for (const sym of SUPPORTED_CRYPTO_SYMBOLS) {
      next.balances[sym] = 0;
    }
  }

  for (const [sym, qty] of entries) {
    next.balances[sym] = qty;
  }

  if (hasUsd && params.fiatUsdBalance !== null && params.fiatUsdBalance !== undefined) {
    next.fiatUsdBalance = Number(params.fiatUsdBalance.toFixed(2));
  }

  const updatedLabels = [
    ...entries.map(([sym, qty]) => `${qty} ${sym}`),
    ...(hasUsd
      ? [
          `$${params.fiatUsdBalance!.toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} USD`,
        ]
      : []),
  ];

  const modeLabel = params.mode === 'replace' ? 'Replaced' : 'Updated';
  const fileLabel = params.fileName ? ` from ${params.fileName}` : '';

  next.activity = [
    {
      id: `act-${Date.now()}`,
      timestamp: nowTs(),
      category: 'Import',
      chain: 'Interledger ILP',
      summary: `${modeLabel} portfolio holdings${fileLabel}: ${updatedLabels.join(', ')}`,
      feeLabel: 'Local CSV',
      txHash: randomTxHash('csv-'),
    },
    ...next.activity,
  ];

  return {
    next,
    ok: true,
    message: `${modeLabel} ${entries.length + (hasUsd ? 1 : 0)} portfolio balance${entries.length + (hasUsd ? 1 : 0) === 1 ? '' : 's'}${fileLabel}.`,
  };
}

export function execUpdateAssetNote(
  state: CryptoAppState,
  symbol: CryptoSymbol,
  note: string
): { next: CryptoAppState; ok: boolean; message: string } {
  if (!SUPPORTED_CRYPTO_SYMBOLS.includes(symbol)) {
    return {
      next: state,
      ok: false,
      message: `Unsupported asset symbol "${symbol}".`,
    };
  }

  const trimmed = note.trim();
  if (trimmed.length > ASSET_NOTE_MAX_LENGTH) {
    return {
      next: state,
      ok: false,
      message: `Asset note must be ${ASSET_NOTE_MAX_LENGTH} characters or fewer.`,
    };
  }

  const next: CryptoAppState = JSON.parse(JSON.stringify(state));
  const nextNotes = sanitizeAssetNotes(next.assetNotes);
  if (trimmed === '') {
    delete nextNotes[symbol];
  } else {
    nextNotes[symbol] = trimmed;
  }
  next.assetNotes = nextNotes;

  return {
    next,
    ok: true,
    message: trimmed === '' ? `Cleared ${symbol} note.` : `Saved note for ${symbol}.`,
  };
}
