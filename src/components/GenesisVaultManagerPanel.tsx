import React, { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Play,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { SubstrateState, shortSs58 } from '../engine/substrateSimulator';
import {
  BulkClaimItem,
  DEFAULT_SUBSTRATE_ZONE_ENDPOINTS,
  GenesisVaultManager,
  MasterOwnerGovernanceAction,
  RpcNodeEndpoint,
  WrappedAssetSymbol,
  buildVaultTelemetryFromSubstrateState,
} from '../engine/genesisVaultManager';
import {
  verifyPqEnvelope,
  type PqSignedEnvelope,
  type PqVerificationResult,
  type SignatureAlgorithm,
} from '../engine/pqCryptoEnvelope';
import {
  computeCanonicalSha3_256,
  createPqVerifierRegistry,
  signAndVerifyPqEnvelopeDemo,
  type GeneratedPqDemoSuite,
} from '../engine/pqVerifierRegistry';
import { fetchJson } from '../services/fetchJson';

interface GenesisVaultManagerPanelProps {
  state: SubstrateState;
  onSetPause?: (assetId: number | null, paused: boolean) => void;
}

const GOVERNANCE_KINDS: MasterOwnerGovernanceAction['kind'][] = [
  'SET_VAULT_PAUSED',
  'SET_MINT_CAP',
  'SET_FEE_TIER_BPS',
  'SET_ORACLE_ENDPOINT',
  'ROOT_STORAGE_OVERRIDE',
];

export const GenesisVaultManagerPanel: React.FC<GenesisVaultManagerPanelProps> = ({
  state,
  onSetPause,
}) => {
  const manager = useMemo(
    () => new GenesisVaultManager(DEFAULT_SUBSTRATE_ZONE_ENDPOINTS),
    []
  );

  const [activeEndpoint, setActiveEndpoint] = useState<RpcNodeEndpoint>(() =>
    manager.getActiveEndpoint()
  );
  const [requiredFinalityDepth, setRequiredFinalityDepth] = useState('2');
  const [minCollateralRatioBps, setMinCollateralRatioBps] = useState('10000');

  // Bulk claims batch queue
  const initialClaimsFromState = useMemo<BulkClaimItem[]>(() => {
    const entries = Object.values(state.userClaims || {});
    if (entries.length === 0) {
      return [
        {
          claimId: 'claim-wbtc-demo-01',
          recipient: state.activeOrigin,
          amount: 50_000_000n,
          attempts: 0,
          status: 'PENDING',
        },
        {
          claimId: 'claim-weth-demo-02',
          recipient: state.activeOrigin,
          amount: 1_000_000_000_000_000_000n,
          attempts: 0,
          status: 'PENDING',
        },
      ];
    }
    return entries.map((c) => ({
      claimId: c.claimId,
      recipient: c.owner,
      amount: BigInt(c.amount || '0'),
      attempts: 0,
      status: c.settled ? 'FINALIZED' : 'PENDING',
    }));
  }, [state.activeOrigin, state.userClaims]);

  const [bulkQueue, setBulkQueue] = useState<BulkClaimItem[]>(() => initialClaimsFromState);
  const [maxRetries, setMaxRetries] = useState('3');
  const [simulateTransientError, setSimulateTransientError] = useState(false);
  const [runningBatch, setRunningBatch] = useState(false);
  const [batchNote, setBatchNote] = useState<string | null>(null);

  // Master-Owner Governance Guard
  const [govKind, setGovKind] = useState<MasterOwnerGovernanceAction['kind']>('SET_VAULT_PAUSED');
  const [govTargetId, setGovTargetId] = useState('asset:1 (wBTC)');
  const [govPayloadHex, setGovPayloadHex] = useState('0x0a0100');
  const [govDryRunPassed, setGovDryRunPassed] = useState(false);
  const [govResult, setGovResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Post-Quantum Hybrid Envelope Attestation
  const [pqAlg, setPqAlg] = useState<SignatureAlgorithm>('HYBRID_ED25519_MLDSA65');
  const [pqRunning, setPqRunning] = useState(false);
  const [pqSuite, setPqSuite] = useState<GeneratedPqDemoSuite<MasterOwnerGovernanceAction> | null>(null);
  const [pqServerCheck, setPqServerCheck] = useState<{
    checked: boolean;
    valid: boolean;
    durationMs?: number;
    error?: string;
  } | null>(null);
  const [pqTamperCheck, setPqTamperCheck] = useState<PqVerificationResult | null>(null);

  const vaultHealthChecks = useMemo(() => {
    const assets: WrappedAssetSymbol[] = ['wBTC', 'wETH'];
    const depth = Math.max(0, Number(requiredFinalityDepth) || 0);
    const minRatio = Math.max(0, Number(minCollateralRatioBps) || 10000);

    return assets.map((asset) => {
      const telemetry = buildVaultTelemetryFromSubstrateState(state, asset);
      try {
        manager.assertVaultHealthy(telemetry, depth, state.blockNumber, minRatio);
        return {
          asset,
          telemetry,
          healthy: true,
          message: 'Healthy: Finality & collateral parity verified.',
        };
      } catch (err) {
        return {
          asset,
          telemetry,
          healthy: false,
          message: err instanceof Error ? err.message : 'Vault health check failed',
        };
      }
    });
  }, [manager, minCollateralRatioBps, requiredFinalityDepth, state]);

  const handleFailoverRpc = () => {
    const next = manager.failoverRpc();
    setActiveEndpoint(next);
  };

  const handleSyncFromClaims = () => {
    setBulkQueue(initialClaimsFromState);
    setBatchNote('Synced bulk queue from current Substrate userClaims.');
  };

  const handleDuplicateFirstClaim = () => {
    setBulkQueue((prev) => (prev.length > 0 ? [...prev, { ...prev[0] }] : prev));
    setBatchNote('Added duplicate claimId to test batch deduplication.');
  };

  const handleRunBulkClaims = async () => {
    setRunningBatch(true);
    setBatchNote(null);
    let injectedFailUsed = false;

    try {
      const retries = Math.max(1, Number(maxRetries) || 3);
      const updated = await manager.processBulkClaims(bulkQueue, retries, async (item, endpoint) => {
        if (simulateTransientError && !injectedFailUsed) {
          injectedFailUsed = true;
          throw new Error(`RPC timeout on ${endpoint.url} (triggering failover)`);
        }
        return {
          txHash: `0x${item.claimId.replace(/[^a-f0-9]/gi, '').slice(0, 12).padEnd(12, 'a')}...`,
          finalized: true,
        };
      });

      setBulkQueue(updated);
      setActiveEndpoint(manager.getActiveEndpoint());
      const finalizedCount = updated.filter((i) => i.status === 'FINALIZED').length;
      setBatchNote(
        `Processed ${updated.length} unique claim(s) (${finalizedCount} finalized; duplicates skipped idempotently).`
      );
    } finally {
      setRunningBatch(false);
    }
  };

  const handleDryRunGovernance = () => {
    const validHex = /^0x[0-9a-fA-F]{2,}$/.test(govPayloadHex.trim());
    const validTarget = govTargetId.trim().length > 0;
    const isRoot =
      Boolean(state.rootOwner) &&
      state.activeOrigin.toLowerCase() === state.rootOwner?.toLowerCase();

    if (!validTarget || !validHex) {
      setGovDryRunPassed(false);
      setGovResult({
        ok: false,
        text: 'Dry-run failed: provide non-empty Target ID and even-length 0x payload hex.',
      });
      return;
    }
    if (!isRoot) {
      setGovDryRunPassed(false);
      setGovResult({
        ok: false,
        text: `Dry-run failed: active origin ${shortSs58(state.activeOrigin)} is not current RootOwner (${shortSs58(state.rootOwner)}).`,
      });
      return;
    }
    setGovDryRunPassed(true);
    setGovResult({
      ok: true,
      text: `Dry-run passed for ${govKind} on ${govTargetId} (${govPayloadHex}). Ready for Master-Owner preparation.`,
    });
  };

  const handlePrepareGovernanceAction = () => {
    try {
      const prepared = manager.prepareMasterOwnerAction({
        kind: govKind,
        targetId: govTargetId.trim(),
        payloadHex: govPayloadHex.trim(),
        rootSignerAddress: state.activeOrigin,
        dryRunPassed: govDryRunPassed,
      });
      if (prepared.kind === 'SET_VAULT_PAUSED' && onSetPause) {
        const lower = prepared.targetId.toLowerCase();
        const targetAssetId = lower.includes('1') || lower.includes('wbtc')
          ? 1
          : lower.includes('2') || lower.includes('weth')
            ? 2
            : null;
        const pauseFlag = !prepared.payloadHex.endsWith('00');
        onSetPause(targetAssetId, pauseFlag);
      }
      setGovResult({
        ok: true,
        text: `Prepared ${prepared.kind} for signer ${shortSs58(prepared.rootSignerAddress)} -> ${prepared.targetId} (dry-run verified).`,
      });
    } catch (err) {
      setGovResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Governance guard refused action.',
      });
    }
  };

  const handleRunPqAttestation = async () => {
    setPqRunning(true);
    setPqServerCheck(null);
    setPqTamperCheck(null);
    try {
      const govPayload: MasterOwnerGovernanceAction = {
        kind: govKind,
        targetId: govTargetId.trim() || 'asset:1',
        payloadHex: govPayloadHex.trim() || '0x0a0100',
        rootSignerAddress: state.activeOrigin,
        dryRunPassed: govDryRunPassed,
      };
      const suite = await signAndVerifyPqEnvelopeDemo(govPayload, pqAlg);
      setPqSuite(suite);

      try {
        const data = await fetchJson<{
          ok?: boolean;
          verifyDurationMs?: number;
          error?: string;
        }>('/api/crypto/verify-pq', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            envelope: suite.envelope,
            keyRecord: suite.keyRecord,
          }),
        });
        setPqServerCheck({
          checked: true,
          valid: Boolean(data.ok),
          durationMs: data.verifyDurationMs,
          error: !data.ok ? data.error : undefined,
        });
      } catch (err) {
        setPqServerCheck({
          checked: true,
          valid: false,
          error: err instanceof Error ? err.message : 'Server PQ verification request failed',
        });
      }
    } finally {
      setPqRunning(false);
    }
  };

  const handleTamperTestPq = async () => {
    if (!pqSuite) return;
    const tamperedEnvelope: PqSignedEnvelope<MasterOwnerGovernanceAction> = {
      ...pqSuite.envelope,
      payload: {
        ...pqSuite.envelope.payload,
        targetId: `${pqSuite.envelope.payload.targetId}-tampered`,
      },
    };
    const registry = createPqVerifierRegistry({
      [pqSuite.envelope.keyId]: pqSuite.keyRecord,
    });
    const res = await verifyPqEnvelope(
      tamperedEnvelope,
      registry,
      computeCanonicalSha3_256
    );
    setPqTamperCheck(res);
  };

  return (
    <section className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
      {/* Header + RPC Failover */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
        <div className="flex items-start gap-2.5">
          <Server className="h-4 w-4 mt-0.5 text-sky-600 dark:text-sky-400 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              GenesisVaultManager · RPC Failover, Finality Guard &amp; Bulk Claims
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Selected endpoint preview (P{activeEndpoint.priority}) — {activeEndpoint.label}:{' '}
              <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                {activeEndpoint.url}
              </span>{' '}
              · Genesis: <span className="font-mono">{activeEndpoint.expectedGenesisHash}</span><br />Cycling endpoints does not connect anything. P1 is local only; P2/P3 are placeholders, not live. Public RPC is Step 8.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleFailoverRpc}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Preview next endpoint (does not connect)
        </button>
      </div>

      <div className="p-6 space-y-6">
        {/* Vault Health Telemetry & Finality Guard */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Activity className="h-3.5 w-3.5 text-sky-500" />
              Vault Health Checks (Block #{state.blockNumber})
            </span>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                Min Finality Depth
                <input
                  type="number"
                  min={0}
                  value={requiredFinalityDepth}
                  onChange={(e) => setRequiredFinalityDepth(e.target.value)}
                  className="w-16 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                Min Parity (bps)
                <input
                  type="number"
                  min={0}
                  value={minCollateralRatioBps}
                  onChange={(e) => setMinCollateralRatioBps(e.target.value)}
                  className="w-20 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {vaultHealthChecks.map(({ asset, telemetry, healthy, message }) => (
              <div
                key={asset}
                className={`rounded-md border p-4 space-y-2 ${
                  healthy
                    ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/25'
                    : 'border-amber-200 bg-amber-50/50 dark:border-amber-900/50 dark:bg-amber-950/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    {asset} · {telemetry.zoneId}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      healthy
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {healthy ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <ShieldAlert className="h-3.5 w-3.5" />
                    )}
                    {healthy ? 'Healthy' : 'Blocked'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                  <div>
                    <span className="block text-[10px]">Locked</span>
                    <span>{telemetry.collateralLocked.toString()}</span>
                  </div>
                  <div>
                    <span className="block text-[10px]">Supply</span>
                    <span>{telemetry.wrappedSupply.toString()}</span>
                  </div>
                  <div>
                    <span className="block text-[10px]">Ratio</span>
                    <span>{telemetry.collateralRatioBps} bps</span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-700 dark:text-slate-300">{message}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Idempotent Bulk Claims Batch Processor */}
        <div className="border-t border-slate-100 pt-5 space-y-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Idempotent Bulk Claim Queue (processBulkClaims)
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Deduplicates claimIds in-batch, skips FINALIZED claims, and retries FAILED items with automatic RPC failover.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={simulateTransientError}
                  onChange={(e) => setSimulateTransientError(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Inject 1 RPC Error
              </label>
              <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400">
                Max Retries
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={maxRetries}
                  onChange={(e) => setMaxRetries(e.target.value)}
                  className="w-14 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </label>
              <button
                type="button"
                onClick={handleDuplicateFirstClaim}
                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                + Dup Claim
              </button>
              <button
                type="button"
                onClick={handleSyncFromClaims}
                className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Reset Queue
              </button>
              <button
                type="button"
                disabled={runningBatch}
                onClick={() => void handleRunBulkClaims()}
                className="inline-flex items-center gap-1 rounded bg-sky-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
              >
                <Play className="h-3 w-3" />
                {runningBatch ? 'Processing...' : 'Run Bulk Claims'}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded border border-slate-200 dark:border-slate-800">
            <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-slate-800">
              <thead className="bg-slate-50 text-[11px] text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2 text-left">Claim ID</th>
                  <th className="px-3 py-2 text-left">Recipient</th>
                  <th className="px-3 py-2 text-right">Amount (atomic)</th>
                  <th className="px-3 py-2 text-right">Attempts</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-left">Tx / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {bulkQueue.map((item, idx) => (
                  <tr key={`${item.claimId}-${idx}`}>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                      {item.claimId}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {shortSs58(item.recipient)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {item.amount.toString()}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{item.attempts}</td>
                    <td className="px-3 py-2 font-mono font-semibold text-[11px]">
                      <span
                        className={
                          item.status === 'FINALIZED'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : item.status === 'FAILED'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-sky-600 dark:text-sky-400'
                        }
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {item.txHash || item.lastError || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {batchNote && (
            <p className="text-[11px] text-sky-700 dark:text-sky-300">{batchNote}</p>
          )}
        </div>

        {/* Master-Owner Governance Dry-Run Gate */}
        <div className="border-t border-slate-100 pt-5 space-y-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                Master-Owner Governance Gate (prepareMasterOwnerAction)
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Requires explicit dry-run pass before signing privileged root extrinsics ({shortSs58(state.activeOrigin)}).
              </p>
            </div>
            <span
              className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                govDryRunPassed
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
              }`}
            >
              {govDryRunPassed ? 'Dry-Run Verified' : 'Dry-Run Pending'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Governance Action
              </label>
              <select
                value={govKind}
                onChange={(e) => {
                  setGovKind(e.target.value as MasterOwnerGovernanceAction['kind']);
                  setGovDryRunPassed(false);
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {GOVERNANCE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Target ID
              </label>
              <input
                type="text"
                value={govTargetId}
                onChange={(e) => {
                  setGovTargetId(e.target.value);
                  setGovDryRunPassed(false);
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                Encoded Payload Hex
              </label>
              <input
                type="text"
                value={govPayloadHex}
                onChange={(e) => {
                  setGovPayloadHex(e.target.value);
                  setGovDryRunPassed(false);
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDryRunGovernance}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              1. Simulate Dry-Run
            </button>
            <button
              type="button"
              onClick={handlePrepareGovernanceAction}
              className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500"
            >
              2. Prepare Master-Owner Extrinsic
            </button>
          </div>

          {govResult && (
            <div
              className={`rounded border px-3 py-2 text-[11px] ${
                govResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300'
                  : 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300'
              }`}
            >
              {govResult.text}
            </div>
          )}
        </div>

        {/* Post-Quantum Hybrid Envelope Attestation */}
        <div className="border-t border-slate-100 pt-5 space-y-3 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <ShieldCheck className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                Post-Quantum Hybrid Envelope Attestation (SHA3-256 · ML-DSA-65 / SLH-DSA)
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Canonical SHA3-256 payload digest + dual classical &amp; NIST FIPS 204/205 post-quantum verification via createPqVerifierRegistry.
              </p>
            </div>
            {pqSuite && (
              <span
                className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  pqSuite.verification.valid
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                }`}
              >
                {pqSuite.verification.valid ? 'PQ + Classical Verified' : 'Verification Failed'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={pqAlg}
              onChange={(e) => setPqAlg(e.target.value as SignatureAlgorithm)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="HYBRID_ED25519_MLDSA65">HYBRID_ED25519_MLDSA65 (Ed25519 + ML-DSA-65)</option>
              <option value="HYBRID_ECDSA_MLDSA65">HYBRID_ECDSA_MLDSA65 (secp256k1 + ML-DSA-65)</option>
              <option value="SLH_DSA_SHA2_256S">SLH_DSA_SHA2_256S (NIST FIPS 205 Hash-Based, ~5s sign)</option>
            </select>

            <button
              type="button"
              disabled={pqRunning}
              onClick={() => void handleRunPqAttestation()}
              className="inline-flex items-center gap-1.5 rounded bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-600 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {pqRunning ? 'Signing & Verifying...' : 'Sign & Verify PQ Envelope'}
            </button>

            {pqSuite && (
              <button
                type="button"
                onClick={() => void handleTamperTestPq()}
                className="inline-flex items-center gap-1.5 rounded border border-amber-400/60 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Simulate Tamper Check
              </button>
            )}
          </div>

          {pqSuite && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3 text-[11px] space-y-2 dark:border-slate-800 dark:bg-slate-950/70">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 font-mono">
                <div>
                  <span className="text-slate-500">Algorithm: </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{pqSuite.envelope.alg}</span>
                </div>
                <div>
                  <span className="text-slate-500">Sign / Verify: </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {pqSuite.signDurationMs}ms / {pqSuite.verifyDurationMs}ms
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">PQ Key / Sig: </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {pqSuite.pqPublicKeyBytes}B / {pqSuite.pqSignatureBytes}B
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Server Verify: </span>
                  <span
                    className={`font-semibold ${
                      pqServerCheck?.valid
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {pqServerCheck?.checked
                      ? pqServerCheck.valid
                        ? `Verified (${pqServerCheck.durationMs ?? 0}ms)`
                        : pqServerCheck.error || 'Failed'
                      : 'Checking...'}
                  </span>
                </div>
              </div>

              <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400 break-all">
                SHA3-256 Digest: {pqSuite.envelope.payloadDigestSha3_256}
              </div>

              {pqTamperCheck && (
                <div
                  className={`rounded border px-2.5 py-1.5 font-mono text-[11px] ${
                    !pqTamperCheck.valid
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
                  }`}
                >
                  {!pqTamperCheck.valid
                    ? `Tamper Rejected as Expected: ${pqTamperCheck.reasons.join(' ')}`
                    : 'Unexpected: tampered payload accepted.'}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
