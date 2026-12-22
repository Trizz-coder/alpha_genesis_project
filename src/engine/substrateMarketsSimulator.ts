import {
  SubstrateAccount,
  randomBytes32Hex,
  sha256HexBytes32,
} from './substrateSimulator';

export type MarketKind = 'ZoneWrapped' | 'TokenizedEquity';

export interface MarketInstrumentState {
  ticker: string; // BoundedVec<u8, ConstU32<16>>, e.g. "wBTC", "wETH", "NVDA"
  owner: string; // AccountId32 SS58
  assetId: number;
  kind: MarketKind;
  oraclePriceUsdc: string; // integer in 1e6 USDC units (1_000_000 = $1.00)
  backedUnderlying: string; // integer in asset base units (1e6 scale)
  lastUpdated: number;
  active: boolean;
}

export interface IlpEscrowState {
  transferId: string; // [u8; 32] hex
  sender: string;
  recipient: string;
  assetId: number;
  amount: string; // integer base units (1e6 scale)
  executionCondition: string; // [u8; 32] hex
  expiresAt: number;
}

export interface MarketsPalletEvent {
  variant:
    | 'InstrumentRegistered'
    | 'OwnershipTransferred'
    | 'OraclePriceUpdated'
    | 'WrappedMinted'
    | 'WrappedBurned'
    | 'EquityTradeExecuted'
    | 'IlpSettlementPrepared'
    | 'IlpSettlementFulfilled';
  fields: Record<string, string>;
}

export interface MarketsExtrinsicLog {
  id: string;
  blockNumber: number;
  caller: string;
  callName: string;
  callIndex: number;
  weightRefTime: number;
  outcome: 'Ok' | 'Err';
  error?: string;
  events: MarketsPalletEvent[];
}

export interface SubstrateMarketsState {
  quoteAssetId: number; // 1984 (USDC, 6 decimals)
  instruments: Record<string, MarketInstrumentState>;
  ilpEscrows: Record<string, IlpEscrowState>;
  /** assetBalances[ss58][assetId] -> integer base units (1e6 scale) */
  assetBalances: Record<string, Record<number, string>>;
  logs: MarketsExtrinsicLog[];
}

const MARKETS_STORAGE_KEY = 'alpha_genesis_substrate_markets_v2_travis_owner';
export const QUOTE_ASSET_ID = 1984;
export const DEFAULT_PRICE_SCALE = 1_000_000n; // 1e6

function makeDefaultInstruments(accounts: SubstrateAccount[]): Record<string, MarketInstrumentState> {
  const travis = accounts[0]?.ss58 || '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY';
  const operator = accounts[1]?.ss58 || '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty';
  return {
    wBTC: {
      ticker: 'wBTC',
      owner: travis,
      assetId: 10,
      kind: 'ZoneWrapped',
      oraclePriceUsdc: '94250000000', // $94,250.000000
      backedUnderlying: '2500000', // 2.50 wBTC
      lastUpdated: 100,
      active: true,
    },
    wETH: {
      ticker: 'wETH',
      owner: travis,
      assetId: 11,
      kind: 'ZoneWrapped',
      oraclePriceUsdc: '3340000000', // $3,340.000000
      backedUnderlying: '15000000', // 15.00 wETH
      lastUpdated: 100,
      active: true,
    },
    NVDA: {
      ticker: 'NVDA',
      owner: operator,
      assetId: 201,
      kind: 'TokenizedEquity',
      oraclePriceUsdc: '138500000', // $138.500000
      backedUnderlying: '0',
      lastUpdated: 100,
      active: true,
    },
    AAPL: {
      ticker: 'AAPL',
      owner: operator,
      assetId: 202,
      kind: 'TokenizedEquity',
      oraclePriceUsdc: '229400000', // $229.400000
      backedUnderlying: '0',
      lastUpdated: 100,
      active: true,
    },
  };
}

