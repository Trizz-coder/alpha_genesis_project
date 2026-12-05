// ilp/alphaGenesisIlpRouter.ts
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
  private usedConditions = new Set<string>();
  private readonly adapter: LedgerAdapter;
  private readonly spreadBps: bigint;
  private readonly hardened: boolean;

  constructor(adapter: LedgerAdapter, spreadBps = 25n, hardened = false) {
    this.adapter = adapter;
    this.spreadBps = spreadBps; // e.g., 25 bps = 0.25% connector spread
    this.hardened = hardened;
  }

  private applySpread(incoming: bigint): bigint {
    return (incoming * (10_000n - this.spreadBps)) / 10_000n;
  }

  public verifyCondition(preimageHex: string, executionConditionHex: string): boolean {
    if (
      this.hardened &&
      (!/^[0-9a-fA-F]{64}$/.test(preimageHex) || !/^[0-9a-fA-F]{64}$/.test(executionConditionHex))
    ) {
      return false;
    }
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

    const condKey = packet.executionCondition.toLowerCase();
    if (this.hardened && this.usedConditions.has(condKey)) {
      return { code: "F06", message: "Duplicate executionCondition (replay blocked)" };
    }

    if (!/^\d+$/.test(packet.amount)) {
      return { code: "F01", message: "Invalid packet amount" };
    }

    const incomingAmt = BigInt(packet.amount);
    if (incomingAmt <= 0n) {
      return { code: "F01", message: "Invalid packet amount" };
    }

    const forwardedAmt = this.applySpread(incomingAmt);
    if (this.hardened && forwardedAmt <= 0n) {
      return { code: "F01", message: "Settled amount below minimum dust threshold" };
    }

    if (this.hardened) {
      this.usedConditions.add(condKey);
    } else {
      // Track peer clearing balance before adapter in raw mode (as pasted)
      const currentBal = this.peerBalances.get(peerId) ?? 0n;
      this.peerBalances.set(peerId, currentBal + incomingAmt);
    }

    // Mint/credit on Parachain or Zone layer
    const txRef = await this.adapter.creditWrappedOrVoucher({
      targetLayer: packet.metadata.targetLayer,
      recipientAccount: packet.metadata.recipientAccount,
      assetIdOrDenom: packet.metadata.assetIdOrDenom,
      amount: forwardedAmt.toString(),
      conditionHash: packet.executionCondition,
    });

    if (this.hardened) {
      const currentBal = this.peerBalances.get(peerId) ?? 0n;
      this.peerBalances.set(peerId, currentBal + incomingAmt);
    }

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
}
