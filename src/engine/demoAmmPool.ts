// Demo AMM liquidity pool — AGW / USDC, DEMO/TESTNET ONLY.
//
// This is a constant-product (x * y = k) simulator with pretend balances.
// No real money, no mainnet, no AGW sale. AGW has no real market yet; the
// demo price here is set by the seed amounts, not by any exchange.

export interface DemoPoolState {
  /** Demo reserves. */
  reserveAgw: number;
  reserveUsdc: number;
  /** Total LP shares outstanding (demo). */
  totalLpShares: number;
  /** Your demo wallet. */
  walletAgw: number;
  walletUsdc: number;
  /** Your LP shares and the pool price when you added (for IL calc). */
  lpShares: number;
  lpEntryPriceUsd: number | null;
  /** Cumulative demo fees earned by the pool (USDC-denominated estimate). */
  feesEarnedUsdc: number;
  swaps: number;
}

export const DEMO_POOL_FEE = 0.003; // 0.3% demo swap fee, stays in pool
export const DEMO_SEED_AGW = 1_000_000;
export const DEMO_SEED_USDC = 100_000; // seed price: $0.10 per AGW (demo only)
export const DEMO_WALLET_USDC = 10_000;

export function createDemoPool(): DemoPoolState {
  return {
    reserveAgw: DEMO_SEED_AGW,
    reserveUsdc: DEMO_SEED_USDC,
    totalLpShares: Math.sqrt(DEMO_SEED_AGW * DEMO_SEED_USDC),
    walletAgw: 0,
    walletUsdc: DEMO_WALLET_USDC,
    lpShares: 0,
    lpEntryPriceUsd: null,
    feesEarnedUsdc: 0,
    swaps: 0,
  };
}

/** Demo spot price: USDC per AGW, from reserves only. */
export function demoPriceUsd(s: DemoPoolState): number {
  return s.reserveAgw > 0 ? s.reserveUsdc / s.reserveAgw : 0;
}

export interface SwapResult {
  state: DemoPoolState;
  amountIn: number;
  amountOut: number;
  feeUsdcEstimate: number;
  priceBefore: number;
  priceAfter: number;
  priceImpactPct: number;
}

/** Buy demo AGW with demo USDC. Throws on invalid/insufficient. */
export function demoBuyAgw(s: DemoPoolState, usdcIn: number): SwapResult {
  if (!Number.isFinite(usdcIn) || usdcIn <= 0) throw new Error('Enter a demo USDC amount above 0.');
  if (usdcIn > s.walletUsdc) throw new Error('Not enough demo USDC in your demo wallet.');
  const priceBefore = demoPriceUsd(s);
  const inAfterFee = usdcIn * (1 - DEMO_POOL_FEE);
  const agwOut = (s.reserveAgw * inAfterFee) / (s.reserveUsdc + inAfterFee);
  const next: DemoPoolState = {
    ...s,
    reserveUsdc: s.reserveUsdc + usdcIn,
    reserveAgw: s.reserveAgw - agwOut,
    walletUsdc: s.walletUsdc - usdcIn,
    walletAgw: s.walletAgw + agwOut,
    feesEarnedUsdc: s.feesEarnedUsdc + usdcIn * DEMO_POOL_FEE,
    swaps: s.swaps + 1,
  };
  const priceAfter = demoPriceUsd(next);
  return {
    state: next,
    amountIn: usdcIn,
    amountOut: agwOut,
    feeUsdcEstimate: usdcIn * DEMO_POOL_FEE,
    priceBefore,
    priceAfter,
    priceImpactPct: priceBefore ? ((priceAfter - priceBefore) / priceBefore) * 100 : 0,
  };
}

/** Sell demo AGW for demo USDC. Throws on invalid/insufficient. */
export function demoSellAgw(s: DemoPoolState, agwIn: number): SwapResult {
  if (!Number.isFinite(agwIn) || agwIn <= 0) throw new Error('Enter a demo AGW amount above 0.');
  if (agwIn > s.walletAgw) throw new Error('Not enough demo AGW in your demo wallet.');
  const priceBefore = demoPriceUsd(s);
  const inAfterFee = agwIn * (1 - DEMO_POOL_FEE);
  const usdcOut = (s.reserveUsdc * inAfterFee) / (s.reserveAgw + inAfterFee);
  const next: DemoPoolState = {
    ...s,
    reserveAgw: s.reserveAgw + agwIn,
    reserveUsdc: s.reserveUsdc - usdcOut,
    walletAgw: s.walletAgw - agwIn,
    walletUsdc: s.walletUsdc + usdcOut,
    feesEarnedUsdc: s.feesEarnedUsdc + agwIn * DEMO_POOL_FEE * priceBefore,
    swaps: s.swaps + 1,
  };
  const priceAfter = demoPriceUsd(next);
  return {
    state: next,
    amountIn: agwIn,
    amountOut: usdcOut,
    feeUsdcEstimate: agwIn * DEMO_POOL_FEE * priceBefore,
    priceBefore,
    priceAfter,
    priceImpactPct: priceBefore ? ((priceAfter - priceBefore) / priceBefore) * 100 : 0,
  };
}

