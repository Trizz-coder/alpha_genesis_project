export const PARACHAIN_ILP_ROUTER_SOURCE = `import crypto from 'crypto';
import { ApiPromise, WsProvider, Keyring } from '@polkadot/api';

interface IlpPreparePacket {
  packetId: string;
  claimIdHex: string;
  routeId: number;
  amount: bigint;
  executionCondition: string; // 32-byte SHA-256 hex
  expiresAtMs: number;
}

interface IlpFulfillResult {
  fulfilled: boolean;
  fulfillmentPreimage?: string;
  reason?: string;
}

const BLOCK_TIME_MS = 6000;
const SAFETY_BUFFER_BLOCKS = 10; // 60 seconds minimum buffer

export class AlphaGenesisIlpRouter {
  private api!: ApiPromise;
  private connectorSigner: any;
  private hourlyFlow = new Map<number, { windowStart: number; total: bigint }>();

  constructor(
    private wsUrl: string,
    private connectorSeed: string,
    private maxHourlyRouteFlow: bigint
  ) {}

  async init() {
    this.api = await ApiPromise.create({ provider: new WsProvider(this.wsUrl) });
    const keyring = new Keyring({ type: 'sr25519' });
    this.connectorSigner = keyring.addFromUri(this.connectorSeed);
  }

  private checkCircuitBreaker(routeId: number, amount: bigint): boolean {
    const now = Date.now();
    const record = this.hourlyFlow.get(routeId);
    if (!record || now - record.windowStart > 3_600_000) {
      this.hourlyFlow.set(routeId, { windowStart: now, total: amount });
      return true;
    }
    if (record.total + amount > this.maxHourlyRouteFlow) {
      return false;
    }
    record.total += amount;
    return true;
  }

  async handlePrepare(packet: IlpPreparePacket): Promise<IlpFulfillResult> {
    // 1. Directional flow circuit breaker
    if (!this.checkCircuitBreaker(packet.routeId, packet.amount)) {
      return { fulfilled: false, reason: 'T04: Route circuit breaker tripped' };
    }

    // 2. Verify on-chain claim exists and check expiry buffer
    const header = await this.api.rpc.chain.getHeader();
    const currentBlock = header.number.toNumber();
    const claimOpt: any = await this.api.query.alphaGenesis.userClaims(packet.claimIdHex);

    if (claimOpt.isNone) {
      return { fulfilled: false, reason: 'F02: On-chain escrow claim missing' };
    }

    const claim = claimOpt.unwrap();
    if (claim.settled.isTrue) {
      return { fulfilled: false, reason: 'F00: Claim already settled' };
    }

    const onChainExpiryBlock = claim.expiresAt.toNumber();
    const safeDeadlineBlock = onChainExpiryBlock - SAFETY_BUFFER_BLOCKS;
    const safeDeadlineMs = Date.now() + (safeDeadlineBlock - currentBlock) * BLOCK_TIME_MS;

    if (packet.expiresAtMs >= safeDeadlineMs) {
      return {
        fulfilled: false,
        reason: \`R01: ILP expiry violates \${SAFETY_BUFFER_BLOCKS}-block safety buffer\`,
      };
    }

    // 3. Forward across Cosmos Zone / downstream ILP hop and obtain preimage
    const preimage = await this.forwardToZoneAndAwaitPreimage(packet);
    const hash = crypto.createHash('sha256').update(preimage).digest('hex');

    if (\`0x\${hash}\` !== packet.executionCondition.toLowerCase()) {
      return { fulfilled: false, reason: 'F05: Invalid preimage hash' };
    }

    // 4. Settle on Parachain atomically
    await this.settleClaimOnChain(packet.claimIdHex, \`0x\${preimage.toString('hex')}\`);

    return {
      fulfilled: true,
      fulfillmentPreimage: \`0x\${preimage.toString('hex')}\`,
    };
  }

  private async forwardToZoneAndAwaitPreimage(packet: IlpPreparePacket): Promise<Buffer> {
    // Hook to Cosmos Zone IBC/HTLC module or downstream ILP peer
    throw new Error(\`Implement Zone IBC/ILP hop for packet \${packet.packetId}\`);
  }

  private async settleClaimOnChain(claimIdHex: string, preimageHex: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.api.tx.alphaGenesis
        .settleIlpClaim(claimIdHex, preimageHex, this.connectorSigner.address)
        .signAndSend(this.connectorSigner, ({ status, dispatchError }) => {
          if (dispatchError) reject(new Error(dispatchError.toString()));
          else if (status.isInBlock) resolve();
        });
    });
  }
}`;

