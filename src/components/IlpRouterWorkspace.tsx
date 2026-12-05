import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Link2,
  Play,
  Send,
  ShieldAlert,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  HARDENED_ILP_ROUTER_SOURCE,
  ILP_AUDIT_FINDINGS,
  ILP_ROUTER_SOURCE,
  IlpAuditFinding,
  PARACHAIN_ILP_ROUTER_SOURCE,
} from '../contract/ilpSource';
import { formatUnits } from '../engine/evmSimulator';
import {
  BLOCK_TIME_MS,
  IlpPacketLog,
  IlpPreparePacket,
  IlpRouterState,
  SAFETY_BUFFER_BLOCKS,
  generateRandomPreimageHex,
  sha256Hex,
} from '../engine/ilpSimulator';
import {
  SubstrateAccount,
  SubstrateState,
  randomBytes32Hex,
  sha256HexBytes32,
  shortSs58,
} from '../engine/substrateSimulator';
import { IlpRouteNetworkGraph } from './IlpRouteNetworkGraph';

interface IlpRouterWorkspaceProps {
  ilpState: IlpRouterState;
  subState: SubstrateState;
  substrateAccounts: SubstrateAccount[];
  onDispatchPacket: (
    peerId: string,
    packet: IlpPreparePacket,
    preimageHex: string
  ) => Promise<IlpPacketLog>;
  onDispatchParachainHtlc: (params: {
    peerId: string;
    claimIdHex: string;
    routeId: number;
    amountAtomic: string;
    executionCondition: string;
    expiresAtMs: number;
    preimageHex: string;
    connectorAccount: string;
  }) => Promise<IlpPacketLog>;
  onChangeSpread: (bps: number) => void;
  onChangeMaxHourlyFlow: (maxFlow: string) => void;
  onToggleHardened: (enabled: boolean) => void;
  onRunAuditScenario: (key: IlpAuditFinding['scenarioKey']) => void;
}

