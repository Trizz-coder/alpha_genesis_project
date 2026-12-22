import type { SubstrateState } from './substrateSimulator.ts';

export type WrappedAssetSymbol = 'wBTC' | 'wETH';

export interface VaultTelemetry {
  asset: WrappedAssetSymbol;
  zoneId: string;
  collateralLocked: bigint;
  wrappedSupply: bigint;
  collateralRatioBps: number; // e.g., 10000 = 100.00% parity
  paused: boolean;
  lastFinalizedBlock: number;
}

export interface BulkClaimItem {
  claimId: string; // Deterministic hash/idempotency key
  recipient: string;
  amount: bigint;
  attempts: number;
  status: 'PENDING' | 'SUBMITTED' | 'FINALIZED' | 'FAILED';
  txHash?: string;
  lastError?: string;
}

export interface MasterOwnerGovernanceAction {
  kind:
    | 'SET_VAULT_PAUSED'
    | 'SET_MINT_CAP'
    | 'SET_FEE_TIER_BPS'
    | 'SET_ORACLE_ENDPOINT'
    | 'ROOT_STORAGE_OVERRIDE';
  targetId: string;
  payloadHex: string;
  rootSignerAddress: string;
  dryRunPassed: boolean;
}

export interface RpcNodeEndpoint {
  url: string;
  priority: number;
  expectedGenesisHash: string;
  label: string;
  status: 'local-only' | 'placeholder-not-live';
}

export class GenesisVaultManager {
  private readonly endpoints: RpcNodeEndpoint[];
  private activeEndpointIndex = 0;

  constructor(endpoints: RpcNodeEndpoint[]) {
    if (endpoints.length === 0) {
      throw new Error('At least one Substrate/Zone RPC endpoint is required');
    }
    this.endpoints = [...endpoints].sort((a, b) => a.priority - b.priority);
  }

  public getActiveEndpoint(): RpcNodeEndpoint {
    return this.endpoints[this.activeEndpointIndex];
  }

  public failoverRpc(): RpcNodeEndpoint {
    this.activeEndpointIndex = (this.activeEndpointIndex + 1) % this.endpoints.length;
    return this.getActiveEndpoint();
  }

  /**
   * Verifies that a vault meets finality and collateral parity before minting or cash-out.
   */
  public assertVaultHealthy(
    vault: VaultTelemetry,
    requiredFinalityDepth: number,
    latestBlockNumber: number,
    minCollateralRatioBps = 10000
  ): void {
    if (vault.paused) {
      throw new Error(`Vault ${vault.asset} on Zone ${vault.zoneId} is currently paused`);
    }
    const confirmations = latestBlockNumber - vault.lastFinalizedBlock;
    if (confirmations < requiredFinalityDepth) {
      throw new Error(
        `Insufficient block finality (${confirmations}/${requiredFinalityDepth} confirmations)`
      );
    }
    if (vault.collateralRatioBps < minCollateralRatioBps) {
      throw new Error(
        `Reserve ratio ${vault.collateralRatioBps} bps below minimum ${minCollateralRatioBps} bps`
      );
    }
  }

  /**
   * Executes bulk claims idempotently, retrying only non-finalized items up to maxRetries.
   */
  public async processBulkClaims(
    items: BulkClaimItem[],
    maxRetries: number,
    submitExtrinsic: (item: BulkClaimItem, endpoint: RpcNodeEndpoint) => Promise<{ txHash: string; finalized: boolean }>
  ): Promise<BulkClaimItem[]> {
    const seenIds = new Set<string>();
    const results: BulkClaimItem[] = [];

    for (const item of items) {
      if (seenIds.has(item.claimId)) {
        // Deduplicate identical claimIds within the same batch
        continue;
      }
      seenIds.add(item.claimId);

      if (item.status === 'FINALIZED') {
        results.push(item);
        continue;
      }

      let current: BulkClaimItem = { ...item };
      while (current.status !== 'FINALIZED' && current.attempts < maxRetries) {
        current.attempts += 1;
        const endpoint = this.getActiveEndpoint();
        try {
          const receipt = await submitExtrinsic(current, endpoint);
          current = {
            ...current,
            txHash: receipt.txHash,
            status: receipt.finalized ? 'FINALIZED' : 'SUBMITTED',
            lastError: undefined,
          };
        } catch (err) {
          current = {
            ...current,
            status: 'FAILED',
            lastError: err instanceof Error ? err.message : 'Unknown extrinsic failure',
          };
          this.failoverRpc();
        }
      }

      results.push(current);
    }

    return results;
  }

  /**
   * Guards privileged master-owner/root actions with explicit dry-run verification.
   */
  public prepareMasterOwnerAction(action: MasterOwnerGovernanceAction): MasterOwnerGovernanceAction {
    if (!action.rootSignerAddress) {
      throw new Error('Master-owner / root signer address is required');
    }
    if (!action.dryRunPassed) {
      throw new Error(`Dry-run simulation must pass before signing ${action.kind}`);
    }
    return { ...action };
  }
}

export const DEFAULT_SUBSTRATE_ZONE_ENDPOINTS: RpcNodeEndpoint[] = [
  {
    url: 'http://localhost:26657',
    priority: 1,
    expectedGenesisHash: 'alphagenesiszone',
    label: 'P1 Local only — works only on the computer running the chain',
    status: 'local-only',
  },
  {
    url: 'https://rpc.alphagenesis.network',
    priority: 2,
    expectedGenesisHash: 'alpha-genesis-mainnet',
    label: 'P2 Placeholder — mainnet not live',
    status: 'placeholder-not-live',
  },
  {
    url: 'https://testnet-rpc.alphagenesis.network',
    priority: 3,
    expectedGenesisHash: 'alpha-genesis-testnet',
    label: 'P3 Placeholder — testnet RPC not live',
    status: 'placeholder-not-live',
  },
];

export function buildVaultTelemetryFromSubstrateState(
  state: SubstrateState,
  asset: WrappedAssetSymbol
): VaultTelemetry {
  const assetId = asset === 'wBTC' ? 1 : 2;
  const assetCfg = state.assets[assetId];
  const lockedStr = state.verifiedLockedReserves[assetId] || '0';
  const supplyStr = state.totalWrappedMinted[assetId] || '0';

  let collateralLocked = 0n;
  let wrappedSupply = 0n;
  try {
    collateralLocked = BigInt(lockedStr);
  } catch {
    collateralLocked = 0n;
  }
  try {
    wrappedSupply = BigInt(supplyStr);
  } catch {
    wrappedSupply = 0n;
  }

  let collateralRatioBps = 0;
  if (wrappedSupply === 0n) {
    collateralRatioBps = collateralLocked > 0n ? 10000 : 0;
  } else {
    collateralRatioBps = Number((collateralLocked * 10000n) / wrappedSupply);
  }

  return {
    asset,
    zoneId: 'alphagenesiszone',
    collateralLocked,
    wrappedSupply,
    collateralRatioBps,
    paused: Boolean(state.globalPaused || assetCfg?.paused),
    lastFinalizedBlock: Math.max(0, state.blockNumber - 3),
  };
}
