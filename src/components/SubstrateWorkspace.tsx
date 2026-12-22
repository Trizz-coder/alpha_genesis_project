import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FastForward,
  KeyRound,
  Lock,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Unlock,
  XCircle,
} from 'lucide-react';
import {
  DOMAIN_LABELS,
  DomainId,
  ExtrinsicRecord,
  SubstrateState,
  SubstrateWeightEstimate,
  estimateSubstrateExtrinsic,
  formatAssetAmount,
  parseSubstrateAmount,
  randomBytes32Hex,
  sha256HexBytes32,
  shortSs58,
} from '../engine/substrateSimulator';
import { SubstrateMarketsPanel } from './SubstrateMarketsPanel';
import type { StockQuoteItem, StockPaperTrade, StocksPaperState } from '../engine/stocksPaperEngine';

const AlphaZoneTerminal = lazy(() =>
  import('./AlphaZoneTerminal').then((m) => ({ default: m.AlphaZoneTerminal }))
);

type WorkspaceTab = 'mint' | 'create_claim' | 'settle_reclaim' | 'balances' | 'markets' | 'terminal';

const WeightEstimateCard: React.FC<{
  label?: string;
  estimate: SubstrateWeightEstimate;
}> = ({ label, estimate }) => (
  <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs space-y-1.5 dark:border-slate-800 dark:bg-slate-950/70">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="text-slate-500 dark:text-slate-400">
        {label ? <span className="font-semibold text-slate-700 dark:text-slate-300 mr-1.5">{label}</span> : 'Est. Weight:'}{' '}
        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
          {estimate.refTime.toLocaleString('en-US')} ref_time · {estimate.proofSizeBytes.toLocaleString('en-US')} B PoV
        </span>
      </div>
      <span
        className={`font-mono font-semibold ${
          estimate.willFail ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'
        }`}
      >
        {estimate.willFail ? `Err(${estimate.dispatchError})` : 'Pre-flight: Ok(())'}
      </span>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
      <span>
        DB Weight: {estimate.storageReads}R/{estimate.storageWrites}W ({estimate.dbWeightRefTime.toLocaleString('en-US')} ps)
      </span>
      <span>Pallet Base: {estimate.declaredPalletWeight.toLocaleString('en-US')} ps</span>
      <span>Encoded: {estimate.encodedBytes} B</span>
      <span>
        Block Cap: {estimate.blockRefTimePct.toFixed(4)}% ref · {estimate.blockPovPct.toFixed(3)}% PoV
      </span>
      <span>Est. Fee: {estimate.estimatedFeeUnits} UNIT</span>
    </div>
    {estimate.note && (
      <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">{estimate.note}</p>
    )}
  </div>
);

interface SubstrateWorkspaceProps {
  state: SubstrateState;
  lastRecord: ExtrinsicRecord | null;
  onSwitchOrigin: (ss58: string) => void;
  onAdvanceBlocks: (delta: number) => void;
  onAttestReserve: (sourceDomain: DomainId, nonce: number, assetId: number, amount: bigint) => void;
  onMintWrapped: (assetId: number, recipient: string, amount: bigint) => void;
  onCreateClaim: (
    claimId: string,
    routeId: number,
    assetId: number,
    amount: bigint,
    hashlock: string,
    expiresAt: number
  ) => void;
  onSettleClaim: (claimId: string, preimage: string, beneficiary: string) => void;
  onReclaimClaim: (claimId: string) => void;
  stockQuotes?: StockQuoteItem[];
  lastStocksFetchedAt?: string | null;
  stocksPaperState?: StocksPaperState;
  onExecuteZoneStockPaperTrade?: (params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    price: number;
    feeUsd: number;
  }) => { ok: boolean; message: string; receipt?: StockPaperTrade };
}

