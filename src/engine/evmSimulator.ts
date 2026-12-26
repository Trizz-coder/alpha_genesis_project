import { keccak256, toUtf8Bytes } from 'ethers';
import { FUNCTION_SELECTORS } from '../contract/source';

export const NATIVE_COIN = '0x0000000000000000000000000000000000000000';
// Sepolia testnet deployments (Dec 26, 2026) — testnet only, no real reserves yet.
export const SEPOLIA_AGW_BASKET_ADDRESS = '0x5A115eF87C50d4e1E510Aedcc3A44053cdf3CF49';
export const SEPOLIA_AGWE_ADDRESS = '0x576AD0b1b61a3dc77860adE1f50E15b522a3Ef02';
export const SEPOLIA_AGWB_ADDRESS = '0x6e0e0b08766A908eE248ab43266A1FEBb8e3C07B';
export const CONTRACT_ADDRESS = SEPOLIA_AGW_BASKET_ADDRESS;

export interface SimAccount {
  address: string;
  label: string;
  role: string;
}

export interface AssetMeta {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  isNative: boolean;
}

export interface EmittedEvent {
  name: 'AssetSupportUpdated' | 'Wrapped' | 'Unwrapped' | 'Transfer' | 'Approval' | 'OwnershipTransferred';
  args: Record<string, string>;
}

export interface TxRecord {
  id: string;
  txHash?: string;
  blockNumber: number;
  timestamp: string;
  caller: string;
  fnName: string;
  calldata: string;
  valueWei: string;
  status: 'Success' | 'Reverted';
  revertReason?: string;
  gasUsed: number;
  events: EmittedEvent[];
  note?: string;
}

export function getEvmTxHash(tx: Pick<TxRecord, 'id' | 'blockNumber' | 'caller' | 'fnName' | 'calldata' | 'txHash'>): string {
  if (tx.txHash && /^0x[0-9a-fA-F]{64}$/.test(tx.txHash)) {
    return tx.txHash;
  }
  return keccak256(
    toUtf8Bytes(`${tx.id}|${tx.blockNumber}|${tx.caller.toLowerCase()}|${tx.fnName}|${tx.calldata}`)
  );
}

export interface EvmState {
  blockNumber: number;
  owner: string;
  activeCaller: string;
  contractNativeBalance: string; // includes forced/untracked ETH if receive() didn't mint
  assets: AssetMeta[];
  accounts: SimAccount[];
  supportedAssets: Record<string, boolean>;
  lockedBalances: Record<string, string>; // asset -> uint256 string
  userAssetClaims: Record<string, Record<string, string>>; // user -> asset -> uint256 string
  agwBalances: Record<string, string>; // user -> uint256 string
  agwTotalSupply: string;
  externalBalances: Record<string, Record<string, string>>; // user -> asset -> uint256 string
  externalAllowances: Record<string, Record<string, string>>; // user -> token -> uint256 string
  txLog: TxRecord[];
  callerMigratedToOwner?: boolean;
}

const STORAGE_KEY = 'alpha_genesis_wrapper_evm_v2_travis_owner';

export const DEFAULT_ACCOUNTS: SimAccount[] = [
  {
    address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
    label: 'Travis Bartlett (Owner)',
    role: 'initialOwner',
  },
  {
    address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    label: 'Test Depositor',
    role: 'Depositor',
  },
  {
    address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
    label: 'Test Recipient',
    role: 'Recipient',
  },
];

export const DEFAULT_ASSETS: AssetMeta[] = [
  {
    address: NATIVE_COIN,
    symbol: 'ETH',
    name: 'Native Ether',
    decimals: 18,
    isNative: true,
  },
  {
    address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    symbol: 'WETH',
    name: 'Wrapped Ether',
    decimals: 18,
    isNative: false,
  },
  {
    address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599',
    symbol: 'WBTC',
    name: 'Wrapped Bitcoin',
    decimals: 8,
    isNative: false,
  },
  {
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    isNative: false,
  },
  {
    address: SEPOLIA_AGW_BASKET_ADDRESS,
    symbol: 'AGW',
    name: 'Alpha Genesis Wrapped (Sepolia basket)',
    decimals: 18,
    isNative: false,
  },
  {
    address: SEPOLIA_AGWE_ADDRESS,
    symbol: 'AGWE',
    name: 'Alpha Genesis Wrapped Ethereum',
    decimals: 18,
    isNative: false,
  },
  {
    address: SEPOLIA_AGWB_ADDRESS,
    symbol: 'AGWB',
    name: 'Alpha Genesis Wrapped Bitcoin',
    decimals: 8,
    isNative: false,
  },
];

