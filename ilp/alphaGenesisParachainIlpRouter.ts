import crypto from 'crypto';
import { ApiPromise, WsProvider, Keyring } from '@polkadot/api';

export interface IlpPreparePacket {
  packetId: string;
  claimIdHex: string;
  routeId: number;
  amount: bigint;
  executionCondition: string; // 32-byte SHA-256 hex
  expiresAtMs: number;
}

export interface IlpFulfillResult {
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
        reason: `R01: ILP expiry violates ${SAFETY_BUFFER_BLOCKS}-block safety buffer`,
      };
    }

    // 3. Forward across Cosmos Zone / downstream ILP hop and obtain preimage
    const preimage = await this.forwardToZoneAndAwaitPreimage(packet);
    const hash = crypto.createHash('sha256').update(preimage).digest('hex');

    if (`0x${hash}` !== packet.executionCondition.toLowerCase()) {
      return { fulfilled: false, reason: 'F05: Invalid preimage hash' };
    }

    // 4. Settle on Parachain atomically
    await this.settleClaimOnChain(packet.claimIdHex, `0x${preimage.toString('hex')}`);

    return {
      fulfilled: true,
      fulfillmentPreimage: `0x${preimage.toString('hex')}`,
    };
  }

  private async forwardToZoneAndAwaitPreimage(packet: IlpPreparePacket): Promise<Buffer> {
    // Hook to Cosmos Zone IBC/HTLC module or downstream ILP peer
    throw new Error(`Implement Zone IBC/ILP hop for packet ${packet.packetId}`);
  }

  private async settleClaimOnChain(claimIdHex: string, preimageHex: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.api.tx.alphaGenesis
        .settleIlpClaim(claimIdHex, preimageHex, this.connectorSigner.address)
        .signAndSend(this.connectorSigner, (result: { status: { isInBlock: boolean }; dispatchError?: { toString(): string } }) => {
          if (result.dispatchError) reject(new Error(result.dispatchError.toString()));
          else if (result.status.isInBlock) resolve();
        });
    });
  }
}