export function createInitialMarketsState(accounts: SubstrateAccount[]): SubstrateMarketsState {
  const assetBalances: Record<string, Record<number, string>> = {};
  accounts.forEach((acc, idx) => {
    assetBalances[acc.ss58] = {
      [QUOTE_ASSET_ID]: idx === 0 ? '250000000000' : '50000000000', // $250k Travis (Owner) / $50k others
      10: idx === 0 ? '2500000' : '0',
      11: idx === 0 ? '15000000' : '0',
      201: idx === 1 ? '50000000' : '0',
      202: '0',
    };
  });

  return {
    quoteAssetId: QUOTE_ASSET_ID,
    instruments: makeDefaultInstruments(accounts),
    ilpEscrows: {},
    assetBalances,
    logs: [],
  };
}

export function loadSubstrateMarketsState(accounts: SubstrateAccount[]): SubstrateMarketsState {
  try {
    const raw = localStorage.getItem(MARKETS_STORAGE_KEY);
    if (!raw) return createInitialMarketsState(accounts);
    const parsed = JSON.parse(raw) as SubstrateMarketsState;
    if (!parsed || typeof parsed !== 'object' || !parsed.instruments) {
      return createInitialMarketsState(accounts);
    }
    return parsed;
  } catch {
    return createInitialMarketsState(accounts);
  }
}

export function saveSubstrateMarketsState(state: SubstrateMarketsState): void {
  try {
    localStorage.setItem(MARKETS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

export function resetSubstrateMarketsState(accounts: SubstrateAccount[]): SubstrateMarketsState {
  const fresh = createInitialMarketsState(accounts);
  saveSubstrateMarketsState(fresh);
  return fresh;
}

export function formatScaled1e6(rawStr: string, decimals = 2): string {
  try {
    const val = BigInt(rawStr || '0');
    const whole = val / 1_000_000n;
    const frac = (val % 1_000_000n).toString().padStart(6, '0').slice(0, decimals);
    const wholeFormatted = whole.toLocaleString('en-US');
    return decimals > 0 ? `${wholeFormatted}.${frac}` : wholeFormatted;
  } catch {
    return '0.00';
  }
}

export function parseScaled1e6(human: string): bigint {
  const clean = human.trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) {
    throw new Error('Enter a valid positive number');
  }
  const [whole, frac = ''] = clean.split('.');
  const paddedFrac = (frac + '000000').slice(0, 6);
  return BigInt(whole) * 1_000_000n + BigInt(paddedFrac);
}

function getBalance(state: SubstrateMarketsState, account: string, assetId: number): bigint {
  return BigInt(state.assetBalances[account]?.[assetId] || '0');
}

function setBalance(
  balances: Record<string, Record<number, string>>,
  account: string,
  assetId: number,
  amount: bigint
): Record<string, Record<number, string>> {
  return {
    ...balances,
    [account]: {
      ...(balances[account] || {}),
      [assetId]: amount.toString(),
    },
  };
}

function appendLog(
  state: SubstrateMarketsState,
  entry: Omit<MarketsExtrinsicLog, 'id'>
): SubstrateMarketsState {
  const log: MarketsExtrinsicLog = {
    ...entry,
    id: `${entry.callName}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  };
  return {
    ...state,
    logs: [log, ...state.logs].slice(0, 30),
  };
}

/** Call 0: register_instrument (ZoneAdminOrigin — simulated as RootOwner / first account) */
export function execRegisterInstrument(
  state: SubstrateMarketsState,
  params: {
    caller: string;
    zoneAdmin: string;
    blockNumber: number;
    ticker: string;
    owner: string;
    assetId: number;
    kind: MarketKind;
    initialPriceUsdc: bigint;
  }
): SubstrateMarketsState {
  const ticker = params.ticker.trim();
  if (params.caller !== params.zoneAdmin) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `register_instrument(${ticker})`,
      callIndex: 0,
      weightRefTime: 25_000_000,
      outcome: 'Err',
      error: 'BadOrigin (Requires ZoneAdminOrigin)',
      events: [],
    });
  }
  if (!ticker || ticker.length > 16 || params.initialPriceUsdc <= 0n) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `register_instrument(${ticker})`,
      callIndex: 0,
      weightRefTime: 25_000_000,
      outcome: 'Err',
      error: 'InvalidOraclePrice',
      events: [],
    });
  }

  const next: SubstrateMarketsState = {
    ...state,
    instruments: {
      ...state.instruments,
      [ticker]: {
        ticker,
        owner: params.owner,
        assetId: params.assetId,
        kind: params.kind,
        oraclePriceUsdc: params.initialPriceUsdc.toString(),
        backedUnderlying: '0',
        lastUpdated: params.blockNumber,
        active: true,
      },
    },
  };

  return appendLog(next, {
    blockNumber: params.blockNumber,
    caller: params.caller,
    callName: `register_instrument(${ticker}, #${params.assetId})`,
    callIndex: 0,
    weightRefTime: 25_000_000,
    outcome: 'Ok',
    events: [
      {
        variant: 'InstrumentRegistered',
        fields: {
          ticker,
          owner: params.owner,
          asset_id: String(params.assetId),
          kind: params.kind,
        },
      },
    ],
  });
}

/** Call 5: transfer_instrument_ownership (Signed extrinsic — no browser wallet needed) */
export function execTransferInstrumentOwnership(
  state: SubstrateMarketsState,
  params: {
    caller: string;
    blockNumber: number;
    ticker: string;
    newOwner: string;
  }
): SubstrateMarketsState {
  const inst = state.instruments[params.ticker];
  if (!inst) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `transfer_instrument_ownership(${params.ticker})`,
      callIndex: 5,
      weightRefTime: 20_000_000,
      outcome: 'Err',
      error: 'InstrumentNotFound',
      events: [],
    });
  }
  if (inst.owner !== params.caller) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `transfer_instrument_ownership(${params.ticker})`,
      callIndex: 5,
      weightRefTime: 20_000_000,
      outcome: 'Err',
      error: 'NotInstrumentOwner',
      events: [],
    });
  }

  const oldOwner = inst.owner;
  const next: SubstrateMarketsState = {
    ...state,
    instruments: {
      ...state.instruments,
      [params.ticker]: {
        ...inst,
        owner: params.newOwner,
      },
    },
  };

  return appendLog(next, {
    blockNumber: params.blockNumber,
    caller: params.caller,
    callName: `transfer_instrument_ownership(${params.ticker})`,
    callIndex: 5,
    weightRefTime: 20_000_000,
    outcome: 'Ok',
    events: [
      {
        variant: 'OwnershipTransferred',
        fields: {
          ticker: params.ticker,
          old_owner: oldOwner,
          new_owner: params.newOwner,
        },
      },
    ],
  });
}