export function parseUnits(input: string, decimals: number): bigint {
  const cleaned = input.trim();
  if (!cleaned || !/^\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error('Enter a valid non-negative numeric amount');
  }
  const [wholePart, fracPart = ''] = cleaned.split('.');
  if (fracPart.length > decimals) {
    throw new Error(`Too many decimal places (max ${decimals})`);
  }
  const paddedFrac = fracPart.padEnd(decimals, '0');
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+/, '') || '0';
  return BigInt(combined);
}

export function formatUnits(value: string | bigint, decimals: number, maxFraction = 6): string {
  const big = typeof value === 'bigint' ? value : BigInt(value || '0');
  if (big === 0n) return '0';
  const base = 10n ** BigInt(decimals);
  const whole = big / base;
  const rem = big % base;
  if (rem === 0n) return whole.toLocaleString('en-US');
  const fracRaw = rem.toString().padStart(decimals, '0');
  const sliced = fracRaw.slice(0, maxFraction).replace(/0+$/, '');
  if (!sliced) {
    return `${whole.toLocaleString('en-US')} (<1e-${maxFraction})`;
  }
  return `${whole.toLocaleString('en-US')}.${sliced}`;
}

export function shortAddr(addr: string): string {
  if (!addr) return '';
  if (addr === NATIVE_COIN) return 'address(0)';
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function pad32(hexWithoutPrefix: string): string {
  return hexWithoutPrefix.toLowerCase().replace(/^0x/, '').padStart(64, '0');
}

export function buildCalldata(fnName: string, args: (string | boolean | bigint)[] = []): string {
  const selector = FUNCTION_SELECTORS[fnName] ?? '0x';
  if (selector === '0x') return '0x';
  const encoded = args
    .map((arg) => {
      if (typeof arg === 'boolean') return pad32(arg ? '1' : '0');
      if (typeof arg === 'bigint') return pad32(arg.toString(16));
      if (arg.startsWith('0x')) return pad32(arg);
      return pad32(BigInt(arg).toString(16));
    })
    .join('');
  return `${selector}${encoded}`;
}

export function createInitialEvmState(): EvmState {
  const owner = DEFAULT_ACCOUNTS[0].address;
  const testDepositor = DEFAULT_ACCOUNTS[1].address;
  const testRecipient = DEFAULT_ACCOUNTS[2].address;

  const weth = DEFAULT_ASSETS[1].address;
  const wbtc = DEFAULT_ASSETS[2].address;
  const usdc = DEFAULT_ASSETS[3].address;

  return {
    blockNumber: 21450810,
    owner,
    activeCaller: owner, // Travis Bartlett (Owner) is the default signer; test accounts are opt-in
    callerMigratedToOwner: true,
    contractNativeBalance: '0',
    assets: DEFAULT_ASSETS,
    accounts: DEFAULT_ACCOUNTS,
    supportedAssets: {
      [NATIVE_COIN]: true,
      [weth]: true,
      [wbtc]: false,
      [usdc]: false,
      [SEPOLIA_AGW_BASKET_ADDRESS]: true,
      [SEPOLIA_AGWE_ADDRESS]: true,
      [SEPOLIA_AGWB_ADDRESS]: true,
    },
    lockedBalances: {
      [NATIVE_COIN]: '0',
      [weth]: '0',
      [wbtc]: '0',
      [usdc]: '0',
      [SEPOLIA_AGW_BASKET_ADDRESS]: '0',
      [SEPOLIA_AGWE_ADDRESS]: '0',
      [SEPOLIA_AGWB_ADDRESS]: '0',
    },
    userAssetClaims: {
      [owner]: {},
      [testDepositor]: {},
      [testRecipient]: {},
    },
    agwBalances: {
      [owner]: '0',
      [testDepositor]: '0',
      [testRecipient]: '0',
    },
    agwTotalSupply: '0',
    externalBalances: {
      [owner]: {
        [NATIVE_COIN]: (25n * 10n ** 18n).toString(),
        [weth]: (10n * 10n ** 18n).toString(),
        [wbtc]: (2n * 10n ** 8n).toString(),
        [usdc]: (25000n * 10n ** 6n).toString(),
      },
      [testDepositor]: {
        [NATIVE_COIN]: (18n * 10n ** 18n).toString(),
        [weth]: (12n * 10n ** 18n).toString(),
        [wbtc]: (5n * 10n ** 8n).toString(),
        [usdc]: (50000n * 10n ** 6n).toString(),
      },
      [testRecipient]: {
        [NATIVE_COIN]: (10n * 10n ** 18n).toString(),
        [weth]: (4n * 10n ** 18n).toString(),
        [wbtc]: (1n * 10n ** 8n).toString(),
        [usdc]: (15000n * 10n ** 6n).toString(),
      },
    },
    externalAllowances: {
      [owner]: {},
      [testDepositor]: {
        [weth]: (5n * 10n ** 18n).toString(),
      },
      [testRecipient]: {},
    },
    txLog: [
      {
        id: 'tx-genesis-0',
        blockNumber: 21450808,
        timestamp: '09:00:00',
        caller: owner,
        fnName: 'constructor(initialOwner)',
        calldata: pad32(owner),
        valueWei: '0',
        status: 'Success',
        gasUsed: 1428190,
        events: [
          {
            name: 'OwnershipTransferred',
            args: { previousOwner: NATIVE_COIN, newOwner: owner },
          },
        ],
        note: 'Deployed AlphaGenesisWrapper ("Alpha Genesis Wrapped", "AGW"); NATIVE_COIN supported by default.',
      },
      {
        id: 'tx-genesis-1',
        blockNumber: 21450809,
        timestamp: '09:00:12',
        caller: owner,
        fnName: 'setSupportedAsset(WETH, true)',
        calldata: buildCalldata('setSupportedAsset', [weth, true]),
        valueWei: '0',
        status: 'Success',
        gasUsed: 46218,
        events: [
          {
            name: 'AssetSupportUpdated',
            args: { asset: weth, supported: 'true' },
          },
        ],
        note: 'Owner enabled wrapping for WETH (18 decimals). WBTC and USDC remain disabled by default.',
      },
    ],
  };
}

export function loadEvmState(): EvmState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialEvmState();
    const parsed = JSON.parse(raw) as EvmState;
    if (!parsed || !parsed.owner || !parsed.assets) return createInitialEvmState();
    // One-time migration: older saved state defaulted the signer to the
    // Test Depositor (0x7099...79C8), so owner-only calls reverted with
    // OwnableUnauthorizedAccount. Align the signer to the contract owner.
    if (!parsed.callerMigratedToOwner) {
      parsed.activeCaller = parsed.owner;
      parsed.callerMigratedToOwner = true;
    }
    // Sepolia defaults migration (Dec 26, 2026): correct any saved custom
    // asset whose address is a deployed Sepolia token but whose label was
    // typed wrong (e.g. AGWE address labelled AGWB), add missing defaults,
    // and show them enabled. Address is the source of truth, not the label.
    parsed.supportedAssets = parsed.supportedAssets || {};
    parsed.lockedBalances = parsed.lockedBalances || {};
    for (const def of DEFAULT_ASSETS.slice(4)) {
      const existing = parsed.assets.find(
        (a) => a.address.toLowerCase() === def.address.toLowerCase()
      );
      if (existing) {
        existing.address = def.address;
        existing.symbol = def.symbol;
        existing.name = def.name;
        existing.decimals = def.decimals;
        existing.isNative = def.isNative;
      } else {
        parsed.assets.push({ ...def });
      }
      parsed.supportedAssets[def.address] = true;
      if (parsed.lockedBalances[def.address] === undefined) {
        parsed.lockedBalances[def.address] = '0';
      }
    }
    return parsed;
  } catch {
    return createInitialEvmState();
  }
}

