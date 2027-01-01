// Alpha Genesis — AGBTC/AGETH 1:1 feed binding + cash-out gate.
//
// AGBTC (Alpha Bitcoin) is bound 1:1 to BTC and AGETH (Alpha Ethereum) is
// bound 1:1 to ETH. Their prices resolve STRICTLY to the underlying BTC/ETH
// feed the cash-out converter already uses (Kraken XXBTZCAD / XETHZCAD bid).
// They are never priced from the AGW basket NAV, a blended index, or an
// app-invented peg.
//
// Today the deployed contracts are Sepolia TESTNET only (AGWB/AGWE symbols)
// with no real reserves and no mainnet deployment, so cash-out execution is
// hard-gated OFF server-side. Quotes may display the 1:1 bound price with an
// honest locked label, but no redemption can start until Travis himself sets
// these Render env vars (values never in chat or code):
//   AGW_MAINNET_RESERVES_LIVE=true
//   AGBTC_MAINNET_CONTRACT_ADDRESS=0x... (mainnet AGBTC contract)
//   AGETH_MAINNET_CONTRACT_ADDRESS=0x... (mainnet AGETH contract)
// When all three are set, the path unlocks without a code change.

export type WrappedCashOutAsset = 'AGBTC' | 'AGETH';
export type UnderlyingAsset = 'BTC' | 'ETH';

export type WrappedBinding = {
  symbol: WrappedCashOutAsset;
  name: string;
  underlying: UnderlyingAsset;
  krakenPair: string; // same pair the converter quotes the underlying on
  decimals: number; // AGBTC 8 (like BTC), AGETH 18 (like ETH)
  orderMin: number; // underlying Kraken minimum, applied 1:1
  contractEnvName: string;
  testnetSymbol: string; // symbol on the Sepolia deployment today
};

export const WRAPPED_BINDINGS: Record<WrappedCashOutAsset, WrappedBinding> = {
  AGBTC: {
    symbol: 'AGBTC',
    name: 'Alpha Bitcoin',
    underlying: 'BTC',
    krakenPair: 'XXBTZCAD',
    decimals: 8,
    orderMin: 0.00006,
    contractEnvName: 'AGBTC_MAINNET_CONTRACT_ADDRESS',
    testnetSymbol: 'AGWB',
  },
  AGETH: {
    symbol: 'AGETH',
    name: 'Alpha Ethereum',
    underlying: 'ETH',
    krakenPair: 'XETHZCAD',
    decimals: 18,
    orderMin: 0.002,
    contractEnvName: 'AGETH_MAINNET_CONTRACT_ADDRESS',
    testnetSymbol: 'AGWE',
  },
};

export const AGW_CASHOUT_LOCKED_LABEL =
  'Testnet only — no real reserves yet, cash-out locked';

export const AGW_CASHOUT_ENV_NAMES = [
  'AGW_MAINNET_RESERVES_LIVE',
  'AGBTC_MAINNET_CONTRACT_ADDRESS',
  'AGETH_MAINNET_CONTRACT_ADDRESS',
] as const;

export function isWrappedCashOutAsset(raw: unknown): raw is WrappedCashOutAsset {
  return raw === 'AGBTC' || raw === 'AGETH';
}

/**
 * Pure 1:1 price resolution: AGBTC price IS the BTC price, AGETH price IS
 * the ETH price. No blending, no basket NAV, no spread added here. Throws
 * if the underlying feed price is missing or invalid — never invents one.
 */
export function resolveWrappedPriceCad(
  asset: WrappedCashOutAsset,
  underlyingPricesCad: Partial<Record<UnderlyingAsset, number>>
): number {
  const binding = WRAPPED_BINDINGS[asset];
  const price = underlyingPricesCad[binding.underlying];
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    throw new Error(
      `${asset} price is bound 1:1 to ${binding.underlying}, but no valid ${binding.underlying}/CAD feed price is available.`
    );
  }
  return price;
}

/**
 * Decimal-string amount to integer base units without float drift, same
 * BigInt approach as the converter's toBaseUnits. AGBTC allows 8 decimals,
 * AGETH 18; excess precision is rejected, never silently truncated.
 */
export function wrappedAmountToBaseUnits(
  asset: WrappedCashOutAsset,
  amount: string
): bigint {
  const { decimals } = WRAPPED_BINDINGS[asset];
  const clean = amount.trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) {
    throw new Error(`"${amount}" is not a valid ${asset} amount.`);
  }
  const [whole, frac = ''] = clean.split('.');
  if (frac.length > decimals) {
    throw new Error(`"${amount}" has more than ${decimals} decimal places for ${asset}.`);
  }
  return BigInt(whole + frac.padEnd(decimals, '0'));
}

function validMainnetAddress(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) return null;
  if (/^0x0{40}$/i.test(value)) return null; // zero address is not a contract
  return value;
}

export type AgwCashOutGate = {
  reservesLive: boolean;
  contractAddresses: Record<WrappedCashOutAsset, string | null>;
  unlocked: Record<WrappedCashOutAsset, boolean>;
  lockedLabel: string;
  envNames: readonly string[];
};

/** Reads the gate from env (injectable for tests). Default: fully locked. */
export function getAgwCashOutGate(
  env: Record<string, string | undefined> = process.env
): AgwCashOutGate {
  const reservesLive = (env.AGW_MAINNET_RESERVES_LIVE ?? '').trim().toLowerCase() === 'true';
  const contractAddresses: Record<WrappedCashOutAsset, string | null> = {
    AGBTC: validMainnetAddress(env.AGBTC_MAINNET_CONTRACT_ADDRESS),
    AGETH: validMainnetAddress(env.AGETH_MAINNET_CONTRACT_ADDRESS),
  };
  return {
    reservesLive,
    contractAddresses,
    unlocked: {
      AGBTC: reservesLive && contractAddresses.AGBTC !== null,
      AGETH: reservesLive && contractAddresses.AGETH !== null,
    },
    lockedLabel: AGW_CASHOUT_LOCKED_LABEL,
    envNames: AGW_CASHOUT_ENV_NAMES,
  };
}

export class AgwCashOutLockedError extends Error {
  readonly statusCode = 403;
  readonly code = 'AGW_CASHOUT_LOCKED';
  constructor(asset: WrappedCashOutAsset) {
    const binding = WRAPPED_BINDINGS[asset];
    super(
      `${asset} cash-out is locked: ${AGW_CASHOUT_LOCKED_LABEL}. ` +
        `${asset} exists only as the Sepolia testnet ${binding.testnetSymbol} contract with no real ${binding.underlying} reserves. ` +
        `It unlocks only after mainnet deployment with real reserves, when the owner sets AGW_MAINNET_RESERVES_LIVE=true and ${binding.contractEnvName} in Render.`
    );
    this.name = 'AgwCashOutLockedError';
  }
}

/**
 * Server-side execution gate. Every wrapped cash-out start/execute path must
 * call this; the client cannot bypass it. Returns the mainnet contract
 * address when unlocked, throws AgwCashOutLockedError (403) while gated.
 */
export function assertAgwCashOutUnlocked(
  asset: WrappedCashOutAsset,
  env: Record<string, string | undefined> = process.env
): string {
  const gate = getAgwCashOutGate(env);
  const address = gate.contractAddresses[asset];
  if (!gate.unlocked[asset] || !address) {
    throw new AgwCashOutLockedError(asset);
  }
  return address;
}
