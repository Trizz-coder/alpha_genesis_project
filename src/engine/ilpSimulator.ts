import {
  SubstrateState,
  execSettleIlpClaim,
  normalizeHex32,
  sha256HexBytes32,
} from './substrateSimulator';
import { fetchJson } from '../services/fetchJson';
import { resolveApiUrl } from '../services/apiRequest';

export interface IlpPreparePacket {
  amount: string;
  destination: string;
  executionCondition: string;
  expiresAt: number;
  metadata: {
    assetSymbol: 'BTC' | 'ETH' | 'AGW';
    recipientAccount: string;
    targetLayer: 'parachain' | 'zone';
    assetIdOrDenom: string;
    claimIdHex?: string;
    routeId?: number;
  };
}

export interface IlpPacketLog {
  id: string;
  timestamp: string;
  peerId: string;
  packet: IlpPreparePacket;
  preimageHex: string;
  outcome: 'Fulfill' | 'Reject';
  rejectCode?: string;
  rejectMessage?: string;
  txRef?: string;
  settledAmount?: string;
  feeRetained?: string;
  replayWarning?: boolean;
  mode?: 'parachain-htlc' | 'standalone-clearing';
}

export interface ZoneVoucher {
  txRef: string;
  recipientAccount: string;
  assetIdOrDenom: string;
  amount: string;
  conditionHash: string;
  timestamp: string;
}

export interface HourlyFlowBucket {
  windowStart: number;
  total: string;
}

export interface IlpRouterState {
  spreadBps: number;
  hardenedMode: boolean;
  maxHourlyRouteFlow: string;
  hourlyFlow: Record<number, HourlyFlowBucket>;
  peerBalances: Record<string, string>;
  seenConditions: Record<string, number>;
  zoneVouchers: ZoneVoucher[];
  packetLog: IlpPacketLog[];
}

export const BLOCK_TIME_MS = 6000;
export const SAFETY_BUFFER_BLOCKS = 10;
const STORAGE_KEY = 'alpha_genesis_ilp_v2';

export async function sha256Hex(preimageHex: string): Promise<string> {
  const clean = preimageHex.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Preimage must be an even-length hex string');
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < clean.length; i += 2) {
    bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16);
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateRandomPreimageHex(): string {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function createInitialIlpState(): IlpRouterState {
  return {
    spreadBps: 25,
    hardenedMode: false,
    maxHourlyRouteFlow: '10000000000000000000', // 10e18 atomic units
    hourlyFlow: {},
    peerBalances: {
      'peer.rafiki.eu': '0',
      'peer.alpha.connector': '0',
      'peer.zoneA.gateway': '0',
    },
    seenConditions: {},
    zoneVouchers: [],
    packetLog: [],
  };
}

export function loadIlpState(): IlpRouterState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialIlpState();
    const parsed = JSON.parse(raw) as Partial<IlpRouterState>;
    if (!parsed || !parsed.peerBalances) return createInitialIlpState();
    const fallback = createInitialIlpState();
    return {
      spreadBps: typeof parsed.spreadBps === 'number' ? parsed.spreadBps : fallback.spreadBps,
      hardenedMode: Boolean(parsed.hardenedMode),
      maxHourlyRouteFlow: parsed.maxHourlyRouteFlow || fallback.maxHourlyRouteFlow,
      hourlyFlow: parsed.hourlyFlow || {},
      peerBalances: parsed.peerBalances,
      seenConditions: parsed.seenConditions || {},
      zoneVouchers: Array.isArray(parsed.zoneVouchers) ? parsed.zoneVouchers : [],
      packetLog: Array.isArray(parsed.packetLog) ? parsed.packetLog : [],
    };
  } catch {
    return createInitialIlpState();
  }
}

