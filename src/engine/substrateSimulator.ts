import { formatUnits, parseUnits } from './evmSimulator';

export const EPOCH_LENGTH_BLOCKS = 100;
const MAX_U128 = (1n << 128n) - 1n;
const STORAGE_KEY = 'alpha_genesis_substrate_v3_travis_owner';

export type DomainId = 1 | 2 | 3 | 4;

export const DOMAIN_LABELS: Record<DomainId, string> = {
  1: 'Bitcoin (L1)',
  2: 'Ethereum (L1)',
  3: 'CosmosZone',
  4: 'ILP',
};

export interface SubstrateAccount {
  ss58: string;
  label: string;
  uriHint: string;
}

export interface ParachainAssetMeta {
  assetId: number;
  symbol: string;
  name: string;
  decimals: number;
}

export interface AssetConfigState {
  maxSupplyCap: string;
  epochMintLimit: string;
  mintedThisEpoch: string;
  lastEpochBlock: number;
  paused: boolean;
}

export interface UserClaimState {
  claimId: string; // 0x + 64 hex chars
  owner: string;
  assetId: number;
  amount: string;
  hashlock: string; // 0x + 64 hex chars
  expiresAt: number;
  settled: boolean;
}

export interface RouteConfigState {
  routeId: number;
  destinationDomain: DomainId;
  feeBps: number;
  maxFlowPerWindow: string;
  currentWindowFlow: string;
  active: boolean;
}

export interface SubstrateEvent {
  pallet: 'AlphaGenesis';
  variant:
    | 'OwnershipProposed'
    | 'OwnershipAccepted'
    | 'RolesUpdated'
    | 'AssetRegistered'
    | 'ReservesAttested'
    | 'WrappedMinted'
    | 'ClaimCreated'
    | 'ClaimSettled'
    | 'ClaimReclaimed'
    | 'RouteUpdated'
    | 'PauseStateChanged';
  fields: Record<string, string>;
}

export interface ExtrinsicRecord {
  id: string;
  blockNumber: number;
  timestamp: string;
  caller: string;
  callName: string;
  callIndex: number;
  weight: number;
  encodedHex: string;
  outcome: 'Ok' | 'Err';
  dispatchError?: string;
  events: SubstrateEvent[];
  note?: string;
}

export interface SubstrateState {
  blockNumber: number;
  epochLength: number;
  activeOrigin: string;
  accounts: SubstrateAccount[];
  knownAssets: ParachainAssetMeta[];
  // Role-Separated Admin Controls
  rootOwner: string | null;
  pendingOwner: string | null;
  routeOperator: string | null;
  emergencyGuardian: string | null;
  globalPaused: boolean;
  // Proof-of-Reserve & Asset Accounting
  assets: Record<number, AssetConfigState>;
  verifiedLockedReserves: Record<number, string>;
  totalWrappedMinted: Record<number, string>;
  userBalances: Record<string, Record<number, string>>;
  // Claims, ILP Routes & Replay Protection
  userClaims: Record<string, UserClaimState>;
  routes: Record<number, RouteConfigState>;
  processedPackets: Record<string, boolean>; // `${domainId}:${nonce}` -> true
  extrinsicLog: ExtrinsicRecord[];
}

export const SUBSTRATE_ACCOUNTS: SubstrateAccount[] = [
  {
    ss58: '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY',
    label: 'Travis Bartlett (Owner)',
    uriHint: 'Owner wallet — RootOwner & EmergencyGuardian',
  },
  {
    ss58: '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty',
    label: 'Northwave Operator (Travis)',
    uriHint: 'Owner-controlled RouteOperator wallet',
  },
  {
    ss58: '5FLSigC9HGRKVhB9FiEo4Y3koPsNmBmLJbpXg2mp1hXcS59Y',
    label: 'Test User',
    uriHint: 'Simulator test account (no roles)',
  },
  {
    ss58: '5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy',
    label: 'Test Recipient',
    uriHint: 'Simulator test account (no roles)',
  },
];

export const PARACHAIN_ASSETS: ParachainAssetMeta[] = [
  { assetId: 1, symbol: 'wBTC', name: 'Wrapped Bitcoin', decimals: 8 },
  { assetId: 2, symbol: 'wETH', name: 'Wrapped Ether', decimals: 18 },
  { assetId: 3, symbol: 'wUSDC', name: 'Wrapped USD Coin', decimals: 6 },
];

export function shortSs58(ss58: string | null | undefined): string {
  if (!ss58) return 'None';
  if (ss58.length <= 14) return ss58;
  return `${ss58.slice(0, 6)}...${ss58.slice(-6)}`;
}

export function normalizeHex32(hex: string): string {
  const clean = hex.trim().toLowerCase().replace(/^0x/, '').replace(/[^0-9a-f]/g, '');
  return '0x' + clean.padStart(64, '0').slice(0, 64);
}

export function isValidHex32(hex: string): boolean {
  const clean = hex.trim().replace(/^0x/i, '');
  return /^[0-9a-fA-F]{64}$/.test(clean);
}

