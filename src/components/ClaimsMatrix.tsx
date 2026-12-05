import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { EvmState, NATIVE_COIN, formatUnits, shortAddr } from '../engine/evmSimulator';

interface ClaimsMatrixProps {
  state: EvmState;
}

export const ClaimsMatrix: React.FC<ClaimsMatrixProps> = ({ state }) => {
  const sumLocked = state.assets.reduce(
    (acc, a) => acc + BigInt(state.lockedBalances[a.address] || '0'),
    0n
  );
  const totalSupply = BigInt(state.agwTotalSupply || '0');
  const supplyMatchesLocked = sumLocked === totalSupply;

  const contractEth = BigInt(state.contractNativeBalance || '0');
  const trackedEth = BigInt(state.lockedBalances[NATIVE_COIN] || '0');
  const ethSynced = contractEth === trackedEth;

  return (
    <div className="space-y-6">
      {/* Solvency & Accounting Invariants */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              AGW Supply vs Sum(lockedBalances)
            </span>
            {supplyMatchesLocked ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Matched
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                Mismatch
              </span>
            )}
          </div>
          <div className="mt-2 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {totalSupply.toString()} wei
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Sum of locked raw units: <span className="font-mono tabular-nums">{sumLocked.toString()}</span>
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Native ETH Balance vs lockedBalances[0]
            </span>
            {ethSynced ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Synced
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                Untracked ETH
              </span>
            )}
          </div>
          <div className="mt-2 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatUnits(contractEth, 18, 6)} ETH
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Tracked: <span className="font-mono tabular-nums">{formatUnits(trackedEth, 18, 6)} ETH</span>
            {!ethSynced && ' (Untracked ETH arrived via silent receive())'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Active Claim Reconciliation
          </span>
          <div className="mt-2 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
            {state.assets.filter((a) => BigInt(state.lockedBalances[a.address] || '0') > 0n).length} /{' '}
            {state.assets.length} Vaults Funded
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            1:1 per-user, per-asset claim tracking via userAssetClaims
          </p>
        </div>
      </div>

      {/* Vault Locked Balances Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Contract Asset Reserves (lockedBalances &amp; supportedAssets)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Verifies that lockedBalances[asset] equals the sum of all userAssetClaims[*][asset]
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-6 py-3 font-medium">Asset</th>
                <th className="px-4 py-3 font-medium">Address</th>
                <th className="px-4 py-3 font-medium text-right">Decimals</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">lockedBalances (Human)</th>
                <th className="px-4 py-3 font-medium text-right">Raw uint256</th>
                <th className="px-6 py-3 font-medium text-right">Sum(User Claims)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {state.assets.map((asset) => {
                const locked = BigInt(state.lockedBalances[asset.address] || '0');
                const claimsSum = state.accounts.reduce(
                  (acc, accItem) =>
                    acc + BigInt(state.userAssetClaims[accItem.address]?.[asset.address] || '0'),
                  0n
                );
                const supported = Boolean(state.supportedAssets[asset.address]);
                return (
                  <tr
                    key={asset.address}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-6 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {asset.symbol}{' '}
                      <span className="font-normal text-slate-500 dark:text-slate-400">· {asset.name}</span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400">
                      {shortAddr(asset.address)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {asset.decimals}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`font-medium ${
                          supported
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {supported ? 'Supported' : 'Disabled'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatUnits(locked, asset.decimals, 6)} {asset.symbol}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                      {locked.toString()}
                    </td>
                    <td className="px-6 py-3 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatUnits(claimsSum, asset.decimals, 6)} {asset.symbol}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Per-Account AGW Balance vs userAssetClaims Matrix */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Account AGW Balances vs userAssetClaims[user][asset]
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Detects stranded AGW when balanceOf(user) exceeds sum(userAssetClaims[user]) after an ERC-20 transfer
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-6 py-3 font-medium">Account</th>
                <th className="px-4 py-3 font-medium text-right">AGW balanceOf (18 dec)</th>
                {state.assets.map((asset) => (
                  <th key={asset.address} className="px-4 py-3 font-medium text-right">
                    {asset.symbol} Claim
                  </th>
                ))}
                <th className="px-6 py-3 font-medium text-right">Redemption State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {state.accounts.map((acc) => {
                const agwBal = BigInt(state.agwBalances[acc.address] || '0');
                const totalClaimsRaw = state.assets.reduce(
                  (accSum, a) => accSum + BigInt(state.userAssetClaims[acc.address]?.[a.address] || '0'),
                  0n
                );
                const stranded = agwBal > totalClaimsRaw;
                const surplusClaim = totalClaimsRaw > agwBal;

                return (
                  <tr
                    key={acc.address}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-6 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{acc.label}</div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {shortAddr(acc.address)}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatUnits(agwBal, 18, 6)} AGW
                    </td>
                    {state.assets.map((asset) => {
                      const claim = BigInt(state.userAssetClaims[acc.address]?.[asset.address] || '0');
                      return (
                        <td
                          key={asset.address}
                          className="px-4 py-3 text-right font-mono text-slate-700 dark:text-slate-300 tabular-nums"
                        >
                          {formatUnits(claim, asset.decimals, 6)}
                        </td>
                      );
                    })}
                    <td className="px-6 py-3 text-right font-medium">
                      {stranded ? (
                        <span className="text-red-600 dark:text-red-400">
                          Stranded AGW (Missing Claim)
                        </span>
                      ) : surplusClaim ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          Claim Exceeds AGW Balance
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          1:1 Redeemable
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