/** Add demo liquidity in pool ratio, sized by USDC amount. Mints LP shares. */
export function demoAddLiquidity(s: DemoPoolState, usdcAmount: number): DemoPoolState {
  if (!Number.isFinite(usdcAmount) || usdcAmount <= 0) throw new Error('Enter a demo USDC amount above 0.');
  const price = demoPriceUsd(s);
  const agwNeeded = price > 0 ? usdcAmount / price : 0;
  if (usdcAmount > s.walletUsdc) throw new Error('Not enough demo USDC in your demo wallet.');
  if (agwNeeded > s.walletAgw) {
    throw new Error(
      `Adding $${usdcAmount.toLocaleString()} demo liquidity needs ~${agwNeeded.toLocaleString(undefined, { maximumFractionDigits: 2 })} demo AGW too — buy demo AGW first or add less.`
    );
  }
  const sharesMinted = (usdcAmount / s.reserveUsdc) * s.totalLpShares;
  const newLpShares = s.lpShares + sharesMinted;
  const entryPrice =
    s.lpEntryPriceUsd !== null && s.lpShares > 0
      ? (s.lpEntryPriceUsd * s.lpShares + price * sharesMinted) / newLpShares
      : price;
  return {
    ...s,
    reserveUsdc: s.reserveUsdc + usdcAmount,
    reserveAgw: s.reserveAgw + agwNeeded,
    totalLpShares: s.totalLpShares + sharesMinted,
    walletUsdc: s.walletUsdc - usdcAmount,
    walletAgw: s.walletAgw - agwNeeded,
    lpShares: newLpShares,
    lpEntryPriceUsd: entryPrice,
  };
}

/** Remove a fraction (0–1) of your LP shares back to demo wallet. */
export function demoRemoveLiquidity(s: DemoPoolState, fraction: number): DemoPoolState {
  if (s.lpShares <= 0) throw new Error('You have no demo LP shares to remove.');
  const f = Math.min(1, Math.max(0, fraction));
  if (f <= 0) throw new Error('Choose how much liquidity to remove.');
  const sharesBurned = s.lpShares * f;
  const poolFraction = sharesBurned / s.totalLpShares;
  const usdcOut = s.reserveUsdc * poolFraction;
  const agwOut = s.reserveAgw * poolFraction;
  const remaining = s.lpShares - sharesBurned;
  return {
    ...s,
    reserveUsdc: s.reserveUsdc - usdcOut,
    reserveAgw: s.reserveAgw - agwOut,
    totalLpShares: s.totalLpShares - sharesBurned,
    walletUsdc: s.walletUsdc + usdcOut,
    walletAgw: s.walletAgw + agwOut,
    lpShares: remaining,
    lpEntryPriceUsd: remaining > 0 ? s.lpEntryPriceUsd : null,
  };
}

/**
 * Impermanent loss vs holding, for your LP position.
 * IL% = 2*sqrt(r)/(1+r) - 1, where r = current price / entry price.
 * Always <= 0. Fees may offset it; nothing here is real money.
 */
export function impermanentLossPct(s: DemoPoolState): number | null {
  if (s.lpShares <= 0 || !s.lpEntryPriceUsd) return null;
  const r = demoPriceUsd(s) / s.lpEntryPriceUsd;
  if (!Number.isFinite(r) || r <= 0) return null;
  return (2 * Math.sqrt(r)) / (1 + r) - 1;
}

/** Your LP position's current demo value in USDC terms. */
export function lpValueUsdc(s: DemoPoolState): number {
  if (s.totalLpShares <= 0) return 0;
  return (s.lpShares / s.totalLpShares) * s.reserveUsdc * 2;
}

export const LAUNCH_ROADMAP: Array<{ step: string; detail: string; status: string }> = [
  {
    step: 'Demo / testnet pool (this panel)',
    detail: 'Constant-product AGW/USDC simulator with pretend balances. No real money, no AGW sale.',
    status: 'In app now (demo)',
  },
  {
    step: 'Testnet deploy',
    detail: 'Deploy token + pool contracts on a public testnet, verify addresses, publish them.',
    status: 'Not done',
  },
  {
    step: 'Security audit',
    detail: 'Independent audit of token/pool contracts; fix findings before any real funds.',
    status: 'Not done',
  },
  {
    step: 'Legal advice — FINTRAC / securities (Canada)',
    detail: 'Canadian crypto lawyer: money-services registration, securities analysis, tax. Before any sale.',
    status: 'Not done',
  },
  {
    step: 'Seed capital',
    detail: 'Real liquidity needs real capital from Travis/partners — sized and documented legally.',
    status: 'Not done',
  },
  {
    step: 'Lock liquidity',
    detail: 'Time-lock LP tokens so liquidity cannot be pulled; publish the lock proof.',
    status: 'Not done',
  },
  {
    step: 'Licensed channels only',
    detail: 'Real buys/sells only through licensed on-ramps/exchanges (e.g. Banxa/Mercuryo partners), never unlicensed direct sales.',
    status: 'Not done',
  },
];