export const IlpRouterWorkspace: React.FC<IlpRouterWorkspaceProps> = ({
  ilpState,
  subState,
  substrateAccounts,
  onDispatchPacket,
  onDispatchParachainHtlc,
  onChangeSpread,
  onChangeMaxHourlyFlow,
  onToggleHardened,
  onRunAuditScenario,
}) => {
  const [subTab, setSubTab] = useState<'router' | 'audit' | 'parachain_src' | 'source' | 'hardened'>(
    'router'
  );
  const [routerMode, setRouterMode] = useState<'parachain-htlc' | 'standalone'>('parachain-htlc');
  const [peerId, setPeerId] = useState('peer.rafiki.eu');
  const [targetLayer, setTargetLayer] = useState<'parachain' | 'zone'>('parachain');
  const [assetSymbol, setAssetSymbol] = useState<'BTC' | 'ETH' | 'AGW'>('AGW');
  const [amountAtomic, setAmountAtomic] = useState('1000000000000000000');
  const [recipientAccount, setRecipientAccount] = useState(
    substrateAccounts[1]?.ss58 || '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty'
  );
  const [preimageHex, setPreimageHex] = useState(() => generateRandomPreimageHex());
  const [executionCondition, setExecutionCondition] = useState('');
  const [ttlSeconds, setTtlSeconds] = useState('300');

  // Parachain HTLC router fields
  const [htlcClaimId, setHtlcClaimId] = useState(() => randomBytes32Hex());
  const [htlcRouteId, setHtlcRouteId] = useState<number>(101);
  const [htlcPreimage, setHtlcPreimage] = useState(() => randomBytes32Hex());
  const [htlcCondition, setHtlcCondition] = useState('');
  const [htlcTtlSec, setHtlcTtlSec] = useState('30');
  const [htlcAmount, setHtlcAmount] = useState('25000000');
  const [connectorAccount, setConnectorAccount] = useState(
    substrateAccounts[1]?.ss58 || '5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty'
  );

  const [copiedSource, setCopiedSource] = useState(false);
  const [chartUnit, setChartUnit] = useState<'agw' | 'atomic'>('agw');
  const lastLog = ilpState.packetLog[0] || null;

  useEffect(() => {
    setHtlcCondition(sha256HexBytes32(htlcPreimage));
  }, [htlcPreimage]);

  useEffect(() => {
    let active = true;
    sha256Hex(preimageHex)
      .then((hash) => {
        if (active) setExecutionCondition(hash);
      })
      .catch(() => {
        // leave manual condition
      });
    return () => {
      active = false;
    };
  }, [preimageHex]);

  const activeOnChainClaims = useMemo(
    () => Object.values(subState.userClaims),
    [subState.userClaims]
  );

  const throughputSeries = useMemo(() => {
    const recent = ilpState.packetLog.slice(0, 10).reverse();
    return recent.map((item, idx) => {
      const settledBig =
        item.outcome === 'Fulfill' && item.settledAmount ? BigInt(item.settledAmount) : 0n;
      const settledAgw = Number(settledBig) / 1e18;
      const settledAtomic = Number(settledBig);
      return {
        index: idx + 1,
        label: `#${idx + 1} · ${item.timestamp}`,
        timestamp: item.timestamp,
        peerId: item.peerId,
        outcome: item.outcome,
        rejectCode: item.rejectCode,
        destination: item.packet.destination,
        settledRaw: settledBig.toString(),
        settledAgw: Number.isFinite(settledAgw) ? settledAgw : 0,
        settledAtomic: Number.isFinite(settledAtomic) ? settledAtomic : 0,
      };
    });
  }, [ilpState.packetLog]);

  const totalSettledWindow = useMemo(() => {
    return ilpState.packetLog
      .slice(0, 10)
      .reduce(
        (acc, item) =>
          acc + (item.outcome === 'Fulfill' && item.settledAmount ? BigInt(item.settledAmount) : 0n),
        0n
      );
  }, [ilpState.packetLog]);

  const handleSendStandalone = async (e: React.FormEvent) => {
    e.preventDefault();
    const ttlMs = Number(ttlSeconds) * 1000;
    const packet: IlpPreparePacket = {
      amount: amountAtomic.trim(),
      destination:
        targetLayer === 'parachain' ? 'g.alpha.parachain.agw' : 'g.alpha.zoneA.voucher',
      executionCondition: executionCondition.trim(),
      expiresAt: Date.now() + (Number.isFinite(ttlMs) ? ttlMs : 300_000),
      metadata: {
        assetSymbol,
        recipientAccount: recipientAccount.trim(),
        targetLayer,
        assetIdOrDenom: targetLayer === 'parachain' ? '999' : `voucher.${assetSymbol.toLowerCase()}`,
      },
    };
    await onDispatchPacket(peerId, packet, preimageHex.trim());
  };

  const handleSendParachainHtlc = async (e: React.FormEvent) => {
    e.preventDefault();
    const ttlMs = Number(htlcTtlSec) * 1000;
    await onDispatchParachainHtlc({
      peerId,
      claimIdHex: htlcClaimId.trim(),
      routeId: htlcRouteId,
      amountAtomic: htlcAmount.trim(),
      executionCondition: htlcCondition.trim(),
      expiresAtMs: Date.now() + (Number.isFinite(ttlMs) ? ttlMs : 30_000),
      preimageHex: htlcPreimage.trim(),
      connectorAccount,
    });
  };

  const handleReplayLast = async () => {
    if (!lastLog) return;
    await onDispatchPacket(lastLog.peerId, lastLog.packet, lastLog.preimageHex);
  };

  const previewSpread = () => {
    try {
      const inc = BigInt(amountAtomic.trim() || '0');
      const fwd = (inc * (10_000n - BigInt(ilpState.spreadBps))) / 10_000n;
      return { fwd, fee: inc - fwd };
    } catch {
      return null;
    }
  };

  const spreadCalc = previewSpread();
  const routeFlowRecord = ilpState.hourlyFlow[htlcRouteId];

  const activeSourceText =
    subTab === 'parachain_src'
      ? PARACHAIN_ILP_ROUTER_SOURCE
      : subTab === 'hardened'
        ? HARDENED_ILP_ROUTER_SOURCE
        : ILP_ROUTER_SOURCE;

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
          <button
            type="button"
            onClick={() => setSubTab('router')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'router'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            ILP Packet Router
          </button>
          <button
            type="button"
            onClick={() => setSubTab('audit')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'audit'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Connector Audit
          </button>
          <button
            type="button"
            onClick={() => setSubTab('parachain_src')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'parachain_src'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Polkadot ILP Router
          </button>
          <button
            type="button"
            onClick={() => setSubTab('source')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'source'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Clearing Router
          </button>
          <button
            type="button"
            onClick={() => setSubTab('hardened')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'hardened'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Hardened Notes
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
            <button
              type="button"
              onClick={() => onToggleHardened(false)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                !ilpState.hardenedMode
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Raw Mode
            </button>
            <button
              type="button"
              onClick={() => onToggleHardened(true)}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                ilpState.hardenedMode
                  ? 'bg-white text-emerald-700 shadow-xs dark:bg-slate-800 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Hardened Guards
            </button>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-500 dark:text-slate-400">Spread (bps):</span>
            <input
              type="number"
              min={0}
              max={5000}
              value={ilpState.spreadBps}
              onChange={(e) => onChangeSpread(Math.max(0, Math.min(5000, Number(e.target.value) || 0)))}
              className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {subTab === 'router' && (
        <>
          {/* Peer Clearing Balances Strip */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {Object.entries(ilpState.peerBalances).map(([peer, bal]) => (
              <div
                key={peer}
                className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{peer}</span>
                <div className="mt-2 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {formatUnits(bal, 18, 6)} AGW-eq
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                  {bal} atomic units
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* Left: Composer (Switches between Parachain HTLC mode & Standalone mode) */}
            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 dark:border-slate-800">
                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
                  <button
                    type="button"
                    onClick={() => setRouterMode('parachain-htlc')}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      routerMode === 'parachain-htlc'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    Parachain HTLC (@polkadot/api)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRouterMode('standalone')}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      routerMode === 'standalone'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    Express Clearing Router
                  </button>
                </div>

                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  Peer: <span className="text-slate-700 dark:text-slate-200">{peerId}</span> · Buffer:{' '}
                  {SAFETY_BUFFER_BLOCKS} blks ({(SAFETY_BUFFER_BLOCKS * BLOCK_TIME_MS) / 1000}s)
                </span>
              </div>

              {routerMode === 'parachain-htlc' ? (
                <form onSubmit={handleSendParachainHtlc} className="p-6 space-y-4">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Parachain-Linked ILP Router (settleIlpClaim)
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Enforces T04 hourly route flow limit, queries Substrate UserClaims (F02/F00), checks {SAFETY_BUFFER_BLOCKS}-block safety buffer (R01), verifies SHA-256 preimage (F05), and calls settle_ilp_claim.
                    </p>
                  </div>

                  {/* Quick Load from Substrate UserClaims */}
                  {activeOnChainClaims.length > 0 && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                      <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-2">
                        Load Active On-Chain UserClaim from Substrate Pallet:
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {activeOnChainClaims.map((c) => (
                          <button
                            key={c.claimId}
                            type="button"
                            onClick={() => {
                              setHtlcClaimId(c.claimId);
                              setHtlcAmount(c.amount);
                              setHtlcCondition(c.hashlock);
                            }}
                            className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <Link2 className="h-3 w-3 text-sky-600" />
                            {c.claimId.slice(0, 10)}.. ({c.settled ? 'Settled' : `exp #${c.expiresAt}`})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Incoming Peer
                      </label>
                      <select
                        value={peerId}
                        onChange={(e) => setPeerId(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {Object.keys(ilpState.peerBalances).map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        routeId
                      </label>
                      <input
                        type="number"
                        value={htlcRouteId}
                        onChange={(e) => setHtlcRouteId(Number(e.target.value) || 0)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        packet.amount (atomic)
                      </label>
                      <input
                        type="text"
                        value={htlcAmount}
                        onChange={(e) => setHtlcAmount(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        ILP TTL (seconds)
                      </label>
                      <input
                        type="number"
                        value={htlcTtlSec}
                        onChange={(e) => setHtlcTtlSec(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        maxHourlyRouteFlow (T04 Breaker)
                      </label>
                      <input
                        type="text"
                        value={ilpState.maxHourlyRouteFlow}
                        onChange={(e) => onChangeMaxHourlyFlow(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <span className="mt-1 block font-mono text-[11px] text-slate-500 tabular-nums">
                        Route #{htlcRouteId} Hourly Flow: {routeFlowRecord?.total || '0'}
                      </span>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        connectorSigner (Beneficiary)
                      </label>
                      <select
                        value={connectorAccount}
                        onChange={(e) => setConnectorAccount(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {substrateAccounts.map((acc) => (
                          <option key={acc.ss58} value={acc.ss58}>
                            {acc.label} ({shortSs58(acc.ss58)})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      claimIdHex ([u8; 32])
                    </label>
                    <input
                      type="text"
                      value={htlcClaimId}
                      onChange={(e) => setHtlcClaimId(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Zone Hop Preimage (32-byte hex)
                      </label>
                      <button
                        type="button"
                        onClick={() => setHtlcPreimage(randomBytes32Hex())}
                        className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Randomize Preimage
                      </button>
                    </div>
                    <input
                      type="text"
                      value={htlcPreimage}
                      onChange={(e) => setHtlcPreimage(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <div className="font-mono text-[11px] text-slate-500 break-all">
                      executionCondition: {htlcCondition}
                    </div>
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Dispatch &amp; Settle On-Chain
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleSendStandalone} className="p-6 space-y-5">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Prepare &amp; Fulfill ILP Packet (Express Backend)
                    </h3>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      Verifies SHA-256 preimage fulfillment, deducts {ilpState.spreadBps} bps connector spread, updates bilateral peerBalances, and credits Substrate UserBalances or Zone Vouchers.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Incoming Peer
                      </label>
                      <select
                        value={peerId}
                        onChange={(e) => setPeerId(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {Object.keys(ilpState.peerBalances).map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Target Settlement Layer
                      </label>
                      <select
                        value={targetLayer}
                        onChange={(e) => setTargetLayer(e.target.value as 'parachain' | 'zone')}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="parachain">parachain (g.alpha.parachain.agw)</option>
                        <option value="zone">zone (g.alpha.zoneA.voucher)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Asset Symbol
                      </label>
                      <select
                        value={assetSymbol}
                        onChange={(e) => setAssetSymbol(e.target.value as 'BTC' | 'ETH' | 'AGW')}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        <option value="AGW">AGW</option>
                        <option value="BTC">BTC</option>
                        <option value="ETH">ETH</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Recipient Account
                      </label>
                      <select
                        value={recipientAccount}
                        onChange={(e) => setRecipientAccount(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      >
                        {substrateAccounts.map((acc) => (
                          <option key={acc.ss58} value={acc.ss58}>
                            {acc.label} ({shortSs58(acc.ss58)})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                        Packet TTL (seconds)
                      </label>
                      <input
                        type="number"
                        value={ttlSeconds}
                        onChange={(e) => setTtlSeconds(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Packet Amount (atomic uint string)
                      </label>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setAmountAtomic('1000000000000000000')}
                          className="text-sky-700 hover:underline dark:text-sky-400"
                        >
                          1e18
                        </button>
                        <button
                          type="button"
                          onClick={() => setAmountAtomic('10')}
                          className="text-sky-700 hover:underline dark:text-sky-400"
                        >
                          10 atomic
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={amountAtomic}
                      onChange={(e) => setAmountAtomic(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    {spreadCalc && (
                      <div className="mt-2 grid grid-cols-2 gap-3 rounded bg-slate-50 p-2.5 text-xs dark:bg-slate-950">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Settled After Spread:</span>
                          <div className="font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                            {spreadCalc.fwd.toString()}
                          </div>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400">Connector Spread Kept:</span>
                          <div className="font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                            {spreadCalc.fee.toString()}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Fulfillment Preimage (32-byte hex)
                      </label>
                      <button
                        type="button"
                        onClick={() => setPreimageHex(generateRandomPreimageHex())}
                        className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Generate New Preimage
                      </button>
                    </div>
                    <input
                      type="text"
                      value={preimageHex}
                      onChange={(e) => setPreimageHex(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <div className="font-mono text-[11px] text-slate-500 break-all">
                      executionCondition: {executionCondition}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    {lastLog && lastLog.outcome === 'Fulfill' ? (
                      <button
                        type="button"
                        onClick={handleReplayLast}
                        className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 whitespace-nowrap shrink-0"
                      >
                        Replay Last Packet
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="submit"
                      className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Call handlePrepare()
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Right: Packet Response & Zone Vouchers */}
            <div className="lg:col-span-5 space-y-6">
              <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Latest ILP Response
                  </h3>
                  {lastLog && (
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                        lastLog.outcome === 'Fulfill'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {lastLog.outcome === 'Fulfill' ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      {lastLog.outcome === 'Fulfill'
                        ? 'IlpFulfillPacket'
                        : `IlpRejectPacket (${lastLog.rejectCode})`}
                    </span>
                  )}
                </div>

                {lastLog ? (
                  <div className="mt-4 space-y-3 text-xs">
                    {lastLog.replayWarning && (
                      <div className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Replay Duplicate Detected
                        </div>
                      </div>
                    )}

                    {lastLog.outcome === 'Reject' ? (
                      <div className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300 font-mono">
                        {lastLog.rejectCode}: {lastLog.rejectMessage}
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                          <span className="text-slate-500 dark:text-slate-400">txRef</span>
                          <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                            {lastLog.txRef}
                          </span>
                        </div>
                        <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                          <span className="text-slate-500 dark:text-slate-400">Settled Amount</span>
                          <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                            {lastLog.settledAmount}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500 dark:text-slate-400">Destination</span>
                          <span className="font-mono text-slate-700 dark:text-slate-300">
                            {lastLog.packet.destination}
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                    Dispatch an ILP packet to test SHA-256 preimage settlement, safety buffers, and throughput tracking.
                  </p>
                )}
              </div>

              {/* Zone Vouchers Issued */}
              <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Zone Layer Vouchers Issued ({ilpState.zoneVouchers.length})
                </h3>
                {ilpState.zoneVouchers.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Use Express Clearing Router with targetLayer = &quot;zone&quot; to mint zone vouchers, or Parachain HTLC mode to settle Substrate UserClaims.
                  </p>
                ) : (
                  <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
                    {ilpState.zoneVouchers.slice(0, 5).map((v) => (
                      <div key={v.txRef} className="py-2.5 text-xs space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {v.txRef}
                          </span>
                          <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                            {v.amount} ({v.assetIdOrDenom})
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          To: {shortSs58(v.recipientAccount)} · {v.timestamp}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* D3 Peer & Route Network Graph */}
          <IlpRouteNetworkGraph
            ilpState={ilpState}
            subState={subState}
            activePeerId={peerId}
            activeRouteId={htlcRouteId}
            onSelectPeer={(selectedPeer) => {
              setPeerId(selectedPeer);
            }}
            onSelectRoute={(selectedRoute) => {
              setHtlcRouteId(selectedRoute);
              setRouterMode('parachain-htlc');
            }}
            onSelectTargetLayer={(layer) => {
              setTargetLayer(layer);
              setRouterMode('standalone');
            }}
          />

          {/* Throughput Trend Chart (Last 10 ILP Transactions) */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800">
              <div>
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-sky-700 dark:text-sky-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Settled Amount Throughput (Last 10 ILP Transactions)
                  </h3>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Chronological settled volume across recent handlePrepare() calls · Window Total:{' '}
                  <span className="font-mono font-medium text-slate-800 dark:text-slate-200 tabular-nums">
                    {chartUnit === 'agw'
                      ? `${formatUnits(totalSettledWindow.toString(), 18, 6)} AGW-eq`
                      : `${totalSettledWindow.toString()} atomic`}
                  </span>
                </p>
              </div>

              <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => setChartUnit('agw')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    chartUnit === 'agw'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  AGW-eq (10¹⁸)
                </button>
                <button
                  type="button"
                  onClick={() => setChartUnit('atomic')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    chartUnit === 'atomic'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400'
                  }`}
                >
                  Atomic Units
                </button>
              </div>
            </div>

            {throughputSeries.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  No ILP transactions recorded yet
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Submit a packet above to plot settled throughput trends.
                </p>
              </div>
            ) : (
              <div className="mt-4 h-64 w-full min-w-0">
                <ResponsiveContainer width="100%" height={256} debounce={50}>
                  <LineChart
                    data={throughputSeries}
                    margin={{ top: 10, right: 16, left: 8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={{ stroke: '#cbd5e1' }}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      width={72}
                      tickFormatter={(val: number) =>
                        chartUnit === 'agw'
                          ? val.toLocaleString('en-US', { maximumFractionDigits: 4 })
                          : val >= 1e12
                            ? val.toExponential(1)
                            : val.toLocaleString('en-US')
                      }
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const row = payload[0].payload as (typeof throughputSeries)[number];
                        return (
                          <div className="rounded-md border border-slate-200 bg-white p-3 text-xs shadow-sm dark:border-slate-700 dark:bg-slate-900">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              Tx #{row.index} · {row.timestamp}
                            </div>
                            <div className="mt-1 font-mono text-slate-600 dark:text-slate-400">
                              {row.peerId} → {row.destination}
                            </div>
                            <div className="mt-1.5 font-mono font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
                              {row.outcome === 'Fulfill'
                                ? `Settled: ${row.settledRaw} atomic (${row.settledAgw.toFixed(6)} AGW-eq)`
                                : `Rejected (${row.rejectCode}): 0 settled`}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey={chartUnit === 'agw' ? 'settledAgw' : 'settledAtomic'}
                      name="Settled Amount"
                      stroke="#0369a1"
                      strokeWidth={2}
                      dot={{ r: 3.5, fill: '#0369a1', strokeWidth: 0 }}
                      activeDot={{ r: 5, fill: '#0284c7' }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* ILP Packet History */}
          {ilpState.packetLog.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
              <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  ILP Router Packet Log ({ilpState.packetLog.length})
                </h3>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {ilpState.packetLog.slice(0, 10).map((item) => (
                  <div key={item.id} className="px-6 py-3.5 text-xs flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-semibold ${
                          item.outcome === 'Fulfill'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {item.outcome === 'Fulfill' ? 'Fulfill' : `Reject (${item.rejectCode})`}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-900 dark:text-slate-100">
                        {item.peerId} → {item.packet.destination}
                      </span>
                    </div>
                    <div className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {item.outcome === 'Fulfill'
                        ? `Settled: ${item.settledAmount} · ${item.txRef}`
                        : item.rejectMessage}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {subTab === 'audit' && (
        <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {ILP_AUDIT_FINDINGS.map((f) => (
            <div key={f.id} className="p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        f.severity === 'High'
                          ? 'text-red-700 dark:text-red-400'
                          : f.severity === 'Medium'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-sky-700 dark:text-sky-400'
                      }`}
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {f.severity}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono text-slate-500">{f.id}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-mono text-slate-500">{f.lines}</span>
                  </div>
                  <h3 className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {f.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onRunAuditScenario(f.scenarioKey);
                    setSubTab('router');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 whitespace-nowrap shrink-0"
                >
                  <Play className="h-3.5 w-3.5" />
                  {f.scenarioLabel}
                </button>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs leading-relaxed">
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">Mechanism</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400">{f.summary}</p>
                </div>
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">Impact</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400">{f.impact}</p>
                </div>
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">Mitigation</div>
                  <p className="mt-1 text-slate-600 dark:text-slate-400">{f.recommendation}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {(subTab === 'parachain_src' || subTab === 'source' || subTab === 'hardened') && (
        <div className="rounded-lg border border-slate-200 bg-slate-950 text-slate-100 overflow-hidden dark:border-slate-800">
          <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3 text-xs text-slate-400">
            <span className="font-mono">
              {subTab === 'parachain_src'
                ? 'ilp/alphaGenesisParachainIlpRouter.ts · @polkadot/api HTLC Settlement'
                : subTab === 'hardened'
                  ? 'Hardening Guidelines'
                  : 'ilp/alphaGenesisIlpRouter.ts · Standalone Clearing'}
            </span>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(activeSourceText);
                setCopiedSource(true);
                setTimeout(() => setCopiedSource(false), 1800);
              }}
              className="inline-flex items-center gap-1.5 rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              {copiedSource ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedSource ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="overflow-x-auto py-3 font-mono text-xs leading-6">
            {activeSourceText.split('\n').map((line, i) => (
              <div key={i} className="flex px-5 hover:bg-slate-900/80">
                <span className="w-10 shrink-0 select-none text-right pr-4 text-slate-500 tabular-nums">
                  {i + 1}
                </span>
                <pre className="whitespace-pre">{line || ' '}</pre>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
