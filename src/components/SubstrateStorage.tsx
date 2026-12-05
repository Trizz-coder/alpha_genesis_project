import React from 'react';
import { CheckCircle2, Lock } from 'lucide-react';
import {
  DOMAIN_LABELS,
  DomainId,
  SubstrateState,
  formatAssetAmount,
  shortSs58,
} from '../engine/substrateSimulator';

interface SubstrateStorageProps {
  state: SubstrateState;
}

export const SubstrateStorage: React.FC<SubstrateStorageProps> = ({ state }) => {
  const registeredAssets = Object.entries(state.assets);
  const claimsList = Object.values(state.userClaims);
  const routesList = Object.values(state.routes);
  const packetsList = Object.keys(state.processedPackets);

  return (
    <div className="space-y-6">
      {/* Role StorageValues */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">RootOwner</span>
          <div className="mt-1.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            {shortSs58(state.rootOwner)}
          </div>
          <span className="mt-0.5 text-[11px] text-slate-500">
            Pending: {shortSs58(state.pendingOwner)}
          </span>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">RouteOperator</span>
          <div className="mt-1.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            {shortSs58(state.routeOperator)}
          </div>
          <span className="mt-0.5 text-[11px] text-slate-500">Configures ILP routes</span>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">EmergencyGuardian</span>
          <div className="mt-1.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            {shortSs58(state.emergencyGuardian)}
          </div>
          <span className="mt-0.5 text-[11px] text-slate-500">
            GlobalPaused: {String(state.globalPaused)}
          </span>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">ProcessedPackets</span>
          <div className="mt-1.5 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {packetsList.length} nonces
          </div>
          <span className="mt-0.5 text-[11px] text-slate-500">Replay protection DoubleMap</span>
        </div>
      </div>

      {/* Proof-of-Reserve & Asset Accounting */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Assets, VerifiedLockedReserves &amp; TotalWrappedMinted
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Invariant: TotalWrappedMinted[AssetId] &lt;= VerifiedLockedReserves[AssetId] and &lt;= max_supply_cap
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-6 py-3 font-medium">AssetId</th>
                <th className="px-4 py-3 font-medium text-right">Verified Reserves</th>
                <th className="px-4 py-3 font-medium text-right">Total Minted</th>
                <th className="px-4 py-3 font-medium text-right">Epoch Minted / Limit</th>
                <th className="px-4 py-3 font-medium text-right">Max Supply Cap</th>
                <th className="px-6 py-3 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {registeredAssets.map(([idStr, cfg]) => {
                const assetId = Number(idStr);
                const meta = state.knownAssets.find((a) => a.assetId === assetId);
                const dec = meta?.decimals ?? 8;
                const sym = meta?.symbol ?? `Asset#${assetId}`;
                const reserves = BigInt(state.verifiedLockedReserves[assetId] || '0');
                const minted = BigInt(state.totalWrappedMinted[assetId] || '0');
                const backed = minted <= reserves;
                return (
                  <tr key={assetId} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td className="px-6 py-3 font-medium text-slate-900 dark:text-slate-100">
                      #{assetId} {sym}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatAssetAmount(reserves, dec, 6)} {sym}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatAssetAmount(minted, dec, 6)} {sym}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatAssetAmount(cfg.mintedThisEpoch, dec, 4)} /{' '}
                      {formatAssetAmount(cfg.epochMintLimit, dec, 2)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatAssetAmount(cfg.maxSupplyCap, dec, 0)}
                    </td>
                    <td className="px-6 py-3 text-right font-medium">
                      {cfg.paused ? (
                        <span className="text-red-600 dark:text-red-400">Paused</span>
                      ) : backed ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          PoR Valid
                        </span>
                      ) : (
                        <span className="text-red-600">Undercollateralized</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Routes & ProcessedPackets */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              StorageMap: Routes ({routesList.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Route</th>
                  <th className="px-4 py-2.5 font-medium">Domain</th>
                  <th className="px-4 py-2.5 font-medium text-right">Fee</th>
                  <th className="px-4 py-2.5 font-medium text-right">Window Flow / Max</th>
                  <th className="px-5 py-2.5 font-medium text-right">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {routesList.map((r) => (
                  <tr key={r.routeId}>
                    <td className="px-5 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                      #{r.routeId}
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                      {r.destinationDomain} · {DOMAIN_LABELS[r.destinationDomain]}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {r.feeBps} bps
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.currentWindowFlow} / {r.maxFlowPerWindow}
                    </td>
                    <td className="px-5 py-3 text-right font-medium">
                      <span
                        className={
                          r.active
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {r.active ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              ProcessedPackets DoubleMap
            </h3>
          </div>
          <div className="p-5 divide-y divide-slate-100 dark:divide-slate-800">
            {packetsList.map((key) => {
              const [dStr, nStr] = key.split(':');
              const dom = Number(dStr) as DomainId;
              return (
                <div key={key} className="flex items-center justify-between py-2 text-xs">
                  <span className="text-slate-700 dark:text-slate-300">
                    Domain {dom} ({DOMAIN_LABELS[dom] || 'Unknown'}) · Nonce #{nStr}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-emerald-700 dark:text-emerald-400">
                    <Lock className="h-3 w-3" />
                    Consumed
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* HTLC UserClaims Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            StorageMap: UserClaims (HTLC Escrows · {claimsList.length})
          </h3>
        </div>
        {claimsList.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No HTLC claims currently stored in UserClaims&lt;T&gt;.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                <tr>
                  <th className="px-6 py-3 font-medium">ClaimId</th>
                  <th className="px-4 py-3 font-medium">Owner</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                  <th className="px-4 py-3 font-medium">Hashlock</th>
                  <th className="px-4 py-3 font-medium text-right">ExpiresAt</th>
                  <th className="px-6 py-3 font-medium text-right">Settled</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {claimsList.map((c) => {
                  const meta = state.knownAssets.find((a) => a.assetId === c.assetId);
                  return (
                    <tr key={c.claimId}>
                      <td className="px-6 py-3 font-mono text-slate-900 dark:text-slate-100">
                        {c.claimId.slice(0, 14)}...
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                        {shortSs58(c.owner)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatAssetAmount(c.amount, meta?.decimals ?? 8, 6)} {meta?.symbol || `#${c.assetId}`}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-500">
                        {c.hashlock.slice(0, 14)}...
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        #{c.expiresAt}
                      </td>
                      <td className="px-6 py-3 text-right font-medium">
                        {c.settled ? (
                          <span className="text-emerald-700 dark:text-emerald-400">Settled</span>
                        ) : state.blockNumber > c.expiresAt ? (
                          <span className="text-amber-700 dark:text-amber-400">Expired</span>
                        ) : (
                          <span className="text-sky-700 dark:text-sky-400">Escrowed</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