export const ILP_ROUTER_SOURCE = `// ilp/alphaGenesisIlpRouter.ts
import crypto from "crypto";

export interface IlpPreparePacket {
  amount: string; // atomic units as string
  destination: string; // e.g., "g.alpha.parachain.agw" or "g.alpha.zoneA.voucher"
  executionCondition: string; // hex sha256(preimage)
  expiresAt: number; // unix ms
  metadata: {
    assetSymbol: "BTC" | "ETH" | "AGW";
    recipientAccount: string;
    targetLayer: "parachain" | "zone";
    assetIdOrDenom: string;
  };
}

export interface IlpFulfillPacket {
  fulfillment: string; // hex preimage
  data: {
    txRef: string;
    settledAmount: string;
  };
}

export interface IlpRejectPacket {
  code: string;
  message: string;
}

export interface LedgerAdapter {
  creditWrappedOrVoucher(params: {
    targetLayer: "parachain" | "zone";
    recipientAccount: string;
    assetIdOrDenom: string;
    amount: string;
    conditionHash: string;
  }): Promise<string>; // returns tx/voucher reference
}

export class AlphaGenesisIlpRouter {
  private peerBalances = new Map<string, bigint>();
  private readonly spreadBps: bigint;

  constructor(private readonly adapter: LedgerAdapter, spreadBps = 25n) {
    this.spreadBps = spreadBps; // e.g., 25 bps = 0.25% connector spread
  }

  private applySpread(incoming: bigint): bigint {
    return (incoming * (10_000n - this.spreadBps)) / 10_000n;
  }

  public verifyCondition(preimageHex: string, executionConditionHex: string): boolean {
    const preimage = Buffer.from(preimageHex, "hex");
    const hash = crypto.createHash("sha256").update(preimage).digest("hex");
    return hash === executionConditionHex.toLowerCase();
  }

  public async handlePrepare(
    peerId: string,
    packet: IlpPreparePacket,
    preimageHex: string
  ): Promise<IlpFulfillPacket | IlpRejectPacket> {
    if (Date.now() > packet.expiresAt) {
      return { code: "R00", message: "ILP packet expired" };
    }

    if (!this.verifyCondition(preimageHex, packet.executionCondition)) {
      return { code: "F05", message: "Invalid cryptographic fulfillment condition" };
    }

    const incomingAmt = BigInt(packet.amount);
    if (incomingAmt <= 0n) {
      return { code: "F01", message: "Invalid packet amount" };
    }

    const forwardedAmt = this.applySpread(incomingAmt);

    // Track peer clearing balance
    const currentBal = this.peerBalances.get(peerId) ?? 0n;
    this.peerBalances.set(peerId, currentBal + incomingAmt);

    // Mint/credit on Parachain or Zone layer
    const txRef = await this.adapter.creditWrappedOrVoucher({
      targetLayer: packet.metadata.targetLayer,
      recipientAccount: packet.metadata.recipientAccount,
      assetIdOrDenom: packet.metadata.assetIdOrDenom,
      amount: forwardedAmt.toString(),
      conditionHash: packet.executionCondition,
    });

    return {
      fulfillment: preimageHex,
      data: {
        txRef,
        settledAmount: forwardedAmt.toString(),
      },
    };
  }

  public getPeerBalance(peerId: string): string {
    return (this.peerBalances.get(peerId) ?? 0n).toString();
  }
}`;

export interface IlpAuditFinding {
  id: string;
  severity: 'High' | 'Medium' | 'Low';
  title: string;
  lines: string;
  summary: string;
  impact: string;
  recommendation: string;
  scenarioKey: 'replay' | 'adapter-state-order' | 'dust-zero' | 'bad-preimage';
  scenarioLabel: string;
}