/** Call 1: update_oracle_price */
export function execUpdateOraclePrice(
  state: SubstrateMarketsState,
  params: {
    caller: string;
    oracleAuthority: string;
    blockNumber: number;
    ticker: string;
    newPriceUsdc: bigint;
  }
): SubstrateMarketsState {
  if (params.caller !== params.oracleAuthority) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `update_oracle_price(${params.ticker})`,
      callIndex: 1,
      weightRefTime: 15_000_000,
      outcome: 'Err',
      error: 'BadOrigin (Requires OracleOrigin)',
      events: [],
    });
  }
  if (params.newPriceUsdc <= 0n) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `update_oracle_price(${params.ticker})`,
      callIndex: 1,
      weightRefTime: 15_000_000,
      outcome: 'Err',
      error: 'InvalidOraclePrice',
      events: [],
    });
  }
  const inst = state.instruments[params.ticker];
  if (!inst) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `update_oracle_price(${params.ticker})`,
      callIndex: 1,
      weightRefTime: 15_000_000,
      outcome: 'Err',
      error: 'InstrumentNotFound',
      events: [],
    });
  }

  const next: SubstrateMarketsState = {
    ...state,
    instruments: {
      ...state.instruments,
      [params.ticker]: {
        ...inst,
        oraclePriceUsdc: params.newPriceUsdc.toString(),
        lastUpdated: params.blockNumber,
      },
    },
  };

  return appendLog(next, {
    blockNumber: params.blockNumber,
    caller: params.caller,
    callName: `update_oracle_price(${params.ticker})`,
    callIndex: 1,
    weightRefTime: 15_000_000,
    outcome: 'Ok',
    events: [
      {
        variant: 'OraclePriceUpdated',
        fields: {
          ticker: params.ticker,
          price_usdc: `$${formatScaled1e6(params.newPriceUsdc.toString())}`,
        },
      },
    ],
  });
}