export const SubstrateWorkspace: React.FC<SubstrateWorkspaceProps> = ({
  state,
  lastRecord,
  onSwitchOrigin,
  onAdvanceBlocks,
  onAttestReserve,
  onMintWrapped,
  onCreateClaim,
  onSettleClaim,
  onReclaimClaim,
  stockQuotes,
  lastStocksFetchedAt,
  stocksPaperState,
  onExecuteZoneStockPaperTrade,
}) => {
  const [tab, setTab] = useState<WorkspaceTab>('mint');
  const [selectedAssetId, setSelectedAssetId] = useState<number>(1);
  const [attestDomain, setAttestDomain] = useState<DomainId>(1);
  const [attestNonce, setAttestNonce] = useState<string>('2');
  const [attestAmount, setAttestAmount] = useState<string>('2.0');
  const [mintRecipient, setMintRecipient] = useState<string>(state.accounts[1]?.ss58 || '');
  const [mintAmount, setMintAmount] = useState<string>('0.5');

  const [claimIdInput, setClaimIdInput] = useState<string>(() => randomBytes32Hex());
  const [claimRouteId, setClaimRouteId] = useState<number>(101);
  const [claimAmount, setClaimAmount] = useState<string>('0.25');
  const [preimageSecret, setPreimageSecret] = useState<string>(() => randomBytes32Hex());
  const [claimExpiresDelta, setClaimExpiresDelta] = useState<string>('25');

  const [settleClaimId, setSettleClaimId] = useState<string>('');
  const [settlePreimage, setSettlePreimage] = useState<string>('');
  const [settleBeneficiary, setSettleBeneficiary] = useState<string>(state.accounts[2]?.ss58 || '');

  const [formError, setFormError] = useState<string | null>(null);

  const caller = state.activeOrigin;
  const assetMeta =
    state.knownAssets.find((a) => a.assetId === selectedAssetId) || state.knownAssets[0];
  const assetCfg = state.assets[selectedAssetId];
  const reservesRaw = BigInt(state.verifiedLockedReserves[selectedAssetId] || '0');
  const mintedRaw = BigInt(state.totalWrappedMinted[selectedAssetId] || '0');
  const availableToMint = reservesRaw > mintedRaw ? reservesRaw - mintedRaw : 0n;

  const computedHashlock = useMemo(() => sha256HexBytes32(preimageSecret), [preimageSecret]);

  const roleLabelsFor = (ss58: string): string => {
    const roles: string[] = [];
    if (state.rootOwner === ss58) roles.push('RootOwner');
    if (state.pendingOwner === ss58) roles.push('PendingOwner');
    if (state.routeOperator === ss58) roles.push('RouteOperator');
    if (state.emergencyGuardian === ss58) roles.push('Guardian');
    return roles.length > 0 ? roles.join(' · ') : 'Signed User';
  };

  const activeClaimsList = useMemo(
    () => Object.values(state.userClaims).sort((a, b) => b.expiresAt - a.expiresAt),
    [state.userClaims]
  );

  const openClaimsCount = activeClaimsList.filter((c) => !c.settled).length;

  const attestWeight = useMemo<SubstrateWeightEstimate>(() => {
    const nonce = Number(attestNonce);
    let amt = 0n;
    try {
      amt = parseSubstrateAmount(attestAmount, assetMeta.decimals);
    } catch {
      amt = 0n;
    }
    return estimateSubstrateExtrinsic(state, {
      type: 'attest_reserve_lock',
      sourceDomain: attestDomain,
      nonce: Number.isInteger(nonce) && nonce >= 0 ? nonce : 0,
      assetId: selectedAssetId,
      amountLocked: amt,
    });
  }, [state, attestDomain, attestNonce, selectedAssetId, attestAmount, assetMeta.decimals]);

  const mintWeight = useMemo<SubstrateWeightEstimate>(() => {
    let amt = 0n;
    try {
      amt = parseSubstrateAmount(mintAmount, assetMeta.decimals);
    } catch {
      amt = 0n;
    }
    return estimateSubstrateExtrinsic(state, {
      type: 'mint_wrapped',
      assetId: selectedAssetId,
      recipient: mintRecipient,
      amount: amt,
    });
  }, [state, selectedAssetId, mintRecipient, mintAmount, assetMeta.decimals]);

  const createClaimWeight = useMemo<SubstrateWeightEstimate>(() => {
    const delta = Number(claimExpiresDelta);
    let amt = 0n;
    try {
      amt = parseSubstrateAmount(claimAmount, assetMeta.decimals);
    } catch {
      amt = 0n;
    }
    return estimateSubstrateExtrinsic(state, {
      type: 'create_ilp_claim',
      claimId: claimIdInput,
      routeId: claimRouteId,
      assetId: selectedAssetId,
      amount: amt,
      hashlock: computedHashlock,
      expiresAt: state.blockNumber + (Number.isInteger(delta) && delta >= 0 ? delta : 0),
    });
  }, [
    state,
    claimIdInput,
    claimRouteId,
    selectedAssetId,
    claimAmount,
    assetMeta.decimals,
    computedHashlock,
    claimExpiresDelta,
  ]);

  const settleWeight = useMemo<SubstrateWeightEstimate>(
    () =>
      estimateSubstrateExtrinsic(state, {
        type: 'settle_ilp_claim',
        claimId: settleClaimId.trim() || '0x' + '00'.repeat(32),
        preimage: settlePreimage.trim() || '0x' + '00'.repeat(32),
        beneficiary: settleBeneficiary,
      }),
    [state, settleClaimId, settlePreimage, settleBeneficiary]
  );

  const reclaimWeight = useMemo<SubstrateWeightEstimate>(
    () =>
      estimateSubstrateExtrinsic(state, {
        type: 'reclaim_expired_claim',
        claimId: settleClaimId.trim() || '0x' + '00'.repeat(32),
      }),
    [state, settleClaimId]
  );

  const handleAttestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const nonce = Number(attestNonce);
    if (!Number.isInteger(nonce) || nonce < 0) {
      setFormError('PacketNonce must be a non-negative integer');
      return;
    }
    try {
      const amt = parseSubstrateAmount(attestAmount, assetMeta.decimals);
      onAttestReserve(attestDomain, nonce, selectedAssetId, amt);
      setAttestNonce(String(nonce + 1));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Invalid attestation amount');
    }
  };

  const handleMintSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    try {
      const amt = parseSubstrateAmount(mintAmount, assetMeta.decimals);
      onMintWrapped(selectedAssetId, mintRecipient, amt);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Invalid mint amount');
    }
  };

  const handleCreateClaimSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const delta = Number(claimExpiresDelta);
    if (!Number.isInteger(delta) || delta < 0) {
      setFormError('Expiry delta blocks must be a non-negative integer');
      return;
    }
    try {
      const amt = parseSubstrateAmount(claimAmount, assetMeta.decimals);
      onCreateClaim(
        claimIdInput,
        claimRouteId,
        selectedAssetId,
        amt,
        computedHashlock,
        state.blockNumber + delta
      );
      setSettleClaimId(claimIdInput);
      setSettlePreimage(preimageSecret);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Invalid claim amount');
    }
  };

  const handleSettleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!settleClaimId.trim()) {
      setFormError('Enter or select a ClaimId');
      return;
    }
    onSettleClaim(settleClaimId.trim(), settlePreimage.trim(), settleBeneficiary);
  };

  const tabs: { id: WorkspaceTab; label: string }[] = [
    { id: 'mint', label: 'Proof-of-Reserve & Mint' },
    { id: 'create_claim', label: 'create_ilp_claim()' },
    { id: 'settle_reclaim', label: 'settle / reclaim HTLC' },
    { id: 'balances', label: 'UserBalances' },
    { id: 'markets', label: 'Markets & Equity Pallet' },
    { id: 'terminal', label: 'Live Parachain RPC' },
  ];

  return (
    <div className="space-y-6">
      {/* Top Origin Switcher + Block & Pause Controls */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Parachain Origin Account
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Select AccountId32 origin for dispatchables (Travis Bartlett=RootOwner & EmergencyGuardian, Northwave Operator=RouteOperator)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                Block #{state.blockNumber.toLocaleString('en-US')}
              </span>
              <button
                type="button"
                onClick={() => onAdvanceBlocks(10)}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                <FastForward className="h-3 w-3" />
                +10 Blocks
              </button>
              <button
                type="button"
                onClick={() => onAdvanceBlocks(state.epochLength)}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                +{state.epochLength} (Epoch)
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
            {state.accounts.map((acc) => {
              const active = acc.ss58 === caller;
              return (
                <button
                  key={acc.ss58}
                  type="button"
                  onClick={() => onSwitchOrigin(acc.ss58)}
                  className={`flex flex-col items-start rounded-md border px-3 py-2 text-left transition-colors ${
                    active
                      ? 'border-sky-600 bg-sky-50/70 text-slate-900 dark:border-sky-500 dark:bg-sky-950/40 dark:text-slate-100'
                      : 'border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-xs font-semibold truncate">{acc.label}</span>
                    <span className="font-mono text-[10px] text-slate-400">{acc.uriHint}</span>
                  </div>
                  <span className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {shortSs58(acc.ss58)}
                  </span>
                  <span className="mt-1 text-[11px] font-medium text-sky-700 dark:text-sky-400 truncate max-w-full">
                    {roleLabelsFor(acc.ss58)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 grid grid-cols-2 rounded-lg border border-slate-200 bg-white divide-x divide-y divide-slate-200 dark:border-slate-800 dark:bg-slate-900 dark:divide-slate-800">
          <div className="p-4 flex flex-col justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              VerifiedLockedReserves ({assetMeta.symbol})
            </span>
            <div className="mt-1.5 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {formatAssetAmount(reservesRaw, assetMeta.decimals, 4)} {assetMeta.symbol}
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              AssetId #{selectedAssetId}
            </span>
          </div>

          <div className="p-4 flex flex-col justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              TotalWrappedMinted ({assetMeta.symbol})
            </span>
            <div className="mt-1.5 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {formatAssetAmount(mintedRaw, assetMeta.decimals, 4)} {assetMeta.symbol}
            </div>
            <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
              {mintedRaw <= reservesRaw ? 'PoR Invariant Held' : 'PoR Breach'}
            </span>
          </div>

          <div className="p-4 flex flex-col justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              GlobalPaused · Asset Paused
            </span>
            <div
              className={`mt-1.5 text-sm font-semibold ${
                state.globalPaused || assetCfg?.paused
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {state.globalPaused
                ? 'Bridge Halted'
                : assetCfg?.paused
                  ? `${assetMeta.symbol} Halted`
                  : 'Operational'}
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              EpochLength: {state.epochLength} blks
            </span>
          </div>

          <div className="p-4 flex flex-col justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Open HTLC Claims
            </span>
            <div className="mt-1.5 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {openClaimsCount} / {activeClaimsList.length}
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Active UserClaims map
            </span>
          </div>
        </div>
      </div>

      {/* Asset Selector Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Target Asset:</span>
          {state.knownAssets.map((a) => {
            const registered = Boolean(state.assets[a.assetId]);
            const active = a.assetId === selectedAssetId;
            return (
              <button
                key={a.assetId}
                type="button"
                onClick={() => setSelectedAssetId(a.assetId)}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-sky-600 bg-sky-50 text-sky-800 dark:border-sky-500 dark:bg-sky-950/50 dark:text-sky-300'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                #{a.assetId} {a.symbol} {!registered ? '(Unregistered)' : ''}
              </button>
            );
          })}
        </div>

        {assetCfg && (
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            <span>
              Epoch: {formatAssetAmount(assetCfg.mintedThisEpoch, assetMeta.decimals, 2)} /{' '}
              {formatAssetAmount(assetCfg.epochMintLimit, assetMeta.decimals, 2)}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Cap: {formatAssetAmount(assetCfg.maxSupplyCap, assetMeta.decimals, 0)} {assetMeta.symbol}
            </span>
          </div>
        )}
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 p-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    setFormError(null);
                  }}
                  className={`flex-1 px-3 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    tab === item.id
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-6 space-y-6">
            {tab === 'mint' && (
              <>
                {/* 1. attest_reserve_lock */}
                <form
                  onSubmit={handleAttestSubmit}
                  className="space-y-4 border-b border-slate-100 pb-6 dark:border-slate-800"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        1. attest_reserve_lock (RootOwner)
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Records L1/Zone collateral lock into VerifiedLockedReserves with (DomainId, PacketNonce) replay protection.
                      </p>
                    </div>
                    <span className="font-mono text-xs text-slate-500 shrink-0">call_index(4)</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        source_domain (u8)
                      </label>
                      <select
                        value={attestDomain}
                        onChange={(e) => setAttestDomain(Number(e.target.value) as DomainId)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {([1, 2, 3, 4] as DomainId[]).map((d) => (
                          <option key={d} value={d}>
                            {d} · {DOMAIN_LABELS[d]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        PacketNonce (u64)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={attestNonce}
                        onChange={(e) => setAttestNonce(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        amount_locked ({assetMeta.symbol})
                      </label>
                      <input
                        type="text"
                        value={attestAmount}
                        onChange={(e) => setAttestAmount(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <WeightEstimateCard estimate={attestWeight} />

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      ProcessedPackets({attestDomain}, {attestNonce}) ={' '}
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {state.processedPackets[`${attestDomain}:${attestNonce}`] ? 'true (Replay!)' : 'false'}
                      </span>
                    </span>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      Attest Reserve Lock
                    </button>
                  </div>
                </form>

                {/* 2. mint_wrapped */}
                <form onSubmit={handleMintSubmit} className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        2. mint_wrapped (RootOwner · PoR + Epoch Bounded)
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        Enforces GlobalPaused, asset.paused, EpochMintLimit, MaxSupplyCap, and TotalWrappedMinted &lt;= VerifiedLockedReserves.
                      </p>
                    </div>
                    <span className="font-mono text-xs text-slate-500 shrink-0">call_index(5)</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Recipient AccountId32
                      </label>
                      <select
                        value={mintRecipient}
                        onChange={(e) => setMintRecipient(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {state.accounts.map((acc) => (
                          <option key={acc.ss58} value={acc.ss58}>
                            {acc.label} ({shortSs58(acc.ss58)})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          Amount ({assetMeta.symbol})
                        </label>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          Headroom: {formatAssetAmount(availableToMint, assetMeta.decimals, 4)}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={mintAmount}
                        onChange={(e) => setMintAmount(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <WeightEstimateCard estimate={mintWeight} />

                  {formError && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">{formError}</p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Mint Wrapped {assetMeta.symbol}
                    </button>
                  </div>
                </form>
              </>
            )}

            {tab === 'create_claim' && (
              <form onSubmit={handleCreateClaimSubmit} className="space-y-4">
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Lock Balance into HTLC UserClaim
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Checks Route active &amp; flow limit, deducts caller&apos;s UserBalances[{assetMeta.symbol}], and inserts SHA-256 hashlock claim.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-500 shrink-0">call_index(6)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Route ID
                    </label>
                    <select
                      value={claimRouteId}
                      onChange={(e) => setClaimRouteId(Number(e.target.value))}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    >
                      {Object.values(state.routes).map((r) => (
                        <option key={r.routeId} value={r.routeId}>
                          #{r.routeId} → {DOMAIN_LABELS[r.destinationDomain]} ({r.active ? 'Active' : 'Inactive'})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Amount ({assetMeta.symbol})
                      </label>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        Bal: {formatAssetAmount(state.userBalances[caller]?.[selectedAssetId] || '0', assetMeta.decimals, 4)}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={claimAmount}
                      onChange={(e) => setClaimAmount(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Expiry (+Blocks)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={claimExpiresDelta}
                      onChange={(e) => setClaimExpiresDelta(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      claim_id ([u8; 32] hex)
                    </label>
                    <button
                      type="button"
                      onClick={() => setClaimIdInput(randomBytes32Hex())}
                      className="text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
                    >
                      Random ClaimId
                    </button>
                  </div>
                  <input
                    type="text"
                    value={claimIdInput}
                    onChange={(e) => setClaimIdInput(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div className="space-y-2 rounded-md bg-slate-50 p-3.5 dark:bg-slate-950">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Secret Preimage ([u8; 32]) → sha2_256(&amp;preimage)
                    </label>
                    <button
                      type="button"
                      onClick={() => setPreimageSecret(randomBytes32Hex())}
                      className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Regenerate
                    </button>
                  </div>
                  <input
                    type="text"
                    value={preimageSecret}
                    onChange={(e) => setPreimageSecret(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 break-all">
                    hashlock: {computedHashlock}
                  </div>
                </div>

                <WeightEstimateCard estimate={createClaimWeight} />

                {formError && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">{formError}</p>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    expires_at = Block #{state.blockNumber + (Number(claimExpiresDelta) || 0)}
                  </span>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Submit create_ilp_claim
                  </button>
                </div>
              </form>
            )}

            {tab === 'settle_reclaim' && (
              <form onSubmit={handleSettleSubmit} className="space-y-4">
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Settle or Reclaim HTLC UserClaim
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      settle_ilp_claim verifies sha2_256(preimage) == hashlock before expiry; reclaim_expired_claim returns funds after expiry.
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-500 shrink-0">call_index(7 / 8)</span>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Target ClaimId
                  </label>
                  <input
                    type="text"
                    value={settleClaimId}
                    onChange={(e) => setSettleClaimId(e.target.value)}
                    placeholder="0x... (or click Load on an active claim to the right)"
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Preimage ([u8; 32] hex — required for settle_ilp_claim)
                  </label>
                  <input
                    type="text"
                    value={settlePreimage}
                    onChange={(e) => setSettlePreimage(e.target.value)}
                    placeholder="0x..."
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Beneficiary AccountId32
                  </label>
                  <select
                    value={settleBeneficiary}
                    onChange={(e) => setSettleBeneficiary(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    {state.accounts.map((acc) => (
                      <option key={acc.ss58} value={acc.ss58}>
                        {acc.label} ({shortSs58(acc.ss58)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2.5">
                  <WeightEstimateCard label="reclaim_expired_claim:" estimate={reclaimWeight} />
                  <WeightEstimateCard label="settle_ilp_claim (+sha2_256):" estimate={settleWeight} />
                </div>

                {formError && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400">{formError}</p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (!settleClaimId.trim()) {
                        setFormError('Enter a ClaimId to reclaim');
                        return;
                      }
                      setFormError(null);
                      onReclaimClaim(settleClaimId.trim());
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reclaim Expired Claim
                  </button>

                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    Settle HTLC Claim
                  </button>
                </div>
              </form>
            )}

            {tab === 'balances' && (
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  UserBalances DoubleMap Snapshot
                </h3>
                <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Account</th>
                        {state.knownAssets.map((a) => (
                          <th key={a.assetId} className="px-4 py-2.5 font-medium text-right">
                            #{a.assetId} {a.symbol}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {state.accounts.map((acc) => (
                        <tr key={acc.ss58}>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {acc.label}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {roleLabelsFor(acc.ss58)}
                            </div>
                          </td>
                          {state.knownAssets.map((a) => (
                            <td
                              key={a.assetId}
                              className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200"
                            >
                              {formatAssetAmount(
                                state.userBalances[acc.ss58]?.[a.assetId] || '0',
                                a.decimals,
                                6
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'markets' && (
              <SubstrateMarketsPanel
                activeOrigin={caller}
                blockNumber={state.blockNumber}
                zoneAdmin={state.rootOwner || state.accounts[0]?.ss58 || ''}
                accounts={state.accounts}
              />
            )}

            {tab === 'terminal' && (
              <Suspense
                fallback={
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                    Loading @polkadot/api runtime terminal...
                  </div>
                }
              >
                <AlphaZoneTerminal
                  stockQuotes={stockQuotes}
                  lastStocksFetchedAt={lastStocksFetchedAt}
                  stocksPaperState={stocksPaperState}
                  onExecuteZoneStockPaperTrade={onExecuteZoneStockPaperTrade}
                />
              </Suspense>
            )}
          </div>
        </div>

        {/* Right: Extrinsic DispatchResult + Active HTLC Claims Inspector */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Latest Extrinsic DispatchResult
              </h3>
              {lastRecord && (
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    lastRecord.outcome === 'Ok'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {lastRecord.outcome === 'Ok' ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  {lastRecord.outcome === 'Ok' ? 'Ok(())' : 'Err(DispatchError)'}
                </span>
              )}
            </div>

            {lastRecord ? (
              <div className="mt-4 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">Extrinsic</span>
                  <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate max-w-[260px]">
                    {lastRecord.callName}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">Signer · Block</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                    {shortSs58(lastRecord.caller)} · #{lastRecord.blockNumber.toLocaleString('en-US')}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">Consumed Weight</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                    {lastRecord.weight.toLocaleString('en-US')} ref_time
                  </span>
                </div>

                {lastRecord.dispatchError && (
                  <div className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      Pallet Error
                    </div>
                    <div className="mt-1 font-mono text-xs">{lastRecord.dispatchError}</div>
                  </div>
                )}

                {lastRecord.note && (
                  <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                    {lastRecord.note}
                  </div>
                )}

                <div>
                  <span className="text-slate-500 dark:text-slate-400">
                    Deposited Events ({lastRecord.events.length})
                  </span>
                  {lastRecord.events.length === 0 ? (
                    <p className="mt-1 text-slate-400 dark:text-slate-500">No events deposited.</p>
                  ) : (
                    <div className="mt-1.5 space-y-1.5">
                      {lastRecord.events.map((ev, idx) => (
                        <div
                          key={idx}
                          className="rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                        >
                          <div className="font-semibold text-sky-700 dark:text-sky-400">
                            {ev.pallet}.{ev.variant}
                          </div>
                          <div className="mt-0.5 text-slate-600 dark:text-slate-400 break-all">
                            {Object.entries(ev.fields)
                              .map(([k, v]) => `${k}: ${v}`)
                              .join(' · ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Submit any pallet extrinsic to inspect DispatchResult and deposited FRAME events.
              </p>
            )}
          </div>

          {/* Active UserClaims Quick-Load Card */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                On-Chain UserClaims ({activeClaimsList.length})
              </h3>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                Now: #{state.blockNumber}
              </span>
            </div>

            {activeClaimsList.length === 0 ? (
              <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                No escrowed HTLC claims yet. Create one via create_ilp_claim() to test settle_ilp_claim, reclaim_expired_claim, or ILP Router settlement.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                {activeClaimsList.slice(0, 5).map((c) => {
                  const meta = state.knownAssets.find((a) => a.assetId === c.assetId);
                  const dec = meta?.decimals ?? 8;
                  const expired = state.blockNumber > c.expiresAt;
                  return (
                    <div key={c.claimId} className="py-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {c.claimId.slice(0, 12)}...
                        </span>
                        <span
                          className={`font-medium ${
                            c.settled
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : expired
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-sky-700 dark:text-sky-400'
                          }`}
                        >
                          {c.settled ? 'Settled' : expired ? 'Expired (Reclaimable)' : `Active (exp #${c.expiresAt})`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">
                          {formatAssetAmount(c.amount, dec, 4)} {meta?.symbol || `#${c.assetId}`} ·{' '}
                          {shortSs58(c.owner)}
                        </span>
                        {!c.settled && (
                          <button
                            type="button"
                            onClick={() => {
                              setSettleClaimId(c.claimId);
                              setTab('settle_reclaim');
                            }}
                            className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline dark:text-sky-400 whitespace-nowrap"
                          >
                            Load
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Global Pause Banner if paused */}
      {state.globalPaused && (
        <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            GlobalPaused is true — mint_wrapped and create_ilp_claim will revert with BridgePaused until RootOwner or EmergencyGuardian unpauses in Role &amp; Ops.
          </span>
        </div>
      )}
    </div>
  );
};