export const ILP_AUDIT_FINDINGS: IlpAuditFinding[] = [
  {
    id: 'ILP-01',
    severity: 'High',
    title: 'Parachain Router: packet.amount Not Checked Against claim.amount & Hashlock Binding',
    lines: 'Parachain Router · Lines 51–89',
    summary:
      'The Polkadot-linked AlphaGenesisIlpRouter checks claimOpt.isNone, claim.settled, and claim.expiresAt, then calls settleIlpClaim—without verifying packet.amount <= claim.amount or packet.executionCondition === claim.hashlock before forwarding.',
    impact:
      'A downstream peer could trigger a Zone HTLC hop for a mismatched amount relative to the on-chain escrowed UserClaim balance.',
    recommendation:
      'Enforce BigInt(claim.amount.toString()) >= packet.amount and claim.hashlock.toHex().toLowerCase() === packet.executionCondition.toLowerCase() before forwarding.',
    scenarioKey: 'replay',
    scenarioLabel: 'Simulate Replay / Claim Check',
  },
  {
    id: 'ILP-02',
    severity: 'Medium',
    title: 'checkCircuitBreaker Mutates hourlyFlow Before Claim/Expiry/Preimage Validation',
    lines: 'Parachain Router · Lines 34–54',
    summary:
      'handlePrepare calls checkCircuitBreaker(packet.routeId, packet.amount) as Step 1 before checking F02 (missing claim), R01 (expiry safety buffer), or F05 (invalid preimage).',
    impact:
      'Malformed or unbacked packets that fail downstream checks still consume hourlyFlow capacity, allowing an adversary to trip T04 and DoS legitimate route traffic.',
    recommendation:
      'Validate F02, F00, and R01 read-only first (and check headroom without mutating), only committing hourlyFlow upon pre-settlement or deducting on rollback.',
    scenarioKey: 'adapter-state-order',
    scenarioLabel: 'Inspect Circuit Breaker Order',
  },
  {
    id: 'ILP-03',
    severity: 'Medium',
    title: 'Dust Packet Truncates settledAmount to 0 & Fixed 6000ms Block Assumption',
    lines: 'Clearing & Safety Buffer · Lines 18–20, 72–76',
    summary:
      'In standalone mode, applySpread integer division rounds tiny packets to 0n; in Parachain mode, BLOCK_TIME_MS = 6000 assumes deterministic 6s block cadence for the 10-block safety buffer.',
    impact:
      'Relay-chain slot skips or async-backing timing changes shift safeDeadlineMs relative to actual on-chain expiry.',
    recommendation:
      'Require forwardedAmt > 0n after spread, and derive conservative block-time bounds or inspect pallet_timestamp::Now.',
    scenarioKey: 'dust-zero',
    scenarioLabel: 'Simulate 0-Settled Dust Packet',
  },
  {
    id: 'ILP-04',
    severity: 'Low',
    title: 'Condition Validation & Preimage Hex Formatting',
    lines: 'Lines 81–87',
    summary:
      'Comparing sha256(preimage) against packet.executionCondition requires strict 32-byte (64-hex) normalization to prevent silent truncation in Buffer.from(..., "hex").',
    impact:
      'Non-hex characters or short strings fail preimage verification or cause F05 mismatches.',
    recommendation:
      'Validate /^0x[0-9a-fA-F]{64}$/ on claimIdHex, executionCondition, and preimage before hashing.',
    scenarioKey: 'bad-preimage',
    scenarioLabel: 'Simulate F05 Invalid Preimage',
  },
];

export const HARDENED_ILP_ROUTER_SOURCE = `// Hardened Parachain-Coupled AlphaGenesisIlpRouter
// Key upgrades:
// 1. Validate claim.amount >= packet.amount and claim.hashlock === executionCondition
// 2. Check F02/F00/R01 before incrementing hourlyFlow circuit breaker (prevents T04 griefing)
// 3. Enforce strict 32-byte hex formatting on claimIdHex and executionCondition`;