export function saveEvmState(state: EvmState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota issues
  }
}

export function resetEvmState(): EvmState {
  const initial = createInitialEvmState();
  saveEvmState(initial);
  return initial;
}

function nowTime(): string {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

function cloneState(state: EvmState): EvmState {
  return JSON.parse(JSON.stringify(state)) as EvmState;
}

function getBig(map: Record<string, string> | undefined, key: string): bigint {
  return BigInt((map && map[key]) || '0');
}

export interface ExecutionResult {
  nextState: EvmState;
  tx: TxRecord;
}

export function execSetSupportedAsset(
  state: EvmState,
  assetAddress: string,
  supported: boolean
): ExecutionResult {
  const next = cloneState(state);
  next.blockNumber += 1;
  const caller = next.activeCaller;
  const calldata = buildCalldata('setSupportedAsset', [assetAddress, supported]);

  if (caller.toLowerCase() !== next.owner.toLowerCase()) {
    const tx: TxRecord = {
      id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      blockNumber: next.blockNumber,
      timestamp: nowTime(),
      caller,
      fnName: `setSupportedAsset(${shortAddr(assetAddress)}, ${supported})`,
      calldata,
      valueWei: '0',
      status: 'Reverted',
      revertReason: `OwnableUnauthorizedAccount(${shortAddr(caller)}) — only the contract owner (Travis Bartlett, ${shortAddr(next.owner)}) can do this. Switch Active Signer to Travis Bartlett (Owner) and retry.`,
      gasUsed: 24110,
      events: [],
    };
    next.txLog = [tx, ...next.txLog];
    return { nextState: next, tx };
  }

  next.supportedAssets[assetAddress] = supported;
  const tx: TxRecord = {
    id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    fnName: `setSupportedAsset(${shortAddr(assetAddress)}, ${supported})`,
    calldata,
    valueWei: '0',
    status: 'Success',
    gasUsed: 46105,
    events: [
      {
        name: 'AssetSupportUpdated',
        args: { asset: assetAddress, supported: String(supported) },
      },
    ],
  };
  next.txLog = [tx, ...next.txLog];
  return { nextState: next, tx };
}

export function execWrapNative(state: EvmState, amountWei: bigint): ExecutionResult {
  const next = cloneState(state);
  next.blockNumber += 1;
  const caller = next.activeCaller;
  const calldata = buildCalldata('wrapNative');

  const fail = (reason: string): ExecutionResult => {
    const tx: TxRecord = {
      id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      blockNumber: next.blockNumber,
      timestamp: nowTime(),
      caller,
      fnName: 'wrapNative()',
      calldata,
      valueWei: amountWei.toString(),
      status: 'Reverted',
      revertReason: reason,
      gasUsed: 26340,
      events: [],
    };
    next.txLog = [tx, ...next.txLog];
    return { nextState: next, tx };
  };

  const callerEth = getBig(next.externalBalances[caller], NATIVE_COIN);
  if (callerEth < amountWei) {
    return fail('Insufficient external ETH balance in caller account');
  }
  if (!next.supportedAssets[NATIVE_COIN]) {
    return fail('Native coin not supported');
  }
  if (amountWei <= 0n) {
    return fail('Amount must be > 0');
  }

  next.externalBalances[caller][NATIVE_COIN] = (callerEth - amountWei).toString();
  next.contractNativeBalance = (BigInt(next.contractNativeBalance) + amountWei).toString();
  next.lockedBalances[NATIVE_COIN] = (getBig(next.lockedBalances, NATIVE_COIN) + amountWei).toString();

  next.userAssetClaims[caller] = next.userAssetClaims[caller] || {};
  next.userAssetClaims[caller][NATIVE_COIN] = (
    getBig(next.userAssetClaims[caller], NATIVE_COIN) + amountWei
  ).toString();

  next.agwBalances[caller] = (getBig(next.agwBalances, caller) + amountWei).toString();
  next.agwTotalSupply = (BigInt(next.agwTotalSupply) + amountWei).toString();

  const tx: TxRecord = {
    id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    fnName: 'wrapNative()',
    calldata,
    valueWei: amountWei.toString(),
    status: 'Success',
    gasUsed: 91420,
    events: [
      {
        name: 'Transfer',
        args: { from: NATIVE_COIN, to: caller, value: amountWei.toString() },
      },
      {
        name: 'Wrapped',
        args: {
          user: caller,
          asset: NATIVE_COIN,
          amount: amountWei.toString(),
          minted: amountWei.toString(),
        },
      },
    ],
  };
  next.txLog = [tx, ...next.txLog];
  return { nextState: next, tx };
}

export function execReceiveNative(state: EvmState, amountWei: bigint): ExecutionResult {
  const next = cloneState(state);
  next.blockNumber += 1;
  const caller = next.activeCaller;

  const callerEth = getBig(next.externalBalances[caller], NATIVE_COIN);
  if (callerEth < amountWei) {
    const tx: TxRecord = {
      id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      blockNumber: next.blockNumber,
      timestamp: nowTime(),
      caller,
      fnName: 'receive() [direct ETH transfer]',
      calldata: '0x',
      valueWei: amountWei.toString(),
      status: 'Reverted',
      revertReason: 'Insufficient external ETH balance in caller account',
      gasUsed: 21000,
      events: [],
    };
    next.txLog = [tx, ...next.txLog];
    return { nextState: next, tx };
  }

  // receive() transfers ETH regardless, and only wraps if (supportedAssets[NATIVE_COIN] && msg.value > 0)
  next.externalBalances[caller][NATIVE_COIN] = (callerEth - amountWei).toString();
  next.contractNativeBalance = (BigInt(next.contractNativeBalance) + amountWei).toString();

  const events: EmittedEvent[] = [];
  let note: string | undefined;

  if (next.supportedAssets[NATIVE_COIN] && amountWei > 0n) {
    next.lockedBalances[NATIVE_COIN] = (getBig(next.lockedBalances, NATIVE_COIN) + amountWei).toString();
    next.userAssetClaims[caller] = next.userAssetClaims[caller] || {};
    next.userAssetClaims[caller][NATIVE_COIN] = (
      getBig(next.userAssetClaims[caller], NATIVE_COIN) + amountWei
    ).toString();
    next.agwBalances[caller] = (getBig(next.agwBalances, caller) + amountWei).toString();
    next.agwTotalSupply = (BigInt(next.agwTotalSupply) + amountWei).toString();
    events.push(
      { name: 'Transfer', args: { from: NATIVE_COIN, to: caller, value: amountWei.toString() } },
      {
        name: 'Wrapped',
        args: {
          user: caller,
          asset: NATIVE_COIN,
          amount: amountWei.toString(),
          minted: amountWei.toString(),
        },
      }
    );
  } else {
    note =
      'receive() succeeded WITHOUT minting AGW or crediting userAssetClaims because supportedAssets[address(0)] is false or msg.value == 0. ETH is now untracked in contract balance.';
  }

  const tx: TxRecord = {
    id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    fnName: 'receive() [direct ETH transfer]',
    calldata: '0x',
    valueWei: amountWei.toString(),
    status: 'Success',
    gasUsed: events.length > 0 ? 89310 : 23410,
    events,
    note,
  };
  next.txLog = [tx, ...next.txLog];
  return { nextState: next, tx };
}

export function execApproveERC20(
  state: EvmState,
  tokenAddress: string,
  amountRaw: bigint
): ExecutionResult {
  const next = cloneState(state);
  next.blockNumber += 1;
  const caller = next.activeCaller;
  const asset = next.assets.find((a) => a.address === tokenAddress);

  next.externalAllowances[caller] = next.externalAllowances[caller] || {};
  next.externalAllowances[caller][tokenAddress] = amountRaw.toString();

  const tx: TxRecord = {
    id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    fnName: `${asset?.symbol || shortAddr(tokenAddress)}.approve(AGW, ${amountRaw.toString()})`,
    calldata: buildCalldata('approve', [CONTRACT_ADDRESS, amountRaw]),
    valueWei: '0',
    status: 'Success',
    gasUsed: 46080,
    events: [
      {
        name: 'Approval',
        args: { owner: caller, spender: CONTRACT_ADDRESS, value: amountRaw.toString() },
      },
    ],
  };
  next.txLog = [tx, ...next.txLog];
  return { nextState: next, tx };
}

export function execWrapERC20(
  state: EvmState,
  tokenAddress: string,
  amountRaw: bigint
): ExecutionResult {
  const next = cloneState(state);
  next.blockNumber += 1;
  const caller = next.activeCaller;
  const asset = next.assets.find((a) => a.address === tokenAddress);
  const calldata = buildCalldata('wrapERC20', [tokenAddress, amountRaw]);

  const fail = (reason: string): ExecutionResult => {
    const tx: TxRecord = {
      id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      blockNumber: next.blockNumber,
      timestamp: nowTime(),
      caller,
      fnName: `wrapERC20(${asset?.symbol || shortAddr(tokenAddress)}, ${amountRaw.toString()})`,
      calldata,
      valueWei: '0',
      status: 'Reverted',
      revertReason: reason,
      gasUsed: 29450,
      events: [],
    };
    next.txLog = [tx, ...next.txLog];
    return { nextState: next, tx };
  };

  if (tokenAddress === NATIVE_COIN) {
    return fail('Use wrapNative');
  }
  if (!next.supportedAssets[tokenAddress]) {
    return fail('Asset not supported');
  }
  if (amountRaw <= 0n) {
    return fail('Amount must be > 0');
  }

  const allowance = getBig(next.externalAllowances[caller], tokenAddress);
  if (allowance < amountRaw) {
    return fail(`ERC20InsufficientAllowance(${shortAddr(CONTRACT_ADDRESS)}, ${allowance.toString()}, ${amountRaw.toString()})`);
  }

  const bal = getBig(next.externalBalances[caller], tokenAddress);
  if (bal < amountRaw) {
    return fail(`ERC20InsufficientBalance(${shortAddr(caller)}, ${bal.toString()}, ${amountRaw.toString()})`);
  }

  next.externalAllowances[caller][tokenAddress] = (allowance - amountRaw).toString();
  next.externalBalances[caller][tokenAddress] = (bal - amountRaw).toString();
  next.lockedBalances[tokenAddress] = (getBig(next.lockedBalances, tokenAddress) + amountRaw).toString();

  next.userAssetClaims[caller] = next.userAssetClaims[caller] || {};
  next.userAssetClaims[caller][tokenAddress] = (
    getBig(next.userAssetClaims[caller], tokenAddress) + amountRaw
  ).toString();

  next.agwBalances[caller] = (getBig(next.agwBalances, caller) + amountRaw).toString();
  next.agwTotalSupply = (BigInt(next.agwTotalSupply) + amountRaw).toString();

  const note =
    asset && asset.decimals !== 18
      ? `Note: ${asset.symbol} uses ${asset.decimals} decimals while AGW uses 18 decimals. ${formatUnits(amountRaw, asset.decimals)} ${asset.symbol} (${amountRaw.toString()} raw) minted ${amountRaw.toString()} wei of AGW (${formatUnits(amountRaw, 18, 12)} AGW).`
      : undefined;

  const tx: TxRecord = {
    id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    fnName: `wrapERC20(${asset?.symbol || shortAddr(tokenAddress)}, ${amountRaw.toString()})`,
    calldata,
    valueWei: '0',
    status: 'Success',
    gasUsed: 118320,
    events: [
      {
        name: 'Transfer',
        args: { from: NATIVE_COIN, to: caller, value: amountRaw.toString() },
      },
      {
        name: 'Wrapped',
        args: {
          user: caller,
          asset: tokenAddress,
          amount: amountRaw.toString(),
          minted: amountRaw.toString(),
        },
      },
    ],
    note,
  };
  next.txLog = [tx, ...next.txLog];
  return { nextState: next, tx };
}

export function execUnwrap(
  state: EvmState,
  assetAddress: string,
  amountRaw: bigint
): ExecutionResult {
  const next = cloneState(state);
  next.blockNumber += 1;
  const caller = next.activeCaller;
  const asset = next.assets.find((a) => a.address === assetAddress);
  const calldata = buildCalldata('unwrap', [assetAddress, amountRaw]);

  const fail = (reason: string): ExecutionResult => {
    const tx: TxRecord = {
      id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      blockNumber: next.blockNumber,
      timestamp: nowTime(),
      caller,
      fnName: `unwrap(${asset?.symbol || shortAddr(assetAddress)}, ${amountRaw.toString()})`,
      calldata,
      valueWei: '0',
      status: 'Reverted',
      revertReason: reason,
      gasUsed: 31200,
      events: [],
    };
    next.txLog = [tx, ...next.txLog];
    return { nextState: next, tx };
  };

  if (amountRaw <= 0n) {
    return fail('Amount must be > 0');
  }
  const agwBal = getBig(next.agwBalances, caller);
  if (agwBal < amountRaw) {
    return fail('Insufficient AGW balance');
  }
  const claim = getBig(next.userAssetClaims[caller], assetAddress);
  if (claim < amountRaw) {
    return fail('Insufficient claim for asset');
  }
  const locked = getBig(next.lockedBalances, assetAddress);
  if (locked < amountRaw) {
    return fail('Insufficient vault liquidity');
  }

  next.userAssetClaims[caller][assetAddress] = (claim - amountRaw).toString();
  next.lockedBalances[assetAddress] = (locked - amountRaw).toString();
  next.agwBalances[caller] = (agwBal - amountRaw).toString();
  next.agwTotalSupply = (BigInt(next.agwTotalSupply) - amountRaw).toString();

  if (assetAddress === NATIVE_COIN) {
    next.contractNativeBalance = (BigInt(next.contractNativeBalance) - amountRaw).toString();
  }
  next.externalBalances[caller][assetAddress] = (
    getBig(next.externalBalances[caller], assetAddress) + amountRaw
  ).toString();

  const tx: TxRecord = {
    id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    fnName: `unwrap(${asset?.symbol || shortAddr(assetAddress)}, ${amountRaw.toString()})`,
    calldata,
    valueWei: '0',
    status: 'Success',
    gasUsed: assetAddress === NATIVE_COIN ? 74180 : 88940,
    events: [
      {
        name: 'Transfer',
        args: { from: caller, to: NATIVE_COIN, value: amountRaw.toString() },
      },
      {
        name: 'Unwrapped',
        args: {
          user: caller,
          asset: assetAddress,
          amount: amountRaw.toString(),
          burned: amountRaw.toString(),
        },
      },
    ],
  };
  next.txLog = [tx, ...next.txLog];
  return { nextState: next, tx };
}

export function execTransferAGW(
  state: EvmState,
  toAddress: string,
  amountWei: bigint
): ExecutionResult {
  const next = cloneState(state);
  next.blockNumber += 1;
  const caller = next.activeCaller;
  const calldata = buildCalldata('transfer', [toAddress, amountWei]);

  const fail = (reason: string): ExecutionResult => {
    const tx: TxRecord = {
      id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      blockNumber: next.blockNumber,
      timestamp: nowTime(),
      caller,
      fnName: `AGW.transfer(${shortAddr(toAddress)}, ${amountWei.toString()})`,
      calldata,
      valueWei: '0',
      status: 'Reverted',
      revertReason: reason,
      gasUsed: 25100,
      events: [],
    };
    next.txLog = [tx, ...next.txLog];
    return { nextState: next, tx };
  };

  if (toAddress === NATIVE_COIN) {
    return fail('ERC20InvalidReceiver(address(0))');
  }
  const senderBal = getBig(next.agwBalances, caller);
  if (senderBal < amountWei) {
    return fail(`ERC20InsufficientBalance(${shortAddr(caller)}, ${senderBal.toString()}, ${amountWei.toString()})`);
  }

  next.agwBalances[caller] = (senderBal - amountWei).toString();
  next.agwBalances[toAddress] = (getBig(next.agwBalances, toAddress) + amountWei).toString();

  const tx: TxRecord = {
    id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    fnName: `AGW.transfer(${shortAddr(toAddress)}, ${amountWei.toString()})`,
    calldata,
    valueWei: '0',
    status: 'Success',
    gasUsed: 51480,
    events: [
      {
        name: 'Transfer',
        args: { from: caller, to: toAddress, value: amountWei.toString() },
      },
    ],
    note: 'Standard ERC20 transfer moved AGW balance only; userAssetClaims remained with the original depositor.',
  };
  next.txLog = [tx, ...next.txLog];
  return { nextState: next, tx };
}

export function execTransferOwnership(state: EvmState, newOwner: string): ExecutionResult {
  const next = cloneState(state);
  next.blockNumber += 1;
  const caller = next.activeCaller;
  const calldata = buildCalldata('transferOwnership', [newOwner]);

  if (caller.toLowerCase() !== next.owner.toLowerCase()) {
    const tx: TxRecord = {
      id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      blockNumber: next.blockNumber,
      timestamp: nowTime(),
      caller,
      fnName: `transferOwnership(${shortAddr(newOwner)})`,
      calldata,
      valueWei: '0',
      status: 'Reverted',
      revertReason: `OwnableUnauthorizedAccount(${shortAddr(caller)}) — only the contract owner (Travis Bartlett, ${shortAddr(next.owner)}) can do this. Switch Active Signer to Travis Bartlett (Owner) and retry.`,
      gasUsed: 23810,
      events: [],
    };
    next.txLog = [tx, ...next.txLog];
    return { nextState: next, tx };
  }

  if (newOwner === NATIVE_COIN) {
    const tx: TxRecord = {
      id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      blockNumber: next.blockNumber,
      timestamp: nowTime(),
      caller,
      fnName: `transferOwnership(address(0))`,
      calldata,
      valueWei: '0',
      status: 'Reverted',
      revertReason: 'OwnableInvalidOwner(address(0))',
      gasUsed: 23900,
      events: [],
    };
    next.txLog = [tx, ...next.txLog];
    return { nextState: next, tx };
  }

  const prev = next.owner;
  next.owner = newOwner;
  const tx: TxRecord = {
    id: `tx-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    fnName: `transferOwnership(${shortAddr(newOwner)})`,
    calldata,
    valueWei: '0',
    status: 'Success',
    gasUsed: 31820,
    events: [
      {
        name: 'OwnershipTransferred',
        args: { previousOwner: prev, newOwner },
      },
    ],
  };
  next.txLog = [tx, ...next.txLog];
  return { nextState: next, tx };
}

export function addCustomAsset(state: EvmState, meta: AssetMeta): EvmState {
  const next = cloneState(state);
  if (next.assets.some((a) => a.address.toLowerCase() === meta.address.toLowerCase())) {
    return next;
  }
  next.assets.push(meta);
  next.supportedAssets[meta.address] = false;
  next.lockedBalances[meta.address] = '0';
  for (const acc of next.accounts) {
    next.externalBalances[acc.address] = next.externalBalances[acc.address] || {};
    next.externalBalances[acc.address][meta.address] = (
      1000n * 10n ** BigInt(meta.decimals)
    ).toString();
  }
  return next;
}

export function faucetAccount(state: EvmState, accountAddr: string, assetAddr: string, amountRaw: bigint): EvmState {
  const next = cloneState(state);
  next.externalBalances[accountAddr] = next.externalBalances[accountAddr] || {};
  next.externalBalances[accountAddr][assetAddr] = (
    getBig(next.externalBalances[accountAddr], assetAddr) + amountRaw
  ).toString();
  return next;
}

export interface EvmGasEstimate {
  estimatedGas: number;
  intrinsicGas: number;
  executionGas: number;
  calldataBytes: number;
  recommendedGasLimit: number;
  blockGasPct: number;
  gasPriceGwei: number;
  estimatedFeeEth: string;
  approveGas?: number;
  willRevert: boolean;
  revertReason?: string;
  note?: string;
}

export type EvmEstimateAction =
  | { type: 'wrapNative'; amountWei: bigint }
  | { type: 'receive'; amountWei: bigint }
  | { type: 'approve'; tokenAddress: string; amountRaw: bigint }
  | { type: 'wrapERC20'; tokenAddress: string; amountRaw: bigint }
  | { type: 'unwrap'; assetAddress: string; amountRaw: bigint }
  | { type: 'transfer'; toAddress: string; amountWei: bigint };

function computeCalldataGas(calldataHex: string): { calldataBytes: number; intrinsicGas: number } {
  const clean = calldataHex.replace(/^0x/i, '');
  const calldataBytes = Math.floor(clean.length / 2);
  let calldataGas = 0;
  for (let i = 0; i < calldataBytes; i++) {
    const byteHex = clean.slice(i * 2, i * 2 + 2);
    calldataGas += byteHex === '00' ? 4 : 16;
  }
  return {
    calldataBytes,
    intrinsicGas: 21_000 + calldataGas,
  };
}

export function estimateEvmAction(
  state: EvmState,
  action: EvmEstimateAction,
  gasPriceGwei = 15
): EvmGasEstimate {
  let res: ExecutionResult;
  if (action.type === 'wrapNative') {
    res = execWrapNative(state, action.amountWei);
  } else if (action.type === 'receive') {
    res = execReceiveNative(state, action.amountWei);
  } else if (action.type === 'approve') {
    res = execApproveERC20(state, action.tokenAddress, action.amountRaw);
  } else if (action.type === 'wrapERC20') {
    res = execWrapERC20(state, action.tokenAddress, action.amountRaw);
  } else if (action.type === 'unwrap') {
    res = execUnwrap(state, action.assetAddress, action.amountRaw);
  } else {
    res = execTransferAGW(state, action.toAddress, action.amountWei);
  }

  const gasUsed = res.tx.gasUsed;
  const { calldataBytes, intrinsicGas } = computeCalldataGas(res.tx.calldata);
  const executionGas = Math.max(0, gasUsed - intrinsicGas);
  const recommendedGasLimit = Math.ceil(gasUsed * 1.15);
  const blockGasPct = (gasUsed / 30_000_000) * 100;
  const estimatedFeeEth = ((gasUsed * gasPriceGwei) / 1e9).toFixed(6);
  const approveGas =
    action.type === 'wrapERC20' &&
    getBig(state.externalAllowances[state.activeCaller], action.tokenAddress) < action.amountRaw
      ? execApproveERC20(state, action.tokenAddress, action.amountRaw).tx.gasUsed
      : undefined;

  return {
    estimatedGas: gasUsed,
    intrinsicGas,
    executionGas,
    calldataBytes,
    recommendedGasLimit,
    blockGasPct,
    gasPriceGwei,
    estimatedFeeEth,
    approveGas,
    willRevert: res.tx.status === 'Reverted',
    revertReason: res.tx.revertReason,
    note: res.tx.note,
  };
}