export function randomBytes32Hex(): string {
  const bytes = new Uint8Array(32);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 32; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return (
    '0x' +
    Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  );
}

// Synchronous pure-TS SHA-256 matching sp_io::hashing::sha2_256(&[u8; 32])
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexBytes32(hexInput: string): string {
  const norm = normalizeHex32(hexInput).slice(2);
  const input = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    input[i] = parseInt(norm.slice(i * 2, i * 2 + 2), 16);
  }

  const bitLen = input.length * 8;
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[input.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 4, bitLen, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return (
    '0x' +
    [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((n) => n.toString(16).padStart(8, '0'))
      .join('')
  );
}

function encodeCallHex(callIndex: number, args: (number | bigint | string)[]): string {
  const palletIdx = '2a';
  const fnIdx = callIndex.toString(16).padStart(2, '0');
  const body = args
    .map((a) => {
      if (typeof a === 'number') return a.toString(16).padStart(8, '0');
      if (typeof a === 'bigint') return a.toString(16).padStart(32, '0');
      return a.replace(/^0x/, '').slice(0, 16).toLowerCase();
    })
    .join('');
  return `0x${palletIdx}${fnIdx}${body}`;
}

function nowTime(): string {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

function cloneSub(state: SubstrateState): SubstrateState {
  return JSON.parse(JSON.stringify(state)) as SubstrateState;
}

function getU128(map: Record<string | number, string> | undefined, key: string | number): bigint {
  return BigInt((map && map[key]) || '0');
}

export function createInitialSubstrateState(uninitialized = false): SubstrateState {
  const travis = SUBSTRATE_ACCOUNTS[0].ss58; // Travis Bartlett — Owner / RootOwner / EmergencyGuardian
  const operator = SUBSTRATE_ACCOUNTS[1].ss58; // Northwave Operator (Travis-controlled RouteOperator)

  if (uninitialized) {
    return {
      blockNumber: 4812100,
      epochLength: EPOCH_LENGTH_BLOCKS,
      activeOrigin: travis,
      accounts: SUBSTRATE_ACCOUNTS,
      knownAssets: PARACHAIN_ASSETS,
      rootOwner: null,
      pendingOwner: null,
      routeOperator: null,
      emergencyGuardian: null,
      globalPaused: false,
      assets: {},
      verifiedLockedReserves: {},
      totalWrappedMinted: {},
      userBalances: {},
      userClaims: {},
      routes: {},
      processedPackets: {},
      extrinsicLog: [],
    };
  }

  return {
    blockNumber: 4812100,
    epochLength: EPOCH_LENGTH_BLOCKS,
    activeOrigin: travis,
    accounts: SUBSTRATE_ACCOUNTS,
    knownAssets: PARACHAIN_ASSETS,
    rootOwner: travis,
    pendingOwner: null,
    routeOperator: operator,
    emergencyGuardian: travis,
    globalPaused: false,
    assets: {
      1: {
        maxSupplyCap: '2100000000000000', // 21M wBTC (8 dec)
        epochMintLimit: '50000000000', // 500 wBTC / epoch
        mintedThisEpoch: '100000000', // 1.0 wBTC
        lastEpochBlock: 4812095,
        paused: false,
      },
      2: {
        maxSupplyCap: (120_000_000n * 10n ** 18n).toString(),
        epochMintLimit: (5_000n * 10n ** 18n).toString(),
        mintedThisEpoch: '0',
        lastEpochBlock: 4812095,
        paused: false,
      },
    },
    verifiedLockedReserves: {
      1: '200000000', // 2.0 BTC locked on Bitcoin L1
      2: (10n * 10n ** 18n).toString(), // 10 ETH locked on Ethereum L1
    },
    totalWrappedMinted: {
      1: '100000000', // 1.0 wBTC minted
      2: '0',
    },
    userBalances: {
      [operator]: {
        1: '100000000', // 1.0 wBTC ready for HTLC claim testing
      },
    },
    userClaims: {},
    routes: {
      101: {
        routeId: 101,
        destinationDomain: 4, // ILP
        feeBps: 25,
        maxFlowPerWindow: '10000000000', // 100 wBTC
        currentWindowFlow: '0',
        active: true,
      },
      102: {
        routeId: 102,
        destinationDomain: 3, // CosmosZone
        feeBps: 30,
        maxFlowPerWindow: (1000n * 10n ** 18n).toString(),
        currentWindowFlow: '0',
        active: true,
      },
    },
    processedPackets: {
      '1:1': true,
      '2:1': true,
    },
    extrinsicLog: [
      {
        id: 'sub-boot-1',
        blockNumber: 4812095,
        timestamp: '09:00:00',
        caller: travis,
        callName: 'propose_admin -> accept_admin -> set_roles(Northwave Operator, Travis)',
        callIndex: 2,
        weight: 30000,
        encodedHex: encodeCallHex(2, [operator, travis]),
        outcome: 'Ok',
        events: [
          {
            pallet: 'AlphaGenesis',
            variant: 'RolesUpdated',
            fields: { operator: shortSs58(operator), guardian: shortSs58(travis) },
          },
        ],
        note: 'Bootstrapped from @polkadot/api script: RootOwner=Travis Bartlett, RouteOperator=Northwave Operator (Travis), EmergencyGuardian=Travis Bartlett.',
      },
      {
        id: 'sub-boot-2',
        blockNumber: 4812096,
        timestamp: '09:00:06',
        caller: travis,
        callName: 'register_asset(asset_id: 1, cap: 2100000000000000, epoch: 50000000000)',
        callIndex: 3,
        weight: 10000,
        encodedHex: encodeCallHex(3, [1, 2100000000000000n, 50000000000n]),
        outcome: 'Ok',
        events: [
          {
            pallet: 'AlphaGenesis',
            variant: 'AssetRegistered',
            fields: { asset_id: '1 (wBTC)', max_supply_cap: '2100000000000000' },
          },
        ],
      },
      {
        id: 'sub-boot-3',
        blockNumber: 4812097,
        timestamp: '09:00:12',
        caller: operator,
        callName: 'configure_route(route_id: 101, domain: 4, fee_bps: 25, max_flow: 10000000000, active: true)',
        callIndex: 9,
        weight: 10000,
        encodedHex: encodeCallHex(9, [101, 4, 25, 10000000000n]),
        outcome: 'Ok',
        events: [
          {
            pallet: 'AlphaGenesis',
            variant: 'RouteUpdated',
            fields: { route_id: '101', active: 'true' },
          },
        ],
      },
      {
        id: 'sub-boot-4',
        blockNumber: 4812098,
        timestamp: '09:00:18',
        caller: travis,
        callName: 'attest_reserve_lock(domain: 1, nonce: 1, asset_id: 1, amount: 200000000)',
        callIndex: 4,
        weight: 10000,
        encodedHex: encodeCallHex(4, [1, 1, 1, 200000000n]),
        outcome: 'Ok',
        events: [
          {
            pallet: 'AlphaGenesis',
            variant: 'ReservesAttested',
            fields: { asset_id: '1', new_total_reserves: '200000000', nonce: '1' },
          },
        ],
      },
      {
        id: 'sub-boot-5',
        blockNumber: 4812099,
        timestamp: '09:00:24',
        caller: travis,
        callName: 'mint_wrapped(asset_id: 1, recipient: Northwave Operator, amount: 100000000)',
        callIndex: 5,
        weight: 10000,
        encodedHex: encodeCallHex(5, [1, operator, 100000000n]),
        outcome: 'Ok',
        events: [
          {
            pallet: 'AlphaGenesis',
            variant: 'WrappedMinted',
            fields: { asset_id: '1', to: shortSs58(operator), amount: '100000000' },
          },
        ],
        note: '1.0 wBTC minted to Northwave Operator against 2.0 BTC verified L1 reserves.',
      },
    ],
  };
}

export function loadSubstrateState(): SubstrateState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialSubstrateState();
    const parsed = JSON.parse(raw) as SubstrateState;
    if (!parsed || !parsed.accounts || !parsed.assets || !parsed.routes || !parsed.userClaims) {
      return createInitialSubstrateState();
    }
    return parsed;
  } catch {
    return createInitialSubstrateState();
  }
}

