import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  CheckCircle2,
  Coins,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  TrendingUp,
  Unlock,
  XCircle,
} from 'lucide-react';
import {
  SubstrateAccount,
  randomBytes32Hex,
  sha256HexBytes32,
  shortSs58,
} from '../engine/substrateSimulator';
import {
  DEFAULT_PRICE_SCALE,
  MarketKind,
  SubstrateMarketsState,
  execMarketsBurnWrapped,
  execMarketsIlpFulfill,
  execMarketsIlpPrepare,
  execMarketsMintWrapped,
  execRegisterInstrument,
  execTradeEquity,
  execTransferInstrumentOwnership,
  execUpdateOraclePrice,
  formatScaled1e6,
  loadSubstrateMarketsState,
  parseScaled1e6,
  resetSubstrateMarketsState,
  saveSubstrateMarketsState,
} from '../engine/substrateMarketsSimulator';

interface SubstrateMarketsPanelProps {
  activeOrigin: string;
  blockNumber: number;
  zoneAdmin: string;
  accounts: SubstrateAccount[];
}

export const SubstrateMarketsPanel: React.FC<SubstrateMarketsPanelProps> = ({
  activeOrigin,
  blockNumber,
  zoneAdmin,
  accounts,
}) => {
  const [marketsState, setMarketsState] = useState<SubstrateMarketsState>(() =>
    loadSubstrateMarketsState(accounts)
  );
  const [actionTab, setActionTab] = useState<
    'trade' | 'mint_burn' | 'ownership' | 'register_oracle' | 'ilp'
  >('trade');
  const [selectedTicker, setSelectedTicker] = useState<string>('NVDA');

  // trade_equity
  const [tradeBuy, setTradeBuy] = useState(true);
  const [tradeAmount, setTradeAmount] = useState('5');

  // mint_wrapped / burn_wrapped
  const [wrapMode, setWrapMode] = useState<'mint' | 'burn'>('mint');
  const [wrapTargetAccount, setWrapTargetAccount] = useState(accounts[0]?.ss58 || '');
  const [wrapAmount, setWrapAmount] = useState('1.0');

  // transfer_instrument_ownership
  const [newOwnerSs58, setNewOwnerSs58] = useState(accounts[1]?.ss58 || '');

  // register_instrument & update_oracle_price
  const [regTicker, setRegTicker] = useState('TSLA');
  const [regAssetId, setRegAssetId] = useState('203');
  const [regKind, setRegKind] = useState<MarketKind>('TokenizedEquity');
  const [regOwner, setRegOwner] = useState(accounts[0]?.ss58 || '');
  const [regPrice, setRegPrice] = useState('342.10');
  const [oraclePriceInput, setOraclePriceInput] = useState('142.80');

  // ilp_prepare / ilp_fulfill
  const [ilpRecipient, setIlpRecipient] = useState(accounts[1]?.ss58 || '');
  const [ilpAmount, setIlpAmount] = useState('0.5');
  const [ilpPreimage, setIlpPreimage] = useState(() => randomBytes32Hex());
  const [ilpTimeout, setIlpTimeout] = useState('25');
  const [fulfillTransferId, setFulfillTransferId] = useState('');
  const [fulfillPreimage, setFulfillPreimage] = useState('');

  const [formErr, setFormErr] = useState<string | null>(null);

  useEffect(() => {
    saveSubstrateMarketsState(marketsState);
  }, [marketsState]);

  const instrumentsList = useMemo(
    () => Object.values(marketsState.instruments),
    [marketsState.instruments]
  );

  const activeInst = marketsState.instruments[selectedTicker] || instrumentsList[0];
  const ilpCondition = useMemo(() => sha256HexBytes32(ilpPreimage), [ilpPreimage]);
  const escrowsList = useMemo(
    () => Object.values(marketsState.ilpEscrows),
    [marketsState.ilpEscrows]
  );

  const labelFor = (ss58: string) =>
    accounts.find((a) => a.ss58 === ss58)?.label || shortSs58(ss58);

  const callerUsdc = marketsState.assetBalances[activeOrigin]?.[marketsState.quoteAssetId] || '0';
  const callerInstBal = activeInst
    ? marketsState.assetBalances[activeOrigin]?.[activeInst.assetId] || '0'
    : '0';

  const latestLog = marketsState.logs[0] || null;

  const handleTradeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (!activeInst) return;
    try {
      const qty = parseScaled1e6(tradeAmount);
      setMarketsState((prev) =>
        execTradeEquity(prev, {
          caller: activeOrigin,
          blockNumber,
          ticker: activeInst.ticker,
          isBuy: tradeBuy,
          equityAmount: qty,
          priceScale: DEFAULT_PRICE_SCALE,
        })
      );
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Invalid amount');
    }
  };

  const handleWrapSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (!activeInst) return;
    try {
      const amt = parseScaled1e6(wrapAmount);
      setMarketsState((prev) =>
        wrapMode === 'mint'
          ? execMarketsMintWrapped(prev, {
              caller: activeOrigin,
              blockNumber,
              ticker: activeInst.ticker,
              recipient: wrapTargetAccount,
              amount: amt,
            })
          : execMarketsBurnWrapped(prev, {
              caller: activeOrigin,
              blockNumber,
              ticker: activeInst.ticker,
              from: wrapTargetAccount,
              amount: amt,
            })
      );
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Invalid amount');
    }
  };

  const handleTransferOwnership = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (!activeInst) return;
    setMarketsState((prev) =>
      execTransferInstrumentOwnership(prev, {
        caller: activeOrigin,
        blockNumber,
        ticker: activeInst.ticker,
        newOwner: newOwnerSs58,
      })
    );
  };

  const handleRegisterInstrument = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const parsedId = Number(regAssetId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      setFormErr('Asset ID must be a positive integer');
      return;
    }
    try {
      const price = parseScaled1e6(regPrice);
      const next = execRegisterInstrument(marketsState, {
        caller: activeOrigin,
        zoneAdmin,
        blockNumber,
        ticker: regTicker.trim(),
        owner: regOwner,
        assetId: parsedId,
        kind: regKind,
        initialPriceUsdc: price,
      });
      setMarketsState(next);
      if (next.instruments[regTicker.trim()]) {
        setSelectedTicker(regTicker.trim());
      }
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Invalid initial oracle price');
    }
  };

  const handleOracleUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (!activeInst) return;
    try {
      const price = parseScaled1e6(oraclePriceInput);
      setMarketsState((prev) =>
        execUpdateOraclePrice(prev, {
          caller: activeOrigin,
          oracleAuthority: zoneAdmin,
          blockNumber,
          ticker: activeInst.ticker,
          newPriceUsdc: price,
        })
      );
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Invalid oracle price');
    }
  };

  const handleIlpPrepare = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (!activeInst) return;
    const timeout = Number(ilpTimeout);
    if (!Number.isInteger(timeout) || timeout <= 0) {
      setFormErr('Timeout blocks must be a positive integer');
      return;
    }
    try {
      const amt = parseScaled1e6(ilpAmount);
      const transferId = randomBytes32Hex();
      const next = execMarketsIlpPrepare(marketsState, {
        caller: activeOrigin,
        blockNumber,
        transferId,
        recipient: ilpRecipient,
        assetId: activeInst.assetId,
        amount: amt,
        executionCondition: ilpCondition,
        timeoutBlocks: timeout,
      });
      setMarketsState(next);
      if (next.ilpEscrows[transferId]) {
        setFulfillTransferId(transferId);
        setFulfillPreimage(ilpPreimage);
        setIlpPreimage(randomBytes32Hex());
      }
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Invalid ILP amount');
    }
  };

  const handleIlpFulfill = (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    setMarketsState((prev) =>
      execMarketsIlpFulfill(prev, {
        caller: activeOrigin,
        blockNumber,
        transferId: fulfillTransferId,
        fulfillment: fulfillPreimage,
      })
    );
  };

  return (
    <div className="space-y-5">
      {/* Header + Caller Balances */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            pallet_alpha_genesis_markets · ZoneWrapped, TokenizedEquity &amp; ILP Escrow
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Direct signed Substrate extrinsics (no browser wallet required) · QuoteAssetId #{marketsState.quoteAssetId} (USDC)
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right font-mono text-xs tabular-nums">
            <div className="text-slate-900 dark:text-slate-100 font-semibold">
              {labelFor(activeOrigin)}: ${formatScaled1e6(callerUsdc, 2)} USDC
            </div>
            {activeInst && (
              <div className="text-slate-500 dark:text-slate-400">
                {formatScaled1e6(callerInstBal, 4)} {activeInst.ticker} (#{activeInst.assetId})
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setMarketsState(resetSubstrateMarketsState(accounts))}
            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
          >
            <RefreshCw className="h-3 w-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Registered Instruments Table */}
      <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-800">
        <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-slate-800">
          <thead className="bg-slate-50 dark:bg-slate-950/60">
            <tr className="text-left text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <th className="px-3 py-2">Ticker</th>
              <th className="px-3 py-2">Kind</th>
              <th className="px-3 py-2">Oracle USDC</th>
              <th className="px-3 py-2">Backed</th>
              <th className="px-3 py-2">Custodian Owner</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {instrumentsList.map((inst) => {
              const selected = inst.ticker === activeInst?.ticker;
              return (
                <tr
                  key={inst.ticker}
                  onClick={() => {
                    setSelectedTicker(inst.ticker);
                    setOraclePriceInput(formatScaled1e6(inst.oraclePriceUsdc, 2).replace(/,/g, ''));
                  }}
                  className={`cursor-pointer transition-colors ${
                    selected
                      ? 'bg-sky-50/70 dark:bg-sky-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {inst.ticker} <span className="text-slate-400">#{inst.assetId}</span>
                  </td>
                  <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{inst.kind}</td>
                  <td className="px-3 py-2 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    ${formatScaled1e6(inst.oraclePriceUsdc, 2)}
                  </td>
                  <td className="px-3 py-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatScaled1e6(inst.backedUnderlying, 4)}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-600 dark:text-slate-400">
                    {labelFor(inst.owner)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Extrinsic Action Subtabs */}
      <div className="flex flex-wrap gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950">
        {(
          [
            { id: 'trade', label: 'trade_equity' },
            { id: 'mint_burn', label: 'mint / burn_wrapped' },
            { id: 'ownership', label: 'transfer_ownership' },
            { id: 'register_oracle', label: 'register / oracle' },
            { id: 'ilp', label: 'ilp_prepare / fulfill' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setActionTab(item.id);
              setFormErr(null);
            }}
            className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              actionTab === item.id
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {formErr && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          {formErr}
        </div>
      )}

      {/* Action Forms */}
      {actionTab === 'trade' && activeInst && (
        <form onSubmit={handleTradeSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                Instrument Ticker
              </label>
              <select
                value={activeInst.ticker}
                onChange={(e) => setSelectedTicker(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {instrumentsList.map((i) => (
                  <option key={i.ticker} value={i.ticker}>
                    {i.ticker} (${formatScaled1e6(i.oraclePriceUsdc, 2)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                Side (is_buy)
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setTradeBuy(true)}
                  className={`rounded-md border py-2 font-semibold ${
                    tradeBuy
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-400'
                  }`}
                >
                  BUY
                </button>
                <button
                  type="button"
                  onClick={() => setTradeBuy(false)}
                  className={`rounded-md border py-2 font-semibold ${
                    !tradeBuy
                      ? 'border-rose-600 bg-rose-50 text-rose-700 dark:border-rose-500 dark:bg-rose-950/40 dark:text-rose-300'
                      : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-400'
                  }`}
                >
                  SELL
                </button>
              </div>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                Equity / Units Amount
              </label>
              <input
                type="text"
                value={tradeAmount}
                onChange={(e) => setTradeAmount(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <TrendingUp className="h-3.5 w-3.5" />
            Dispatch trade_equity({activeInst.ticker})
          </button>
        </form>
      )}

      {actionTab === 'mint_burn' && activeInst && (
        <form onSubmit={handleWrapSubmit} className="space-y-3 text-xs">
          <p className="text-slate-500 dark:text-slate-400">
            Requires caller ({labelFor(activeOrigin)}) to equal current instrument owner ({labelFor(activeInst.owner)}).
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Operation</label>
              <select
                value={wrapMode}
                onChange={(e) => setWrapMode(e.target.value as 'mint' | 'burn')}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="mint">mint_wrapped (Call #6)</option>
                <option value="burn">burn_wrapped (Call #7)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                {wrapMode === 'mint' ? 'Recipient' : 'Burn From'}
              </label>
              <select
                value={wrapTargetAccount}
                onChange={(e) => setWrapTargetAccount(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {accounts.map((acc) => (
                  <option key={acc.ss58} value={acc.ss58}>
                    {acc.label} ({shortSs58(acc.ss58)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                Amount ({activeInst.ticker})
              </label>
              <input
                type="text"
                value={wrapAmount}
                onChange={(e) => setWrapAmount(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <Coins className="h-3.5 w-3.5" />
            Dispatch {wrapMode === 'mint' ? 'mint_wrapped' : 'burn_wrapped'}({activeInst.ticker})
          </button>
        </form>
      )}

      {actionTab === 'ownership' && activeInst && (
        <form onSubmit={handleTransferOwnership} className="space-y-3 text-xs">
          <p className="text-slate-500 dark:text-slate-400">
            Transfer ownership of <span className="font-mono font-semibold">{activeInst.ticker}</span> directly via signed extrinsic (no browser wallet needed). Current owner:{' '}
            <span className="font-mono font-semibold">{labelFor(activeInst.owner)}</span>.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                Target Instrument
              </label>
              <select
                value={activeInst.ticker}
                onChange={(e) => setSelectedTicker(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {instrumentsList.map((i) => (
                  <option key={i.ticker} value={i.ticker}>
                    {i.ticker} (Owner: {labelFor(i.owner)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                New Owner (AccountId32)
              </label>
              <select
                value={newOwnerSs58}
                onChange={(e) => setNewOwnerSs58(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {accounts.map((acc) => (
                  <option key={acc.ss58} value={acc.ss58}>
                    {acc.label} ({shortSs58(acc.ss58)})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Dispatch transfer_instrument_ownership({activeInst.ticker})
          </button>
        </form>
      )}

      {actionTab === 'register_oracle' && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
          <form onSubmit={handleRegisterInstrument} className="space-y-2.5 rounded-md border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              register_instrument() · ZoneAdminOrigin
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={regTicker}
                onChange={(e) => setRegTicker(e.target.value)}
                placeholder="Ticker (e.g. TSLA)"
                className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={regAssetId}
                onChange={(e) => setRegAssetId(e.target.value)}
                placeholder="AssetId"
                className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={regKind}
                onChange={(e) => setRegKind(e.target.value as MarketKind)}
                className="rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="TokenizedEquity">TokenizedEquity</option>
                <option value="ZoneWrapped">ZoneWrapped</option>
              </select>
              <input
                type="text"
                value={regPrice}
                onChange={(e) => setRegPrice(e.target.value)}
                placeholder="Initial Price USDC"
                className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <select
              value={regOwner}
              onChange={(e) => setRegOwner(e.target.value)}
              className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
            >
              {accounts.map((acc) => (
                <option key={acc.ss58} value={acc.ss58}>
                  Owner: {acc.label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1.5 font-medium text-white dark:bg-slate-100 dark:text-slate-900"
            >
              <Plus className="h-3.5 w-3.5" />
              Register Instrument
            </button>
          </form>

          {activeInst && (
            <form onSubmit={handleOracleUpdate} className="space-y-2.5 rounded-md border border-slate-200 p-3.5 dark:border-slate-800">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                update_oracle_price({activeInst.ticker}) · OracleOrigin
              </div>
              <p className="text-slate-500 dark:text-slate-400">
                Current: ${formatScaled1e6(activeInst.oraclePriceUsdc, 2)} USDC
              </p>
              <input
                type="text"
                value={oraclePriceInput}
                onChange={(e) => setOraclePriceInput(e.target.value)}
                placeholder="New USDC price"
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1.5 font-medium text-white dark:bg-slate-100 dark:text-slate-900"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                Update Oracle Price
              </button>
            </form>
          )}
        </div>
      )}

      {actionTab === 'ilp' && activeInst && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <form onSubmit={handleIlpPrepare} className="space-y-2.5 rounded-md border border-slate-200 p-3.5 dark:border-slate-800">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                ilp_prepare({activeInst.ticker}) · Call #3
              </div>
              <select
                value={ilpRecipient}
                onChange={(e) => setIlpRecipient(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              >
                {accounts.map((acc) => (
                  <option key={acc.ss58} value={acc.ss58}>
                    Recipient: {acc.label}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={ilpAmount}
                  onChange={(e) => setIlpAmount(e.target.value)}
                  placeholder="Amount"
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="text"
                  value={ilpTimeout}
                  onChange={(e) => setIlpTimeout(e.target.value)}
                  placeholder="Timeout blocks"
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="rounded bg-slate-50 p-2 font-mono text-[10px] text-slate-600 break-all dark:bg-slate-950 dark:text-slate-400">
                SHA-256 Condition: {ilpCondition}
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1.5 font-medium text-white dark:bg-slate-100 dark:text-slate-900"
              >
                <Lock className="h-3.5 w-3.5" />
                Prepare ILP Escrow
              </button>
            </form>

            <form onSubmit={handleIlpFulfill} className="space-y-2.5 rounded-md border border-slate-200 p-3.5 dark:border-slate-800">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                ilp_fulfill() · Call #4 ({escrowsList.length} pending)
              </div>
              <input
                type="text"
                value={fulfillTransferId}
                onChange={(e) => setFulfillTransferId(e.target.value)}
                placeholder="Transfer ID (0x...)"
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={fulfillPreimage}
                onChange={(e) => setFulfillPreimage(e.target.value)}
                placeholder="32-byte Fulfillment Preimage (0x...)"
                className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 font-medium text-white hover:bg-emerald-800"
              >
                <Unlock className="h-3.5 w-3.5" />
                Fulfill Escrow
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Latest Markets Pallet Dispatch Result */}
      {latestLog && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
              {latestLog.callName} · Call #{latestLog.callIndex} · {latestLog.weightRefTime.toLocaleString('en-US')} ref_time
            </span>
            <span
              className={`inline-flex items-center gap-1 font-mono font-semibold ${
                latestLog.outcome === 'Ok'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {latestLog.outcome === 'Ok' ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <XCircle className="h-3.5 w-3.5" />
              )}
              {latestLog.outcome === 'Ok' ? 'Ok(())' : `Err(${latestLog.error})`}
            </span>
          </div>
          {latestLog.events.length > 0 && (
            <div className="mt-2 space-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-300">
              {latestLog.events.map((ev, i) => (
                <div key={i} className="break-all">
                  <span className="font-semibold text-sky-700 dark:text-sky-400">
                    AlphaGenesisMarkets.{ev.variant}
                  </span>{' '}
                  · {Object.entries(ev.fields).map(([k, v]) => `${k}=${v}`).join(', ')}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
