import React, { useState } from 'react';
import { Lock, Plus, ShieldCheck, ShieldOff } from 'lucide-react';
import { AssetMeta, EvmState, NATIVE_COIN, shortAddr } from '../engine/evmSimulator';
import { InteractiveBrokersOwnerCard } from './InteractiveBrokersOwnerCard';
import type { User as TravisBartlettUser } from 'travisbartlett/auth';

interface OwnerAdminProps {
  state: EvmState;
  travishandsome58@outlook.comUser?: travishandsome58@outlook.com | null;
  onSetSupportedAsset: (assetAddress: string, supported: boolean) => void;
  onAddCustomAsset: (asset: AssetMeta) => void;
  onTransferOwnership: (newOwner: string) => void;
  onSwitchCaller: (addr: string) => void;
}

export const OwnerAdmin: React.FC<OwnerAdminProps> = ({
  state,
  travishandsome58@outlook.comUser,
  onSetSupportedAsset,
  onAddCustomAsset,
  onTransferOwnership,
  onSwitchCaller,
}) => {
  const [customAddr, setCustomAddr] = useState('');
  const [customSymbol, setCustomSymbol] = useState('');
  const [customName, setCustomName] = useState('');
  const [customDecimals, setCustomDecimals] = useState('18');
  const [customError, setCustomError] = useState<string | null>(null);
  const [nextOwner, setNextOwner] = useState(state.accounts[1]?.address || '');

  const isCallerOwner = state.activeCaller.toLowerCase() === state.owner.toLowerCase();
  const ownerAccount = state.accounts.find((a) => a.address.toLowerCase() === state.owner.toLowerCase());
  const callerAccount = state.accounts.find((a) => a.address === state.activeCaller);

  const handleRegisterAsset = (e: React.FormEvent) => {
    e.preventDefault();
    setCustomError(null);
    const trimmed = customAddr.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
      setCustomError('Enter a valid 20-byte EVM hex address (0x...)');
      return;
    }
    const dec = Number(customDecimals);
    if (!Number.isInteger(dec) || dec < 0 || dec > 18) {
      setCustomError('Decimals must be an integer between 0 and 18');
      return;
    }
    if (!customSymbol.trim()) {
      setCustomError('Token symbol is required');
      return;
    }
    onAddCustomAsset({
      address: trimmed,
      symbol: customSymbol.trim().toUpperCase(),
      name: customName.trim() || customSymbol.trim().toUpperCase(),
      decimals: dec,
      isNative: false,
    });
    setCustomAddr('');
    setCustomSymbol('');
    setCustomName('');
    setCustomDecimals('18');
  };

  return (
    <div className="space-y-6">
      {/* Access Control Banner */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ownable Governance &amp; Asset Whitelist
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Current <span className="font-mono">owner()</span>:{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {ownerAccount?.label || shortAddr(state.owner)}
              </span>{' '}
              ({shortAddr(state.owner)}) · Active Signer:{' '}
              <span
                className={`font-semibold ${
                  isCallerOwner
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {callerAccount?.label || shortAddr(state.activeCaller)}{' '}
                {isCallerOwner ? '(Authorized)' : '(Non-Owner — calls will revert)'}
              </span>
            </p>
          </div>

          {!isCallerOwner && (
            <button
              type="button"
              onClick={() => onSwitchCaller(state.owner)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              Switch Signer to Owner
            </button>
          )}
        </div>
      </div>

      {/* Supported Assets Toggle Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            setSupportedAsset(address asset, bool supported)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Controls which assets are accepted by wrapNative() and wrapERC20(). Note that disabling an asset does not block unwrap() for existing claims.
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {state.assets.map((asset) => {
            const supported = Boolean(state.supportedAssets[asset.address]);
            return (
              <div
                key={asset.address}
                className="flex flex-wrap items-center justify-between gap-4 px-6 py-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {asset.symbol}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      · {asset.name} · {asset.decimals} decimals
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                    {asset.address === NATIVE_COIN ? 'address(0) (NATIVE_COIN)' : asset.address}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                      supported
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {supported ? (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Enabled
                      </>
                    ) : (
                      <>
                        <ShieldOff className="h-3.5 w-3.5" />
                        Disabled
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSetSupportedAsset(asset.address, !supported)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      supported
                        ? 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                        : 'bg-sky-700 text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500'
                    }`}
                  >
                    {supported ? 'Disable Asset' : 'Enable Asset'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom 2-Column: Register Custom ERC-20 & Transfer Ownership */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleRegisterAsset}
          className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Register Custom ERC-20 Token in Sandbox
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Add any ERC-20 address and decimal precision to test wrapping behavior.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Token Contract Address
              </label>
              <input
                type="text"
                value={customAddr}
                onChange={(e) => setCustomAddr(e.target.value)}
                placeholder="0x6B175474E89094C44Da98b954EedeAC495271d0F"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Symbol
                </label>
                <input
                  type="text"
                  value={customSymbol}
                  onChange={(e) => setCustomSymbol(e.target.value)}
                  placeholder="DAI"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Name
                </label>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Dai Stablecoin"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Decimals
                </label>
                <input
                  type="number"
                  min={0}
                  max={18}
                  value={customDecimals}
                  onChange={(e) => setCustomDecimals(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          {customError && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400">{customError}</p>
          )}

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Token to Sandbox
          </button>
        </form>

        <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Ownable.transferOwnership(address newOwner)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Transfer contract ownership to another account. Attempting this as a non-owner reverts with OwnableUnauthorizedAccount.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Select New Owner
            </label>
            <select
              value={nextOwner}
              onChange={(e) => setNextOwner(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-sky-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {state.accounts.map((acc) => (
                <option key={acc.address} value={acc.address}>
                  {acc.label} ({shortAddr(acc.address)})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => onTransferOwnership(nextOwner)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Lock className="h-3.5 w-3.5" />
            Execute transferOwnership()
          </button>
        </div>
      </div>

      <InteractiveBrokersOwnerCard travishandsome58@outlook.com={firebaseUser} />
    </div>
  );
};