/** Call 6: mint_wrapped */
export function execMarketsMintWrapped(
  state: SubstrateMarketsState,
  params: {
    caller: string;
    blockNumber: number;
    ticker: string;
    recipient: string;
    amount: bigint;
  }
): SubstrateMarketsState {
  const inst = state.instruments[params.ticker];
  if (!inst) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `mint_wrapped(${params.ticker})`,
      callIndex: 6,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'InstrumentNotFound',
      events: [],
    });
  }
  if (!inst.active) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `mint_wrapped(${params.ticker})`,
      callIndex: 6,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'InstrumentInactive',
      events: [],
    });
  }
  if (inst.owner !== params.caller) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `mint_wrapped(${params.ticker})`,
      callIndex: 6,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'NotInstrumentOwner',
      events: [],
    });
  }
  if (params.amount <= 0n) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `mint_wrapped(${params.ticker})`,
      callIndex: 6,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'MathOverflow (Zero amount)',
      events: [],
    });
  }

  const nextBacked = BigInt(inst.backedUnderlying) + params.amount;
  const curBal = getBalance(state, params.recipient, inst.assetId);
  const nextBalances = setBalance(state.assetBalances, params.recipient, inst.assetId, curBal + params.amount);

  const next: SubstrateMarketsState = {
    ...state,
    assetBalances: nextBalances,
    instruments: {
      ...state.instruments,
      [params.ticker]: {
        ...inst,
        backedUnderlying: nextBacked.toString(),
      },
    },
  };

  return appendLog(next, {
    blockNumber: params.blockNumber,
    caller: params.caller,
    callName: `mint_wrapped(${params.ticker})`,
    callIndex: 6,
    weightRefTime: 35_000_000,
    outcome: 'Ok',
    events: [
      {
        variant: 'WrappedMinted',
        fields: {
          ticker: params.ticker,
          to: params.recipient,
          amount: formatScaled1e6(params.amount.toString(), 4),
          backed_underlying: formatScaled1e6(nextBacked.toString(), 4),
        },
      },
    ],
  });
}

/** Call 7: burn_wrapped */
export function execMarketsBurnWrapped(
  state: SubstrateMarketsState,
  params: {
    caller: string;
    blockNumber: number;
    ticker: string;
    from: string;
    amount: bigint;
  }
): SubstrateMarketsState {
  const inst = state.instruments[params.ticker];
  if (!inst) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `burn_wrapped(${params.ticker})`,
      callIndex: 7,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'InstrumentNotFound',
      events: [],
    });
  }
  if (inst.owner !== params.caller) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `burn_wrapped(${params.ticker})`,
      callIndex: 7,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'NotInstrumentOwner',
      events: [],
    });
  }
  const curBacked = BigInt(inst.backedUnderlying);
  if (params.amount > curBacked) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `burn_wrapped(${params.ticker})`,
      callIndex: 7,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'InsufficientBacking',
      events: [],
    });
  }
  const holderBal = getBalance(state, params.from, inst.assetId);
  if (params.amount > holderBal) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `burn_wrapped(${params.ticker})`,
      callIndex: 7,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'Assets::BalanceLow',
      events: [],
    });
  }

  const nextBacked = curBacked - params.amount;
  const nextBalances = setBalance(
    state.assetBalances,
    params.from,
    inst.assetId,
    holderBal - params.amount
  );

  const next: SubstrateMarketsState = {
    ...state,
    assetBalances: nextBalances,
    instruments: {
      ...state.instruments,
      [params.ticker]: {
        ...inst,
        backedUnderlying: nextBacked.toString(),
      },
    },
  };

  return appendLog(next, {
    blockNumber: params.blockNumber,
    caller: params.caller,
    callName: `burn_wrapped(${params.ticker})`,
    callIndex: 7,
    weightRefTime: 35_000_000,
    outcome: 'Ok',
    events: [
      {
        variant: 'WrappedBurned',
        fields: {
          ticker: params.ticker,
          from: params.from,
          amount: formatScaled1e6(params.amount.toString(), 4),
          backed_underlying: formatScaled1e6(nextBacked.toString(), 4),
        },
      },
    ],
  });
}