export function saveIlpState(state: IlpRouterState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

export function resetIlpState(): IlpRouterState {
  const fresh = createInitialIlpState();
  saveIlpState(fresh);
  if (typeof fetch !== 'undefined') {
    fetch(resolveApiUrl('/api/ilp/reset'), { method: 'POST' }).catch(() => {
      // ignore if offline
    });
  }
  return fresh;
}

export async function executeParachainHtlcPrepare(params: {
  ilpState: IlpRouterState;
  subState: SubstrateState;
  peerId: string;
  claimIdHex: string;
  routeId: number;
  amountAtomic: string;
  executionCondition: string;
  expiresAtMs: number;
  preimageHex: string;
  connectorAccount: string;
}): Promise<{
  nextIlpState: IlpRouterState;
  nextSubState?: SubstrateState;
  log: IlpPacketLog;
}> {
  const {
    ilpState,
    subState,
    peerId,
    claimIdHex,
    routeId,
    amountAtomic,
    executionCondition,
    expiresAtMs,
    preimageHex,
    connectorAccount,
  } = params;

  const nextIlp: IlpRouterState = JSON.parse(JSON.stringify(ilpState));
  const now = Date.now();
  const ts = new Date().toLocaleTimeString('en-US', { hour12: false });

  const packet: IlpPreparePacket = {
    amount: amountAtomic,
    destination: `g.alpha.parachain.route-${routeId}`,
    executionCondition,
    expiresAt: expiresAtMs,
    metadata: {
      assetSymbol: 'BTC',
      recipientAccount: connectorAccount,
      targetLayer: 'parachain',
      assetIdOrDenom: String(routeId),
      claimIdHex,
      routeId,
    },
  };

  const reject = (code: string, message: string): { nextIlpState: IlpRouterState; log: IlpPacketLog } => {
    const log: IlpPacketLog = {
      id: `ilp-${now}-${Math.random().toString(16).slice(2, 6)}`,
      timestamp: ts,
      peerId,
      packet,
      preimageHex,
      outcome: 'Reject',
      rejectCode: code,
      rejectMessage: message,
      mode: 'parachain-htlc',
    };
    nextIlp.packetLog = [log, ...nextIlp.packetLog];
    return { nextIlpState: nextIlp, log };
  };

  if (!/^\d+$/.test(amountAtomic.trim())) {
    return reject('F01', 'Invalid atomic amount');
  }
  const amount = BigInt(amountAtomic.trim());
  const maxFlow = BigInt(nextIlp.maxHourlyRouteFlow || '0');

  // 1. Directional flow circuit breaker (mirrors AlphaGenesisIlpRouter.checkCircuitBreaker)
  const record = nextIlp.hourlyFlow[routeId];
  if (!record || now - record.windowStart > 3_600_000) {
    if (amount > maxFlow) {
      return reject('T04', 'Route circuit breaker tripped');
    }
    nextIlp.hourlyFlow[routeId] = { windowStart: now, total: amount.toString() };
  } else {
    const nextTotal = BigInt(record.total) + amount;
    if (nextTotal > maxFlow) {
      return reject('T04', 'Route circuit breaker tripped');
    }
    record.total = nextTotal.toString();
  }

  // 2. Verify on-chain UserClaims exists and check safety buffer
  const normClaimId = normalizeHex32(claimIdHex);
  const claim = subState.userClaims[normClaimId];
  if (!claim) {
    return reject('F02', 'On-chain escrow claim missing');
  }
  if (claim.settled) {
    return reject('F00', 'Claim already settled');
  }

  const safeDeadlineBlock = claim.expiresAt - SAFETY_BUFFER_BLOCKS;
  const safeDeadlineMs = now + (safeDeadlineBlock - subState.blockNumber) * BLOCK_TIME_MS;
  if (expiresAtMs >= safeDeadlineMs) {
    return reject('R01', `ILP expiry violates ${SAFETY_BUFFER_BLOCKS}-block safety buffer`);
  }

  // 3. Verify SHA-256 preimage hash
  const computedHash = sha256HexBytes32(preimageHex).toLowerCase();
  const expectedCond = executionCondition.trim().toLowerCase().startsWith('0x')
    ? executionCondition.trim().toLowerCase()
    : `0x${executionCondition.trim().toLowerCase()}`;

  if (computedHash !== expectedCond) {
    return reject('F05', 'Invalid preimage hash');
  }

  // 4. Settle on Parachain atomically via settle_ilp_claim
  const settleRes = execSettleIlpClaim(subState, normClaimId, preimageHex, connectorAccount);
  if (settleRes.record.outcome === 'Err') {
    return reject('F02', settleRes.record.dispatchError || 'On-chain settleIlpClaim reverted');
  }

  const currentPeerBal = BigInt(nextIlp.peerBalances[peerId] || '0');
  nextIlp.peerBalances[peerId] = (currentPeerBal + BigInt(claim.amount)).toString();

  const log: IlpPacketLog = {
    id: `ilp-${now}-${Math.random().toString(16).slice(2, 6)}`,
    timestamp: ts,
    peerId,
    packet,
    preimageHex,
    outcome: 'Fulfill',
    txRef: `blk-${settleRes.nextState.blockNumber}-${normClaimId.slice(0, 10)}`,
    settledAmount: claim.amount,
    feeRetained: '0',
    mode: 'parachain-htlc',
  };
  nextIlp.packetLog = [log, ...nextIlp.packetLog];
  return { nextIlpState: nextIlp, nextSubState: settleRes.nextState, log };
}

export async function executeIlpPrepare(
  state: IlpRouterState,
  peerId: string,
  packet: IlpPreparePacket,
  preimageHex: string,
  onCreditParachain?: (recipient: string, amount: bigint) => void
): Promise<{ nextState: IlpRouterState; log: IlpPacketLog }> {
  const next: IlpRouterState = JSON.parse(JSON.stringify(state));
  const now = Date.now();
  const ts = new Date().toLocaleTimeString('en-US', { hour12: false });

  const reject = (code: string, message: string): { nextState: IlpRouterState; log: IlpPacketLog } => {
    const log: IlpPacketLog = {
      id: `ilp-${now}-${Math.random().toString(16).slice(2, 6)}`,
      timestamp: ts,
      peerId,
      packet,
      preimageHex,
      outcome: 'Reject',
      rejectCode: code,
      rejectMessage: message,
      mode: 'standalone-clearing',
    };
    next.packetLog = [log, ...next.packetLog];
    return { nextState: next, log };
  };

  let serverResult: {
    result: { fulfillment?: string; data?: { txRef: string; settledAmount: string }; code?: string; message?: string };
  } | null = null;

  try {
    serverResult = await fetchJson<{
      result: { fulfillment?: string; data?: { txRef: string; settledAmount: string }; code?: string; message?: string };
    }>('/api/ilp/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        peerId,
        packet,
        preimageHex,
        spreadBps: next.spreadBps,
        hardenedMode: next.hardenedMode,
      }),
    });
  } catch {
    serverResult = null;
  }

  if (serverResult && serverResult.result) {
    const r = serverResult.result;
    if (r.code && r.message) {
      return reject(r.code, r.message);
    }
    if (r.data) {
      const condKey = packet.executionCondition.trim().toLowerCase();
      const prevCount = next.seenConditions[condKey] || 0;
      const replayWarning = prevCount > 0;
      next.seenConditions[condKey] = prevCount + 1;

      const incomingAmt = BigInt(packet.amount.trim());
      const forwardedAmt = BigInt(r.data.settledAmount);
      const feeRetained = incomingAmt - forwardedAmt;

      const currentPeerBal = BigInt(next.peerBalances[peerId] || '0');
      next.peerBalances[peerId] = (currentPeerBal + incomingAmt).toString();

      if (packet.metadata.targetLayer === 'parachain' && onCreditParachain && forwardedAmt > 0n) {
        onCreditParachain(packet.metadata.recipientAccount, forwardedAmt);
      } else if (packet.metadata.targetLayer === 'zone') {
        next.zoneVouchers = [
          {
            txRef: r.data.txRef,
            recipientAccount: packet.metadata.recipientAccount,
            assetIdOrDenom: packet.metadata.assetIdOrDenom,
            amount: forwardedAmt.toString(),
            conditionHash: condKey,
            timestamp: ts,
          },
          ...next.zoneVouchers,
        ];
      }

      const log: IlpPacketLog = {
        id: `ilp-${now}-${Math.random().toString(16).slice(2, 6)}`,
        timestamp: ts,
        peerId,
        packet,
        preimageHex,
        outcome: 'Fulfill',
        txRef: r.data.txRef,
        settledAmount: forwardedAmt.toString(),
        feeRetained: feeRetained.toString(),
        replayWarning,
        mode: 'standalone-clearing',
      };
      next.packetLog = [log, ...next.packetLog];
      return { nextState: next, log };
    }
  }

  // Deterministic client fallback
  if (now > packet.expiresAt) {
    return reject('R00', 'ILP packet expired');
  }

  let computedHash = '';
  try {
    computedHash = await sha256Hex(preimageHex);
  } catch {
    return reject('F05', 'Invalid cryptographic fulfillment condition');
  }

  if (computedHash !== packet.executionCondition.trim().toLowerCase()) {
    return reject('F05', 'Invalid cryptographic fulfillment condition');
  }

  const condKey = packet.executionCondition.trim().toLowerCase();
  const prevCount = next.seenConditions[condKey] || 0;
  if (next.hardenedMode && prevCount > 0) {
    return reject('F06', 'Duplicate executionCondition (replay blocked)');
  }

  if (!/^\d+$/.test(packet.amount.trim())) {
    return reject('F01', 'Invalid packet amount');
  }
  const incomingAmt = BigInt(packet.amount.trim());
  if (incomingAmt <= 0n) {
    return reject('F01', 'Invalid packet amount');
  }

  const spreadBps = BigInt(next.spreadBps);
  const forwardedAmt = (incomingAmt * (10_000n - spreadBps)) / 10_000n;
  if (next.hardenedMode && forwardedAmt <= 0n) {
    return reject('F01', 'Settled amount below minimum dust threshold');
  }
  const feeRetained = incomingAmt - forwardedAmt;

  const replayWarning = prevCount > 0;
  next.seenConditions[condKey] = prevCount + 1;

  const currentPeerBal = BigInt(next.peerBalances[peerId] || '0');
  next.peerBalances[peerId] = (currentPeerBal + incomingAmt).toString();

  const txRef =
    packet.metadata.targetLayer === 'parachain'
      ? `para-tx-${condKey.slice(0, 10)}-${prevCount + 1}`
      : `zone-vchr-${condKey.slice(0, 10)}-${prevCount + 1}`;

  if (packet.metadata.targetLayer === 'parachain' && onCreditParachain && forwardedAmt > 0n) {
    onCreditParachain(packet.metadata.recipientAccount, forwardedAmt);
  } else if (packet.metadata.targetLayer === 'zone') {
    next.zoneVouchers = [
      {
        txRef,
        recipientAccount: packet.metadata.recipientAccount,
        assetIdOrDenom: packet.metadata.assetIdOrDenom,
        amount: forwardedAmt.toString(),
        conditionHash: condKey,
        timestamp: ts,
      },
      ...next.zoneVouchers,
    ];
  }

  const log: IlpPacketLog = {
    id: `ilp-${now}-${Math.random().toString(16).slice(2, 6)}`,
    timestamp: ts,
    peerId,
    packet,
    preimageHex,
    outcome: 'Fulfill',
    txRef,
    settledAmount: forwardedAmt.toString(),
    feeRetained: feeRetained.toString(),
    replayWarning,
    mode: 'standalone-clearing',
  };
  next.packetLog = [log, ...next.packetLog];
  return { nextState: next, log };
}
