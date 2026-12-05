import React, { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ArrowRight,
  CheckCircle2,
  Coins,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  CONTRACT_ADDRESS,
  EvmState,
  NATIVE_COIN,
  TxRecord,
  estimateEvmAction,
  formatUnits,
  parseUnits,
  shortAddr,
} from '../engine/evmSimulator';
import { EvmTransactionHistory } from './EvmTransactionHistory';

type VaultActionTab = 'wrapNative' | 'wrapERC20' | 'unwrap' | 'transfer' | 'receive';

interface VaultWorkspaceProps {
  state: EvmState;
  lastTx: TxRecord | null;
  onWrapNative: (amountWei: bigint) => void;
  onReceiveNative: (amountWei: bigint) => void;
  onApproveERC20: (token: string, amountRaw: bigint) => void;
  onWrapERC20: (token: string, amountRaw: bigint) => void;
  onUnwrap: (asset: string, amountRaw: bigint) => void;
  onTransferAGW: (to: string, amountWei: bigint) => void;
  onFaucet: (account: string, asset: string, amountRaw: bigint) => void;
  onSwitchCaller: (addr: string) => void;
}

export const VaultWorkspace: React.FC<VaultWorkspaceProps> = ({
  state,
  lastTx,
  onWrapNative,
  onReceiveNative,
  onApproveERC20,
  onWrapERC20,
  onUnwrap,
  onTransferAGW,
  onFaucet,
  onSwitchCaller,
}) => {
  const [tab, setTab] = useState<VaultActionTab>('wrapNative');
  const [amountInput, setAmountInput] = useState<string>('1.5');
  const [selectedErc20, setSelectedErc20] = useState<string>(state.assets[1]?.address || '');
  const [unwrapAsset, setUnwrapAsset] = useState<string>(NATIVE_COIN);
  const [transferTo, setTransferTo] = useState<string>(state.accounts[2]?.address || '');
  const [gasPriceGwei, setGasPriceGwei] = useState<10 | 15 | 28>(15);
  const [inputError, setInputError] = useState<string | null>(null);

  const caller = state.activeCaller;
  const callerAccount = state.accounts.find((a) => a.address === caller);
  const erc20Assets = useMemo(() => state.assets.filter((a) => !a.isNative), [state.assets]);

  const activeAssetMeta = useMemo(() => {
    if (tab === 'wrapNative' || tab === 'receive') {
      return state.assets.find((a) => a.isNative)!;
    }
    if (tab === 'wrapERC20') {
      return state.assets.find((a) => a.address === selectedErc20) || erc20Assets[0];
    }
    if (tab === 'unwrap') {
      return state.assets.find((a) => a.address === unwrapAsset) || state.assets[0];
    }
    return {
      address: CONTRACT_ADDRESS,
      symbol: 'AGW',
      name: 'Alpha Genesis Wrapped',
      decimals: 18,
      isNative: false,
    };
  }, [tab, state.assets, selectedErc20, unwrapAsset, erc20Assets]);

  const parsedRawAmount = useMemo(() => {
    try {
      if (!amountInput.trim()) return null;
      return parseUnits(amountInput, activeAssetMeta.decimals);
    } catch {
      return null;
    }
  }, [amountInput, activeAssetMeta.decimals]);

  const callerAgwBalance = BigInt(state.agwBalances[caller] || '0');
  const callerNativeBalance = BigInt(state.externalBalances[caller]?.[NATIVE_COIN] || '0');
  const callerSelectedAssetBal = BigInt(
    state.externalBalances[caller]?.[activeAssetMeta.address] || '0'
  );
  const callerSelectedAllowance = BigInt(
    state.externalAllowances[caller]?.[activeAssetMeta.address] || '0'
  );
  const callerSelectedClaim = BigInt(
    state.userAssetClaims[caller]?.[activeAssetMeta.address] || '0'
  );

  const handleExecute = (e: React.FormEvent) => {
    e.preventDefault();
    setInputError(null);
    let raw: bigint;
    try {
      raw = parseUnits(amountInput, activeAssetMeta.decimals);
    } catch (err) {
      setInputError(err instanceof Error ? err.message : 'Invalid amount');
      return;
    }

    if (tab === 'wrapNative') {
      onWrapNative(raw);
    } else if (tab === 'receive') {
      onReceiveNative(raw);
    } else if (tab === 'wrapERC20') {
      onWrapERC20(activeAssetMeta.address, raw);
    } else if (tab === 'unwrap') {
      onUnwrap(activeAssetMeta.address, raw);
    } else if (tab === 'transfer') {
      onTransferAGW(transferTo, raw);
    }
  };

  const handleApproveNeeded = () => {
    setInputError(null);
    try {
      const raw = parseUnits(amountInput || '0', activeAssetMeta.decimals);
      onApproveERC20(activeAssetMeta.address, raw > 0n ? raw : 10n * 10n ** BigInt(activeAssetMeta.decimals));
    } catch (err) {
      setInputError(err instanceof Error ? err.message : 'Invalid approval amount');
    }
  };

  const handleApproveMax = () => {
    setInputError(null);
    const maxUint = (1n << 96n) - 1n;
    onApproveERC20(activeAssetMeta.address, maxUint);
  };

  const tabItems: { id: VaultActionTab; label: string }[] = [
    { id: 'wrapNative', label: 'Wrap Native' },
    { id: 'wrapERC20', label: 'Wrap ERC-20' },
    { id: 'unwrap', label: 'Unwrap AGW' },
    { id: 'transfer', label: 'Transfer AGW' },
    { id: 'receive', label: 'Send via receive()' },
  ];

  const needsApproval =
    tab === 'wrapERC20' &&
    parsedRawAmount !== null &&
    parsedRawAmount > 0n &&
    callerSelectedAllowance < parsedRawAmount;

  const approveEstimate = useMemo(
    () =>
      estimateEvmAction(
        state,
        {
          type: 'approve',
          tokenAddress: activeAssetMeta.address,
          amountRaw: parsedRawAmount ?? 10n * 10n ** BigInt(activeAssetMeta.decimals),
        },
        gasPriceGwei
      ),
    [state, activeAssetMeta.address, activeAssetMeta.decimals, parsedRawAmount, gasPriceGwei]
  );

  const gasEstimate = useMemo(() => {
    if (parsedRawAmount === null) {
      return {
        estimatedGas: 0,
        intrinsicGas: 0,
        executionGas: 0,
        calldataBytes: 0,
        recommendedGasLimit: 0,
        blockGasPct: 0,
        gasPriceGwei,
        estimatedFeeEth: '0.000000',
        approveGas: tab === 'wrapERC20' ? approveEstimate.estimatedGas : undefined,
        willRevert: false,
        revertReason: undefined,
        note: undefined,
        isNominal: true,
      };
    }

    const est =
      tab === 'wrapNative'
        ? estimateEvmAction(state, { type: 'wrapNative', amountWei: parsedRawAmount }, gasPriceGwei)
        : tab === 'receive'
          ? estimateEvmAction(state, { type: 'receive', amountWei: parsedRawAmount }, gasPriceGwei)
          : tab === 'wrapERC20'
            ? estimateEvmAction(
                state,
                {
                  type: 'wrapERC20',
                  tokenAddress: activeAssetMeta.address,
                  amountRaw: parsedRawAmount,
                },
                gasPriceGwei
              )
            : tab === 'unwrap'
              ? estimateEvmAction(
                  state,
                  {
                    type: 'unwrap',
                    assetAddress: activeAssetMeta.address,
                    amountRaw: parsedRawAmount,
                  },
                  gasPriceGwei
                )
              : estimateEvmAction(
                  state,
                  {
                    type: 'transfer',
                    toAddress: transferTo,
                    amountWei: parsedRawAmount,
                  },
                  gasPriceGwei
                );

    return { ...est, isNominal: false };
  }, [
    state,
    tab,
    parsedRawAmount,
    activeAssetMeta.address,
    transferTo,
    gasPriceGwei,
    approveEstimate.estimatedGas,
  ]);

  return (
    <div className="space-y-6">
      {/* Caller Selector & Key Contract Metrics Strip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Active Transaction Signer
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Switch msg.sender to test deposits, transfers, and access control
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Block #{state.blockNumber.toLocaleString('en-US')}
            </span>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {state.accounts.map((acc) => {
              const active = acc.address === caller;
              const isOwner = acc.address.toLowerCase() === state.owner.toLowerCase();
              return (
                <button
                  key={acc.address}
                  type="button"
                  onClick={() => onSwitchCaller(acc.address)}
                  className={`flex flex-col items-start rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-sky-600 ${
                    active
                      ? 'border-sky-600 bg-sky-50/70 text-slate-900 dark:border-sky-500 dark:bg-sky-950/40 dark:text-slate-100'
                      : 'border-slate-200 bg-slate-50/50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span className="text-xs font-semibold whitespace-nowrap truncate max-w-full">
                    {acc.label.split(' ')[0]}
                  </span>
                  <span className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {shortAddr(acc.address)}
                  </span>
                  <span className="mt-1 text-[11px] font-medium text-sky-700 dark:text-sky-400">
                    {isOwner ? 'Contract Owner' : acc.role}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 rounded-lg border border-slate-200 bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:border-slate-800 dark:bg-slate-900 dark:divide-slate-800">
          <div className="p-5 flex flex-col justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Caller AGW Balance
            </span>
            <div className="mt-2">
              <div className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatUnits(callerAgwBalance, 18, 4)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">AGW (18 dec)</div>
            </div>
          </div>
          <div className="p-5 flex flex-col justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Caller ETH Wallet
            </span>
            <div className="mt-2">
              <div className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatUnits(callerNativeBalance, 18, 4)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Native ETH</div>
            </div>
          </div>
          <div className="p-5 flex flex-col justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              AGW Total Supply
            </span>
            <div className="mt-2">
              <div className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatUnits(state.agwTotalSupply, 18, 4)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Minted Vault Supply</div>
            </div>
          </div>
          <div className="p-5 flex flex-col justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Vault ETH Held
            </span>
            <div className="mt-2">
              <div className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {formatUnits(state.contractNativeBalance, 18, 4)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Tracked: {formatUnits(state.lockedBalances[NATIVE_COIN] || '0', 18, 4)} ETH
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Execution Workbench */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* Left: Contract Execution Form */}
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 p-4 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
              {tabItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    setInputError(null);
                  }}
                  className={`flex-1 px-3 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-600 ${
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

          <form onSubmit={handleExecute} className="p-6 space-y-5">
            {/* Contextual Function Explanation */}
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4 dark:border-slate-800/80">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {tab === 'wrapNative' && 'Wrap Native ETH into AGW'}
                  {tab === 'wrapERC20' && 'Wrap Supported ERC-20 Token into AGW'}
                  {tab === 'unwrap' && 'Burn AGW and Reclaim Underlying Asset'}
                  {tab === 'transfer' && 'Transfer AGW Receipt Tokens (ERC-20)'}
                  {tab === 'receive' && 'Send ETH Directly to Contract receive()'}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {tab === 'wrapNative' &&
                    'Calls wrapNative() payable. Credits lockedBalances[address(0)] and userAssetClaims[msg.sender][address(0)], then mints 1:1 AGW.'}
                  {tab === 'wrapERC20' &&
                    'Calls wrapERC20(token, amount). Requires supportedAssets[token] == true and prior ERC-20 approve() allowance for the vault.'}
                  {tab === 'unwrap' &&
                    'Calls unwrap(asset, amount). Enforces AGW balanceOf >= amount, userAssetClaims[msg.sender][asset] >= amount, and lockedBalances[asset] >= amount.'}
                  {tab === 'transfer' &&
                    'Calls standard ERC20.transfer(to, amount). Moves AGW token balance without transferring userAssetClaims.'}
                  {tab === 'receive' &&
                    'Sends ETH with empty calldata (0x). Only mints AGW if supportedAssets[address(0)] && msg.value > 0; otherwise succeeds silently without minting.'}
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 shrink-0">
                {tab === 'wrapNative' && 'payable · nonReentrant'}
                {tab === 'wrapERC20' && 'external · nonReentrant'}
                {tab === 'unwrap' && 'external · nonReentrant'}
                {tab === 'transfer' && 'ERC20 · public'}
                {tab === 'receive' && 'receive() · payable'}
              </span>
            </div>

            {/* Asset Selector for ERC-20 or Unwrap */}
            {tab === 'wrapERC20' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Select Underlying ERC-20 Token
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {erc20Assets.map((asset) => {
                    const isSupported = Boolean(state.supportedAssets[asset.address]);
                    const selected = asset.address === activeAssetMeta.address;
                    return (
                      <button
                        key={asset.address}
                        type="button"
                        onClick={() => setSelectedErc20(asset.address)}
                        className={`flex flex-col items-start rounded-md border p-3 text-left transition-colors ${
                          selected
                            ? 'border-sky-600 bg-sky-50/70 dark:border-sky-500 dark:bg-sky-950/40'
                            : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {asset.symbol}
                          </span>
                          <span
                            className={`text-[11px] font-medium ${
                              isSupported
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {isSupported ? 'Supported' : 'Disabled'}
                          </span>
                        </div>
                        <span className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {asset.decimals} dec · Bal:{' '}
                          {formatUnits(state.externalBalances[caller]?.[asset.address] || '0', asset.decimals, 2)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === 'unwrap' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Select Asset to Reclaim
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {state.assets.map((asset) => {
                    const claim = BigInt(state.userAssetClaims[caller]?.[asset.address] || '0');
                    const selected = asset.address === activeAssetMeta.address;
                    return (
                      <button
                        key={asset.address}
                        type="button"
                        onClick={() => setUnwrapAsset(asset.address)}
                        className={`flex flex-col items-start rounded-md border p-3 text-left transition-colors ${
                          selected
                            ? 'border-sky-600 bg-sky-50/70 dark:border-sky-500 dark:bg-sky-950/40'
                            : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {asset.symbol}
                        </span>
                        <span className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Claim: {formatUnits(claim, asset.decimals, 4)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === 'transfer' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Recipient Address (to)
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {state.accounts
                    .filter((a) => a.address !== caller)
                    .map((acc) => (
                      <button
                        key={acc.address}
                        type="button"
                        onClick={() => setTransferTo(acc.address)}
                        className={`flex flex-col items-start rounded-md border px-3 py-2.5 text-left transition-colors ${
                          transferTo === acc.address
                            ? 'border-sky-600 bg-sky-50/70 dark:border-sky-500 dark:bg-sky-950/40'
                            : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {acc.label}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {shortAddr(acc.address)}
                        </span>
                      </button>
                    ))}
                </div>
              </div>
            )}

            {/* Amount Input & Max/Preset Controls */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="vault-amount-input"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Amount ({activeAssetMeta.symbol})
                </label>
                <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-mono tabular-nums">
                    {tab === 'unwrap'
                      ? `Claim: ${formatUnits(callerSelectedClaim, activeAssetMeta.decimals, 6)} ${activeAssetMeta.symbol}`
                      : tab === 'transfer'
                        ? `Available: ${formatUnits(callerAgwBalance, 18, 6)} AGW`
                        : `Wallet: ${formatUnits(callerSelectedAssetBal, activeAssetMeta.decimals, 6)} ${activeAssetMeta.symbol}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const rawMax =
                        tab === 'unwrap'
                          ? callerSelectedClaim < callerAgwBalance
                            ? callerSelectedClaim
                            : callerAgwBalance
                          : tab === 'transfer'
                            ? callerAgwBalance
                            : callerSelectedAssetBal;
                      const formatted = formatUnits(rawMax, activeAssetMeta.decimals, activeAssetMeta.decimals).replace(/,/g, '');
                      setAmountInput(formatted.includes('(<') ? '0' : formatted);
                    }}
                    className="font-medium text-sky-700 hover:underline dark:text-sky-400 whitespace-nowrap shrink-0"
                  >
                    Use Max
                  </button>
                </div>
              </div>

              <div className="flex items-center rounded-md border border-slate-300 bg-white px-3 py-2.5 focus-within:border-sky-600 focus-within:ring-1 focus-within:ring-sky-600 dark:border-slate-700 dark:bg-slate-950">
                <input
                  id="vault-amount-input"
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setInputError(null);
                  }}
                  placeholder="0.0"
                  className="w-full bg-transparent font-mono text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 tabular-nums"
                />
                <span className="ml-3 text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                  {activeAssetMeta.symbol}
                </span>
              </div>

              {/* Raw uint256, Mint/Burn & Real-Time Pre-Submit Gas Telemetry */}
              <div className="mt-3 space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/70">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Raw uint256 Argument</span>
                    <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate tabular-nums">
                      {parsedRawAmount !== null
                        ? `${parsedRawAmount.toString()} (${activeAssetMeta.decimals} dec)`
                        : 'Invalid number'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">
                      {tab === 'unwrap'
                        ? 'AGW Burned (18 dec)'
                        : tab === 'transfer'
                          ? 'Claim Change'
                          : 'AGW Minted (18 dec)'}
                    </span>
                    <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate tabular-nums">
                      {tab === 'transfer'
                        ? '0 (userAssetClaims unchanged)'
                        : parsedRawAmount !== null
                          ? `${formatUnits(parsedRawAmount, 18, 12)} AGW`
                          : '—'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">
                      Est. Gas @ {gasPriceGwei} gwei
                    </span>
                    <div
                      className={`mt-0.5 font-mono font-semibold truncate tabular-nums ${
                        gasEstimate.willRevert
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {gasEstimate.isNominal
                        ? 'Enter valid amount'
                        : `~${gasEstimate.estimatedGas.toLocaleString('en-US')} gas · ${gasEstimate.estimatedFeeEth} ETH`}
                    </div>
                  </div>
                </div>

                {!gasEstimate.isNominal && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      <span>
                        Intrinsic: {gasEstimate.intrinsicGas.toLocaleString('en-US')} ({gasEstimate.calldataBytes} B)
                      </span>
                      <span>
                        Execution: {gasEstimate.executionGas.toLocaleString('en-US')}
                      </span>
                      <span>
                        Gas Limit (+15%): {gasEstimate.recommendedGasLimit.toLocaleString('en-US')}
                      </span>
                      <span>Block Share: {gasEstimate.blockGasPct.toFixed(3)}%</span>
                    </div>

                    <div className="inline-flex items-center rounded border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900">
                      {(
                        [
                          { gwei: 10, label: '10 gwei' },
                          { gwei: 15, label: '15 gwei' },
                          { gwei: 28, label: '28 gwei' },
                        ] as const
                      ).map((tier) => (
                        <button
                          key={tier.gwei}
                          type="button"
                          onClick={() => setGasPriceGwei(tier.gwei)}
                          className={`rounded px-2 py-0.5 font-mono text-[11px] transition-colors ${
                            gasPriceGwei === tier.gwei
                              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                          }`}
                        >
                          {tier.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Pre-flight simulation feedback */}
              {!gasEstimate.isNominal && gasEstimate.willRevert && gasEstimate.revertReason && (
                <div className="mt-3 rounded-md border border-red-200 bg-red-50/70 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                  <span className="font-semibold">Pre-flight Revert Prediction:</span>{' '}
                  <span className="font-mono">{gasEstimate.revertReason}</span>
                </div>
              )}

              {!gasEstimate.isNominal && !gasEstimate.willRevert && gasEstimate.note && tab === 'receive' && (
                <div className="mt-3 rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <span className="font-semibold">Pre-flight Note:</span> {gasEstimate.note}
                </div>
              )}

              {/* Decimal mismatch inline notice when wrapping non-18 decimal ERC20 */}
              {tab === 'wrapERC20' && activeAssetMeta.decimals !== 18 && parsedRawAmount !== null && parsedRawAmount > 0n && (
                <div className="mt-3 rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <span className="font-semibold">Decimal Scaling Notice:</span> {activeAssetMeta.symbol} uses{' '}
                  {activeAssetMeta.decimals} decimals while AGW uses 18 decimals. Wrapping {amountInput} {activeAssetMeta.symbol} ({parsedRawAmount.toString()} raw units) mints{' '}
                  <span className="font-mono font-semibold">{formatUnits(parsedRawAmount, 18, 12)} AGW</span>.
                </div>
              )}

              {inputError && (
                <p className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">{inputError}</p>
              )}
            </div>

            {/* ERC-20 Allowance Bar when on wrapERC20 */}
            {tab === 'wrapERC20' && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50/60 px-4 py-3 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="text-xs">
                  <span className="text-slate-500 dark:text-slate-400">Vault Allowance: </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {formatUnits(callerSelectedAllowance, activeAssetMeta.decimals, 4)} {activeAssetMeta.symbol}
                  </span>
                  <span className="ml-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    · approve() est. {approveEstimate.estimatedGas.toLocaleString('en-US')} gas ({approveEstimate.estimatedFeeEth} ETH)
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleApproveNeeded}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                  >
                    Approve Amount
                  </button>
                  <button
                    type="button"
                    onClick={handleApproveMax}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                  >
                    Approve Max
                  </button>
                </div>
              </div>
            )}

            {/* Submit CTA */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Signing as{' '}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {callerAccount?.label || shortAddr(caller)}
                </span>
                {!gasEstimate.isNominal && (
                  <>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {needsApproval && gasEstimate.approveGas
                        ? `Total 2-step est. ${(gasEstimate.estimatedGas + gasEstimate.approveGas).toLocaleString('en-US')} gas`
                        : `Est. ${gasEstimate.estimatedGas.toLocaleString('en-US')} gas (${gasEstimate.estimatedFeeEth} ETH)`}
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-3">
                {needsApproval && (
                  <button
                    type="button"
                    onClick={handleApproveNeeded}
                    className="inline-flex items-center gap-1.5 rounded-md border border-sky-600 bg-white px-4 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-50 dark:bg-slate-900 dark:text-sky-400 dark:hover:bg-sky-950/40 whitespace-nowrap shrink-0"
                  >
                    1. Approve {activeAssetMeta.symbol} ({approveEstimate.estimatedGas.toLocaleString('en-US')} gas)
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-md bg-sky-700 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
                >
                  {tab === 'wrapNative' && (
                    <>
                      <ArrowDownUp className="h-3.5 w-3.5" />
                      Execute wrapNative()
                    </>
                  )}
                  {tab === 'wrapERC20' && (
                    <>
                      <ArrowDownUp className="h-3.5 w-3.5" />
                      Execute wrapERC20()
                    </>
                  )}
                  {tab === 'unwrap' && (
                    <>
                      <ArrowRight className="h-3.5 w-3.5" />
                      Execute unwrap()
                    </>
                  )}
                  {tab === 'transfer' && (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      Execute transfer()
                    </>
                  )}
                  {tab === 'receive' && (
                    <>
                      <Coins className="h-3.5 w-3.5" />
                      Send ETH to receive()
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* Right: Latest Execution Receipt & Caller Balances */}
        <div className="lg:col-span-5 space-y-6">
          {/* Execution Receipt */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Latest Execution Result
              </h3>
              {lastTx && (
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    lastTx.status === 'Success'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {lastTx.status === 'Success' ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  {lastTx.status}
                </span>
              )}
            </div>

            {lastTx ? (
              <div className="mt-4 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">Call</span>
                  <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate max-w-[260px]">
                    {lastTx.fnName}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400">Block · Gas</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                    #{lastTx.blockNumber.toLocaleString('en-US')} · {lastTx.gasUsed.toLocaleString('en-US')} gas
                  </span>
                </div>

                {lastTx.revertReason && (
                  <div className="rounded-md border border-red-200 bg-red-50 p-3 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      EVM Revert Reason
                    </div>
                    <div className="mt-1 font-mono text-xs">{lastTx.revertReason}</div>
                  </div>
                )}

                {lastTx.note && (
                  <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                    {lastTx.note}
                  </div>
                )}

                <div>
                  <span className="text-slate-500 dark:text-slate-400">Emitted Events ({lastTx.events.length})</span>
                  {lastTx.events.length === 0 ? (
                    <p className="mt-1 text-slate-400 dark:text-slate-500">No events emitted.</p>
                  ) : (
                    <div className="mt-1.5 space-y-1.5">
                      {lastTx.events.map((ev, idx) => (
                        <div
                          key={idx}
                          className="rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[11px] text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200"
                        >
                          <div className="font-semibold text-sky-700 dark:text-sky-400">{ev.name}</div>
                          <div className="mt-0.5 text-slate-600 dark:text-slate-400 break-all">
                            {Object.entries(ev.args)
                              .map(([k, v]) => `${k}: ${v.startsWith('0x') ? shortAddr(v) : v}`)
                              .join(' · ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <span className="text-slate-500 dark:text-slate-400">Encoded Calldata</span>
                  <div className="mt-1 rounded bg-slate-100 p-2 font-mono text-[11px] text-slate-700 break-all dark:bg-slate-950 dark:text-slate-300">
                    {lastTx.calldata}
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Execute a contract call to inspect calldata, gas usage, and emitted events.
              </p>
            )}
          </div>

          {/* Caller Asset Balances & Faucet */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Signer Underlying Balances & Claims
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {callerAccount?.label.split(' ')[0]}
              </span>
            </div>

            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {state.assets.map((asset) => {
                const walletBal = BigInt(state.externalBalances[caller]?.[asset.address] || '0');
                const claimBal = BigInt(state.userAssetClaims[caller]?.[asset.address] || '0');
                return (
                  <div key={asset.address} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {asset.symbol}{' '}
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          · {state.supportedAssets[asset.address] ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Claim: {formatUnits(claimBal, asset.decimals, 4)}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatUnits(walletBal, asset.decimals, 3)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onFaucet(caller, asset.address, 5n * 10n ** BigInt(asset.decimals))
                        }
                        className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        +5 {asset.symbol}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Dedicated Transaction History (last 10 EVM transactions) */}
      <EvmTransactionHistory txLog={state.txLog} accounts={state.accounts} />
    </div>
  );
};