/** Call 2: trade_equity */
export function execTradeEquity(
  state: SubstrateMarketsState,
  params: {
    caller: string;
    blockNumber: number;
    ticker: string;
    isBuy: boolean;
    equityAmount: bigint;
    priceScale?: bigint;
  }
): SubstrateMarketsState {
  const inst = state.instruments[params.ticker];
  if (!inst) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `trade_equity(${params.ticker})`,
      callIndex: 2,
      weightRefTime: 45_000_000,
      outcome: 'Err',
      error: 'InstrumentNotFound',
      events: [],
    });
  }
  if (!inst.active) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `trade_equity(${params.ticker})`,
      callIndex: 2,
      weightRefTime: 45_000_000,
      outcome: 'Err',
      error: 'InstrumentInactive',
      events: [],
    });
  }
  const scale = params.priceScale ?? DEFAULT_PRICE_SCALE;
  if (scale <= 0n || params.equityAmount <= 0n) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `trade_equity(${params.ticker})`,
      callIndex: 2,
      weightRefTime: 45_000_000,
      outcome: 'Err',
      error: 'MathOverflow',
      events: [],
    });
  }

  const quoteAmount = (params.equityAmount * BigInt(inst.oraclePriceUsdc)) / scale;
  const traderQuoteBal = getBalance(state, params.caller, state.quoteAssetId);
  const traderEquityBal = getBalance(state, params.caller, inst.assetId);

  let nextBalances = state.assetBalances;
  if (params.isBuy) {
    if (traderQuoteBal < quoteAmount) {
      return appendLog(state, {
        blockNumber: params.blockNumber,
        caller: params.caller,
        callName: `trade_equity(${params.ticker}, BUY)`,
        callIndex: 2,
        weightRefTime: 45_000_000,
        outcome: 'Err',
        error: 'Assets::BalanceLow (Insufficient USDC)',
        events: [],
      });
    }
    nextBalances = setBalance(
      nextBalances,
      params.caller,
      state.quoteAssetId,
      traderQuoteBal - quoteAmount
    );
    nextBalances = setBalance(
      nextBalances,
      params.caller,
      inst.assetId,
      traderEquityBal + params.equityAmount
    );
  } else {
    if (traderEquityBal < params.equityAmount) {
      return appendLog(state, {
        blockNumber: params.blockNumber,
        caller: params.caller,
        callName: `trade_equity(${params.ticker}, SELL)`,
        callIndex: 2,
        weightRefTime: 45_000_000,
        outcome: 'Err',
        error: `Assets::BalanceLow (Insufficient ${params.ticker})`,
        events: [],
      });
    }
    nextBalances = setBalance(
      nextBalances,
      params.caller,
      inst.assetId,
      traderEquityBal - params.equityAmount
    );
    nextBalances = setBalance(
      nextBalances,
      params.caller,
      state.quoteAssetId,
      traderQuoteBal + quoteAmount
    );
  }

  return appendLog(
    {
      ...state,
      assetBalances: nextBalances,
    },
    {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: `trade_equity(${params.ticker}, ${params.isBuy ? 'BUY' : 'SELL'})`,
      callIndex: 2,
      weightRefTime: 45_000_000,
      outcome: 'Ok',
      events: [
        {
          variant: 'EquityTradeExecuted',
          fields: {
            trader: params.caller,
            ticker: params.ticker,
            is_buy: String(params.isBuy),
            equity_amount: formatScaled1e6(params.equityAmount.toString(), 4),
            quote_amount: `$${formatScaled1e6(quoteAmount.toString(), 2)}`,
          },
        },
      ],
    }
  );
}