export function saveSubstrateState(state: SubstrateState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

export function resetSubstrateState(uninitialized = false): SubstrateState {
  const fresh = createInitialSubstrateState(uninitialized);
  saveSubstrateState(fresh);
  return fresh;
}

export interface SubstrateExecResult {
  nextState: SubstrateState;
  record: ExtrinsicRecord;
}

const EXTRINSIC_WEIGHT_PROFILES: Record<
  number,
  { declared: number; reads: number; writes: number; proofSizeBytes: number; extraRefTime?: number }
> = {
  0: { declared: 10_000, reads: 1, writes: 2, proofSizeBytes: 2_304 }, // propose_admin
  1: { declared: 10_000, reads: 1, writes: 2, proofSizeBytes: 2_304 }, // accept_admin
  2: { declared: 10_000, reads: 1, writes: 2, proofSizeBytes: 2_304 }, // set_roles
  3: { declared: 10_000, reads: 2, writes: 1, proofSizeBytes: 2_560 }, // register_asset
  4: { declared: 10_000, reads: 3, writes: 2, proofSizeBytes: 3_584 }, // attest_reserve_lock
  5: { declared: 10_000, reads: 5, writes: 3, proofSizeBytes: 4_864 }, // mint_wrapped
  6: { declared: 10_000, reads: 3, writes: 3, proofSizeBytes: 4_480 }, // create_ilp_claim
  7: { declared: 10_000, reads: 2, writes: 2, proofSizeBytes: 3_072, extraRefTime: 1_500_000 }, // settle_ilp_claim (+sha2_256)
  8: { declared: 10_000, reads: 2, writes: 2, proofSizeBytes: 2_944 }, // reclaim_expired_claim
  9: { declared: 10_000, reads: 2, writes: 1, proofSizeBytes: 2_688 }, // configure_route
  10: { declared: 10_000, reads: 2, writes: 1, proofSizeBytes: 2_432 }, // set_pause
};

const DB_READ_REF_TIME = 25_000_000;
const DB_WRITE_REF_TIME = 100_000_000;

export function computeExtrinsicRefTime(callIndex: number, outcome: 'Ok' | 'Err' = 'Ok'): number {
  const profile = EXTRINSIC_WEIGHT_PROFILES[callIndex] || {
    declared: 10_000,
    reads: 1,
    writes: 1,
    proofSizeBytes: 2_048,
  };
  if (outcome === 'Err') {
    return profile.declared + Math.max(1, Math.ceil(profile.reads / 2)) * DB_READ_REF_TIME;
  }
  return (
    profile.declared +
    profile.reads * DB_READ_REF_TIME +
    profile.writes * DB_WRITE_REF_TIME +
    (profile.extraRefTime || 0)
  );
}

function buildResult(
  next: SubstrateState,
  caller: string,
  callIndex: number,
  callName: string,
  encodedHex: string,
  outcome: 'Ok' | 'Err',
  events: SubstrateEvent[],
  dispatchError?: string,
  note?: string
): SubstrateExecResult {
  const record: ExtrinsicRecord = {
    id: `sub-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    blockNumber: next.blockNumber,
    timestamp: nowTime(),
    caller,
    callName,
    callIndex,
    weight: computeExtrinsicRefTime(callIndex, outcome),
    encodedHex,
    outcome,
    dispatchError,
    events,
    note,
  };
  next.extrinsicLog = [record, ...next.extrinsicLog];
  return { nextState: next, record };
}

export function advanceSubstrateBlocks(state: SubstrateState, delta: number): SubstrateState {
  const next = cloneSub(state);
  next.blockNumber += Math.max(1, Math.floor(delta));
  return next;
}

// call_index(0): propose_admin
export function execProposeAdmin(state: SubstrateState, newOwner: string): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const callName = `propose_admin(new_owner: ${shortSs58(newOwner)})`;
  const hex = encodeCallHex(0, [newOwner]);

  if (next.rootOwner !== null && caller !== next.rootOwner) {
    return buildResult(next, caller, 0, callName, hex, 'Err', [], 'AlphaGenesis::NotRootOwner');
  }
  const wasUnset = next.rootOwner === null;
  if (wasUnset) {
    next.rootOwner = caller;
  }
  next.pendingOwner = newOwner;
  return buildResult(
    next,
    caller,
    0,
    callName,
    hex,
    'Ok',
    [{ pallet: 'AlphaGenesis', variant: 'OwnershipProposed', fields: { proposed: shortSs58(newOwner) } }],
    undefined,
    wasUnset ? `RootOwner bootstrapped to ${shortSs58(caller)} while proposing ${shortSs58(newOwner)}.` : undefined
  );
}

// call_index(1): accept_admin
export function execAcceptAdmin(state: SubstrateState): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const callName = 'accept_admin()';
  const hex = encodeCallHex(1, [caller]);

  if (!next.pendingOwner || caller !== next.pendingOwner) {
    return buildResult(next, caller, 1, callName, hex, 'Err', [], 'AlphaGenesis::NotPendingOwner');
  }
  next.rootOwner = caller;
  next.pendingOwner = null;
  return buildResult(next, caller, 1, callName, hex, 'Ok', [
    { pallet: 'AlphaGenesis', variant: 'OwnershipAccepted', fields: { new_owner: shortSs58(caller) } },
  ]);
}

// call_index(2): set_roles
export function execSetRoles(
  state: SubstrateState,
  operator: string | null,
  guardian: string | null
): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const callName = `set_roles(operator: ${shortSs58(operator)}, guardian: ${shortSs58(guardian)})`;
  const hex = encodeCallHex(2, [operator || 'none', guardian || 'none']);

  if (!next.rootOwner || caller !== next.rootOwner) {
    return buildResult(next, caller, 2, callName, hex, 'Err', [], 'AlphaGenesis::NotRootOwner');
  }

  let note: string | undefined;
  if (operator === null || guardian === null) {
    note =
      'PAL-03 behavior: pallet checks `if let Some(...)`, so passing None leaves the existing role storage unchanged despite emitting RolesUpdated.';
  }
  if (operator !== null) next.routeOperator = operator;
  if (guardian !== null) next.emergencyGuardian = guardian;

  return buildResult(
    next,
    caller,
    2,
    callName,
    hex,
    'Ok',
    [
      {
        pallet: 'AlphaGenesis',
        variant: 'RolesUpdated',
        fields: { operator: shortSs58(operator), guardian: shortSs58(guardian) },
      },
    ],
    undefined,
    note
  );
}

// call_index(3): register_asset
export function execRegisterAsset(
  state: SubstrateState,
  assetId: number,
  maxSupplyCap: bigint,
  epochMintLimit: bigint
): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const callName = `register_asset(asset_id: ${assetId}, cap: ${maxSupplyCap.toString()}, epoch: ${epochMintLimit.toString()})`;
  const hex = encodeCallHex(3, [assetId, maxSupplyCap, epochMintLimit]);

  if (!next.rootOwner || caller !== next.rootOwner) {
    return buildResult(next, caller, 3, callName, hex, 'Err', [], 'AlphaGenesis::NotRootOwner');
  }
  if (next.assets[assetId]) {
    return buildResult(next, caller, 3, callName, hex, 'Err', [], 'AlphaGenesis::AssetAlreadyExists');
  }

  next.assets[assetId] = {
    maxSupplyCap: maxSupplyCap.toString(),
    epochMintLimit: epochMintLimit.toString(),
    mintedThisEpoch: '0',
    lastEpochBlock: 0,
    paused: false,
  };
  return buildResult(next, caller, 3, callName, hex, 'Ok', [
    {
      pallet: 'AlphaGenesis',
      variant: 'AssetRegistered',
      fields: { asset_id: String(assetId), max_supply_cap: maxSupplyCap.toString() },
    },
  ]);
}

// call_index(4): attest_reserve_lock
export function execAttestReserveLock(
  state: SubstrateState,
  sourceDomain: DomainId,
  nonce: number,
  assetId: number,
  amountLocked: bigint
): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const callName = `attest_reserve_lock(domain: ${sourceDomain}, nonce: ${nonce}, asset: ${assetId}, amount: ${amountLocked.toString()})`;
  const hex = encodeCallHex(4, [sourceDomain, nonce, assetId, amountLocked]);

  if (!next.rootOwner || caller !== next.rootOwner) {
    return buildResult(next, caller, 4, callName, hex, 'Err', [], 'AlphaGenesis::NotRootOwner');
  }
  const packetKey = `${sourceDomain}:${nonce}`;
  if (next.processedPackets[packetKey]) {
    return buildResult(next, caller, 4, callName, hex, 'Err', [], 'AlphaGenesis::ReplayPacketDetected');
  }
  if (!next.assets[assetId]) {
    return buildResult(next, caller, 4, callName, hex, 'Err', [], 'AlphaGenesis::AssetNotFound');
  }

  const prevReserves = getU128(next.verifiedLockedReserves, assetId);
  const newReserves = prevReserves + amountLocked;
  if (newReserves > MAX_U128) {
    return buildResult(next, caller, 4, callName, hex, 'Err', [], 'AlphaGenesis::ArithmeticOverflow');
  }

  next.processedPackets[packetKey] = true;
  next.verifiedLockedReserves[assetId] = newReserves.toString();

  return buildResult(next, caller, 4, callName, hex, 'Ok', [
    {
      pallet: 'AlphaGenesis',
      variant: 'ReservesAttested',
      fields: {
        asset_id: String(assetId),
        new_total_reserves: newReserves.toString(),
        nonce: String(nonce),
      },
    },
  ]);
}

// call_index(5): mint_wrapped
export function execMintWrapped(
  state: SubstrateState,
  assetId: number,
  recipient: string,
  amount: bigint
): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const callName = `mint_wrapped(asset_id: ${assetId}, to: ${shortSs58(recipient)}, amount: ${amount.toString()})`;
  const hex = encodeCallHex(5, [assetId, recipient, amount]);

  if (!next.rootOwner || caller !== next.rootOwner) {
    return buildResult(next, caller, 5, callName, hex, 'Err', [], 'AlphaGenesis::NotRootOwner');
  }
  if (next.globalPaused) {
    return buildResult(next, caller, 5, callName, hex, 'Err', [], 'AlphaGenesis::BridgePaused');
  }
  const asset = next.assets[assetId];
  if (!asset) {
    return buildResult(next, caller, 5, callName, hex, 'Err', [], 'AlphaGenesis::AssetNotFound');
  }
  if (asset.paused) {
    return buildResult(next, caller, 5, callName, hex, 'Err', [], 'AlphaGenesis::AssetPaused');
  }

  let mintedThisEpoch = BigInt(asset.mintedThisEpoch);
  let lastEpochBlock = asset.lastEpochBlock;
  if (next.blockNumber - lastEpochBlock >= next.epochLength) {
    mintedThisEpoch = 0n;
    lastEpochBlock = next.blockNumber;
  }

  const nextEpochMinted = mintedThisEpoch + amount;
  if (nextEpochMinted > MAX_U128) {
    return buildResult(next, caller, 5, callName, hex, 'Err', [], 'AlphaGenesis::ArithmeticOverflow');
  }
  if (nextEpochMinted > BigInt(asset.epochMintLimit)) {
    return buildResult(next, caller, 5, callName, hex, 'Err', [], 'AlphaGenesis::EpochMintLimitExceeded');
  }

  const currentSupply = getU128(next.totalWrappedMinted, assetId);
  const nextSupply = currentSupply + amount;
  if (nextSupply > MAX_U128) {
    return buildResult(next, caller, 5, callName, hex, 'Err', [], 'AlphaGenesis::ArithmeticOverflow');
  }
  if (nextSupply > BigInt(asset.maxSupplyCap)) {
    return buildResult(next, caller, 5, callName, hex, 'Err', [], 'AlphaGenesis::SupplyCapExceeded');
  }

  const reserves = getU128(next.verifiedLockedReserves, assetId);
  if (nextSupply > reserves) {
    return buildResult(
      next,
      caller,
      5,
      callName,
      hex,
      'Err',
      [],
      'AlphaGenesis::InsufficientLockedReserves'
    );
  }

  asset.mintedThisEpoch = nextEpochMinted.toString();
  asset.lastEpochBlock = lastEpochBlock;
  next.totalWrappedMinted[assetId] = nextSupply.toString();
  next.userBalances[recipient] = next.userBalances[recipient] || {};
  next.userBalances[recipient][assetId] = (
    getU128(next.userBalances[recipient], assetId) + amount
  ).toString();

  return buildResult(next, caller, 5, callName, hex, 'Ok', [
    {
      pallet: 'AlphaGenesis',
      variant: 'WrappedMinted',
      fields: {
        asset_id: String(assetId),
        to: shortSs58(recipient),
        amount: amount.toString(),
      },
    },
  ]);
}

// call_index(6): create_ilp_claim
export function execCreateIlpClaim(
  state: SubstrateState,
  claimIdRaw: string,
  routeId: number,
  assetId: number,
  amount: bigint,
  hashlockRaw: string,
  expiresAt: number
): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const claimId = normalizeHex32(claimIdRaw);
  const hashlock = normalizeHex32(hashlockRaw);
  const callName = `create_ilp_claim(claim: ${claimId.slice(0, 10)}.., route: ${routeId}, asset: ${assetId}, amt: ${amount.toString()})`;
  const hex = encodeCallHex(6, [claimId, routeId, assetId, amount]);

  if (next.globalPaused) {
    return buildResult(next, caller, 6, callName, hex, 'Err', [], 'AlphaGenesis::BridgePaused');
  }
  const route = next.routes[routeId];
  if (!route) {
    return buildResult(next, caller, 6, callName, hex, 'Err', [], 'AlphaGenesis::RouteNotFound');
  }
  if (!route.active) {
    return buildResult(next, caller, 6, callName, hex, 'Err', [], 'AlphaGenesis::RouteInactive');
  }
  const nextFlow = BigInt(route.currentWindowFlow) + amount;
  if (nextFlow > MAX_U128) {
    return buildResult(next, caller, 6, callName, hex, 'Err', [], 'AlphaGenesis::ArithmeticOverflow');
  }
  if (nextFlow > BigInt(route.maxFlowPerWindow)) {
    return buildResult(next, caller, 6, callName, hex, 'Err', [], 'AlphaGenesis::RouteFlowLimitExceeded');
  }

  const userBal = getU128(next.userBalances[caller], assetId);
  if (userBal < amount) {
    return buildResult(next, caller, 6, callName, hex, 'Err', [], 'AlphaGenesis::InsufficientUserBalance');
  }

  const overwritten = Boolean(next.userClaims[claimId]);
  route.currentWindowFlow = nextFlow.toString();
  next.userBalances[caller] = next.userBalances[caller] || {};
  next.userBalances[caller][assetId] = (userBal - amount).toString();
  next.userClaims[claimId] = {
    claimId,
    owner: caller,
    assetId,
    amount: amount.toString(),
    hashlock,
    expiresAt,
    settled: false,
  };

  return buildResult(
    next,
    caller,
    6,
    callName,
    hex,
    'Ok',
    [
      {
        pallet: 'AlphaGenesis',
        variant: 'ClaimCreated',
        fields: {
          claim_id: `${claimId.slice(0, 10)}...`,
          owner: shortSs58(caller),
          asset_id: String(assetId),
          amount: amount.toString(),
        },
      },
    ],
    undefined,
    overwritten
      ? 'PAL-01 PoC triggered: Existing ClaimId was overwritten in UserClaims without a uniqueness guard, stranding the earlier escrowed balance.'
      : undefined
  );
}

// call_index(7): settle_ilp_claim
export function execSettleIlpClaim(
  state: SubstrateState,
  claimIdRaw: string,
  preimageRaw: string,
  beneficiary: string
): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const claimId = normalizeHex32(claimIdRaw);
  const preimage = normalizeHex32(preimageRaw);
  const callName = `settle_ilp_claim(claim: ${claimId.slice(0, 10)}.., beneficiary: ${shortSs58(beneficiary)})`;
  const hex = encodeCallHex(7, [claimId, preimage]);

  const claim = next.userClaims[claimId];
  if (!claim) {
    return buildResult(next, caller, 7, callName, hex, 'Err', [], 'AlphaGenesis::ClaimNotFound');
  }
  if (claim.settled) {
    return buildResult(next, caller, 7, callName, hex, 'Err', [], 'AlphaGenesis::ClaimAlreadySettled');
  }
  if (next.blockNumber > claim.expiresAt) {
    return buildResult(next, caller, 7, callName, hex, 'Err', [], 'AlphaGenesis::ClaimExpired');
  }

  const computedHash = sha256HexBytes32(preimage);
  if (computedHash !== claim.hashlock.toLowerCase()) {
    return buildResult(next, caller, 7, callName, hex, 'Err', [], 'AlphaGenesis::InvalidPreimage');
  }

  claim.settled = true;
  next.userBalances[beneficiary] = next.userBalances[beneficiary] || {};
  next.userBalances[beneficiary][claim.assetId] = (
    getU128(next.userBalances[beneficiary], claim.assetId) + BigInt(claim.amount)
  ).toString();

  return buildResult(next, caller, 7, callName, hex, 'Ok', [
    {
      pallet: 'AlphaGenesis',
      variant: 'ClaimSettled',
      fields: {
        claim_id: `${claimId.slice(0, 10)}...`,
        preimage: `${preimage.slice(0, 10)}...`,
      },
    },
  ]);
}

// call_index(8): reclaim_expired_claim
export function execReclaimExpiredClaim(state: SubstrateState, claimIdRaw: string): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const claimId = normalizeHex32(claimIdRaw);
  const callName = `reclaim_expired_claim(claim: ${claimId.slice(0, 10)}..)`;
  const hex = encodeCallHex(8, [claimId]);

  const claim = next.userClaims[claimId];
  if (!claim) {
    return buildResult(next, caller, 8, callName, hex, 'Err', [], 'AlphaGenesis::ClaimNotFound');
  }
  if (claim.settled) {
    return buildResult(next, caller, 8, callName, hex, 'Err', [], 'AlphaGenesis::ClaimAlreadySettled');
  }
  if (next.blockNumber <= claim.expiresAt) {
    return buildResult(next, caller, 8, callName, hex, 'Err', [], 'AlphaGenesis::ClaimNotExpired');
  }

  delete next.userClaims[claimId];
  next.userBalances[claim.owner] = next.userBalances[claim.owner] || {};
  next.userBalances[claim.owner][claim.assetId] = (
    getU128(next.userBalances[claim.owner], claim.assetId) + BigInt(claim.amount)
  ).toString();

  return buildResult(next, caller, 8, callName, hex, 'Ok', [
    {
      pallet: 'AlphaGenesis',
      variant: 'ClaimReclaimed',
      fields: {
        claim_id: `${claimId.slice(0, 10)}...`,
        owner: shortSs58(claim.owner),
        amount: claim.amount,
      },
    },
  ]);
}

// call_index(9): configure_route
export function execConfigureRoute(
  state: SubstrateState,
  routeId: number,
  destinationDomain: DomainId,
  feeBps: number,
  maxFlowPerWindow: bigint,
  active: boolean
): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const callName = `configure_route(route: ${routeId}, domain: ${destinationDomain}, fee_bps: ${feeBps}, max: ${maxFlowPerWindow.toString()}, active: ${active})`;
  const hex = encodeCallHex(9, [routeId, destinationDomain, feeBps, maxFlowPerWindow]);

  const isOp = next.routeOperator === caller;
  const isOwner = next.rootOwner === caller;
  if (!isOp && !isOwner) {
    return buildResult(next, caller, 9, callName, hex, 'Err', [], 'AlphaGenesis::NotRouteOperator');
  }

  next.routes[routeId] = {
    routeId,
    destinationDomain,
    feeBps,
    maxFlowPerWindow: maxFlowPerWindow.toString(),
    currentWindowFlow: '0',
    active,
  };

  return buildResult(next, caller, 9, callName, hex, 'Ok', [
    {
      pallet: 'AlphaGenesis',
      variant: 'RouteUpdated',
      fields: { route_id: String(routeId), active: String(active) },
    },
  ]);
}

// call_index(10): set_pause
export function execSetPause(
  state: SubstrateState,
  assetId: number | null,
  paused: boolean
): SubstrateExecResult {
  const next = cloneSub(state);
  next.blockNumber += 1;
  const caller = next.activeOrigin;
  const callName = `set_pause(asset_id: ${assetId === null ? 'None' : `Some(${assetId})`}, paused: ${paused})`;
  const hex = encodeCallHex(10, [assetId ?? 0, paused ? 1 : 0]);

  const isGd = next.emergencyGuardian === caller;
  const isOwner = next.rootOwner === caller;
  if (!isGd && !isOwner) {
    return buildResult(next, caller, 10, callName, hex, 'Err', [], 'AlphaGenesis::NotGuardianOrOwner');
  }

  if (assetId !== null) {
    const asset = next.assets[assetId];
    if (!asset) {
      return buildResult(next, caller, 10, callName, hex, 'Err', [], 'AlphaGenesis::AssetNotFound');
    }
    asset.paused = paused;
  } else {
    next.globalPaused = paused;
  }

  return buildResult(next, caller, 10, callName, hex, 'Ok', [
    {
      pallet: 'AlphaGenesis',
      variant: 'PauseStateChanged',
      fields: { asset_id: assetId === null ? 'None' : String(assetId), paused: String(paused) },
    },
  ]);
}

export function addKnownParachainAsset(
  state: SubstrateState,
  meta: ParachainAssetMeta
): SubstrateState {
  const next = cloneSub(state);
  if (!next.knownAssets.some((a) => a.assetId === meta.assetId)) {
    next.knownAssets.push(meta);
  }
  return next;
}

export function addSubstrateAccount(
  state: SubstrateState,
  account: SubstrateAccount
): SubstrateState {
  const next = cloneSub(state);
  const idx = next.accounts.findIndex((a) => a.ss58 === account.ss58);
  if (idx >= 0) {
    next.accounts[idx] = account;
  } else {
    next.accounts.push(account);
  }
  return next;
}

export function parseSubstrateAmount(input: string, decimals: number): bigint {
  return parseUnits(input, decimals);
}

export function formatAssetAmount(raw: string | bigint, decimals: number, maxFrac = 6): string {
  return formatUnits(raw, decimals, maxFrac);
}

export interface SubstrateWeightEstimate {
  callIndex: number;
  declaredPalletWeight: number;
  dbWeightRefTime: number;
  refTime: number;
  proofSizeBytes: number;
  storageReads: number;
  storageWrites: number;
  encodedBytes: number;
  blockRefTimePct: number;
  blockPovPct: number;
  estimatedFeeUnits: string;
  willFail: boolean;
  dispatchError?: string;
  note?: string;
}

export type SubstrateEstimateAction =
  | {
      type: 'attest_reserve_lock';
      sourceDomain: DomainId;
      nonce: number;
      assetId: number;
      amountLocked: bigint;
    }
  | {
      type: 'mint_wrapped';
      assetId: number;
      recipient: string;
      amount: bigint;
    }
  | {
      type: 'create_ilp_claim';
      claimId: string;
      routeId: number;
      assetId: number;
      amount: bigint;
      hashlock: string;
      expiresAt: number;
    }
  | {
      type: 'settle_ilp_claim';
      claimId: string;
      preimage: string;
      beneficiary: string;
    }
  | {
      type: 'reclaim_expired_claim';
      claimId: string;
    };

export function estimateSubstrateExtrinsic(
  state: SubstrateState,
  action: SubstrateEstimateAction
): SubstrateWeightEstimate {
  let res: SubstrateExecResult;
  if (action.type === 'attest_reserve_lock') {
    res = execAttestReserveLock(
      state,
      action.sourceDomain,
      action.nonce,
      action.assetId,
      action.amountLocked
    );
  } else if (action.type === 'mint_wrapped') {
    res = execMintWrapped(state, action.assetId, action.recipient, action.amount);
  } else if (action.type === 'create_ilp_claim') {
    res = execCreateIlpClaim(
      state,
      action.claimId,
      action.routeId,
      action.assetId,
      action.amount,
      action.hashlock,
      action.expiresAt
    );
  } else if (action.type === 'settle_ilp_claim') {
    res = execSettleIlpClaim(state, action.claimId, action.preimage, action.beneficiary);
  } else {
    res = execReclaimExpiredClaim(state, action.claimId);
  }

  const callIndex = res.record.callIndex;
  const profile = EXTRINSIC_WEIGHT_PROFILES[callIndex] || {
    declared: 10_000,
    reads: 1,
    writes: 1,
    proofSizeBytes: 2_048,
  };
  const willFail = res.record.outcome === 'Err';
  const storageReads = willFail ? Math.max(1, Math.ceil(profile.reads / 2)) : profile.reads;
  const storageWrites = willFail ? 0 : profile.writes;
  const proofSizeBytes = willFail
    ? Math.max(1_024, Math.floor(profile.proofSizeBytes / 2))
    : profile.proofSizeBytes;
  const refTime = res.record.weight;
  const dbWeightRefTime = storageReads * DB_READ_REF_TIME + storageWrites * DB_WRITE_REF_TIME;
  const encodedBytes = Math.max(4, Math.floor(res.record.encodedHex.replace(/^0x/i, '').length / 2));

  // Parachain block caps: 2s ref_time (2_000_000_000_000 ps) & 5 MiB PoV (5_242_880 B)
  const blockRefTimePct = (refTime / 2_000_000_000_000) * 100;
  const blockPovPct = (proofSizeBytes / 5_242_880) * 100;

  // Deterministic Substrate fee formula: base inclusion + ref_time weight + PoV size + byte length
  const feeUnits =
    0.001 +
    (refTime / 1_000_000_000) * 0.005 +
    (proofSizeBytes / 1024) * 0.0002 +
    encodedBytes * 0.00001;

  return {
    callIndex,
    declaredPalletWeight: profile.declared,
    dbWeightRefTime,
    refTime,
    proofSizeBytes,
    storageReads,
    storageWrites,
    encodedBytes,
    blockRefTimePct,
    blockPovPct,
    estimatedFeeUnits: feeUnits.toFixed(5),
    willFail,
    dispatchError: res.record.dispatchError,
    note: res.record.note,
  };
}