/** Call 3: ilp_prepare */
export function execMarketsIlpPrepare(
  state: SubstrateMarketsState,
  params: {
    caller: string;
    blockNumber: number;
    transferId?: string;
    recipient: string;
    assetId: number;
    amount: bigint;
    executionCondition: string;
    timeoutBlocks: number;
  }
): SubstrateMarketsState {
  const transferId = (params.transferId || randomBytes32Hex()).toLowerCase();
  if (state.ilpEscrows[transferId]) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: 'ilp_prepare()',
      callIndex: 3,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'EscrowAlreadyExists',
      events: [],
    });
  }

  const senderBal = getBalance(state, params.caller, params.assetId);
  if (params.amount <= 0n || senderBal < params.amount) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: 'ilp_prepare()',
      callIndex: 3,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'Assets::BalanceLow',
      events: [],
    });
  }

  const expiresAt = params.blockNumber + Math.max(1, params.timeoutBlocks);
  const nextBalances = setBalance(
    state.assetBalances,
    params.caller,
    params.assetId,
    senderBal - params.amount
  );

  const next: SubstrateMarketsState = {
    ...state,
    assetBalances: nextBalances,
    ilpEscrows: {
      ...state.ilpEscrows,
      [transferId]: {
        transferId,
        sender: params.caller,
        recipient: params.recipient,
        assetId: params.assetId,
        amount: params.amount.toString(),
        executionCondition: params.executionCondition.toLowerCase(),
        expiresAt,
      },
    },
  };

  return appendLog(next, {
    blockNumber: params.blockNumber,
    caller: params.caller,
    callName: 'ilp_prepare()',
    callIndex: 3,
    weightRefTime: 35_000_000,
    outcome: 'Ok',
    events: [
      {
        variant: 'IlpSettlementPrepared',
        fields: {
          transfer_id: `${transferId.slice(0, 12)}...`,
          sender: params.caller,
          asset_id: String(params.assetId),
          amount: formatScaled1e6(params.amount.toString(), 4),
          condition: `${params.executionCondition.slice(0, 12)}...`,
        },
      },
    ],
  });
}

/** Call 4: ilp_fulfill */
export function execMarketsIlpFulfill(
  state: SubstrateMarketsState,
  params: {
    caller: string;
    blockNumber: number;
    transferId: string;
    fulfillment: string;
  }
): SubstrateMarketsState {
  const key = params.transferId.trim().toLowerCase();
  const escrow = state.ilpEscrows[key];
  if (!escrow) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: 'ilp_fulfill()',
      callIndex: 4,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'EscrowNotFound',
      events: [],
    });
  }
  if (params.blockNumber > escrow.expiresAt) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: 'ilp_fulfill()',
      callIndex: 4,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'EscrowExpired',
      events: [],
    });
  }

  const computedHash = sha256HexBytes32(params.fulfillment.trim()).toLowerCase();
  if (computedHash !== escrow.executionCondition.toLowerCase()) {
    return appendLog(state, {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: 'ilp_fulfill()',
      callIndex: 4,
      weightRefTime: 35_000_000,
      outcome: 'Err',
      error: 'InvalidPreimage',
      events: [],
    });
  }

  const remainingEscrows = { ...state.ilpEscrows };
  delete remainingEscrows[key];

  const recipientBal = getBalance(state, escrow.recipient, escrow.assetId);
  const nextBalances = setBalance(
    state.assetBalances,
    escrow.recipient,
    escrow.assetId,
    recipientBal + BigInt(escrow.amount)
  );

  return appendLog(
    {
      ...state,
      assetBalances: nextBalances,
      ilpEscrows: remainingEscrows,
    },
    {
      blockNumber: params.blockNumber,
      caller: params.caller,
      callName: 'ilp_fulfill()',
      callIndex: 4,
      weightRefTime: 35_000_000,
      outcome: 'Ok',
      events: [
        {
          variant: 'IlpSettlementFulfilled',
          fields: {
            transfer_id: `${key.slice(0, 12)}...`,
            fulfillment: `${params.fulfillment.slice(0, 12)}...`,
          },
        },
      ],
    }
  );
}
