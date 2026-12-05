import React, { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Coins,
  FastForward,
  Layers,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CryptoAppState,
  CryptoSymbol,
  MarketAsset,
  computeLendingMetrics,
  quoteAmmSwap,
} from '../engine/cryptoPlatformSimulator';
import { TokenBadge } from './TokenBadges';

interface CryptoDefiHubProps {
  mode: 'dex' | 'staking_lending';
  cryptoState: CryptoAppState;
  markets: MarketAsset[];
  presetAsset?: CryptoSymbol;
  onSwap: (
    poolId: string,
    inputToken: CryptoSymbol,
    inputAmount: number,
    slippagePct: number
  ) => { ok: boolean; message: string };
  onAddLiquidity: (poolId: string, amountA: number) => { ok: boolean; message: string };
  onStakeAction: (
    symbol: CryptoSymbol,
    action: 'stake' | 'unstake' | 'claim' | 'accrue',
    amount?: number
  ) => { ok: boolean; message: string };
  onLendingAction: (
    action: 'supply' | 'withdraw' | 'borrow' | 'repay',
    symbol: CryptoSymbol,
    amount: number
  ) => { ok: boolean; message: string };
}

export const CryptoDefiHub: React.FC<CryptoDefiHubProps> = ({
  mode,
  cryptoState,
  markets,
  presetAsset,
  onSwap,
  onAddLiquidity,
  onStakeAction,
  onLendingAction,
}) => {
  const defaultPool = useMemo(() => {
    if (presetAsset) {
      const found = cryptoState.pools.find(
        (p) => p.tokenA === presetAsset || p.tokenB === presetAsset
      );
      if (found) return found.id;
    }
    return cryptoState.pools[0]?.id || 'ETH-USDC';
  }, [presetAsset, cryptoState.pools]);

  const [selectedPoolId, setSelectedPoolId] = useState<string>(defaultPool);
  const activePool =
    cryptoState.pools.find((p) => p.id === selectedPoolId) || cryptoState.pools[0];

  const [reverseDirection, setReverseDirection] = useState(false);
  const [swapInput, setSwapInput] = useState('0.5');
  const [slippagePct, setSlippagePct] = useState(0.5);
  const [lpAmountA, setLpAmountA] = useState('0.25');
  const [dexNotice, setDexNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [stakeAmounts, setStakeAmounts] = useState<Record<string, string>>({});
  const [lendingAction, setLendingAction] = useState<'supply' | 'withdraw' | 'borrow' | 'repay'>(
    'supply'
  );
  const [lendingSymbol, setLendingSymbol] = useState<CryptoSymbol>('ETH');
  const [lendingAmount, setLendingAmount] = useState('0.5');
  const [defiNotice, setDefiNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const priceMap = useMemo(
    () =>
      markets.reduce<Record<CryptoSymbol, number>>(
        (acc, m) => {
          acc[m.symbol] = m.priceUsd;
          return acc;
        },
        { BTC: 94250, ETH: 3340, SOL: 218.5, DOT: 8.65, ATOM: 8.12, USDC: 1, AGW: 3340 }
      ),
    [markets]
  );

  const inputToken = reverseDirection ? activePool.tokenB : activePool.tokenA;
  const swapQuote = quoteAmmSwap(activePool, inputToken, Number(swapInput) || 0);

  // Constant-product curve sampling around current pool reserves
  const poolCurveData = useMemo(() => {
    const k = activePool.reserveA * activePool.reserveB;
    const points: { reserveA: number; priceBperA: number; label: string }[] = [];
    for (let i = -4; i <= 4; i++) {
      const factor = 1 + i * 0.12;
      const rA = Math.max(0.01, activePool.reserveA * factor);
      const rB = k / rA;
      const spot = rB / rA;
      points.push({
        reserveA: Number(rA.toFixed(2)),
        priceBperA: Number(spot.toFixed(4)),
        label: `${rA.toFixed(1)} ${activePool.tokenA}`,
      });
    }
    return points;
  }, [activePool]);

  const lendingMetrics = useMemo(
    () => computeLendingMetrics(cryptoState.collateral, cryptoState.debt, priceMap),
    [cryptoState.collateral, cryptoState.debt, priceMap]
  );

  if (mode === 'dex') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left: Constant Product AMM Swapper */}
          <div className="lg:col-span-6 rounded-lg border border-slate-200 bg-white p-6 space-y-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  AMM Token Swap (x · y = k)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Instant decentralized swap with LP fee accrual and real price impact calculation
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950 text-xs">
                {[0.1, 0.5, 1.0].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSlippagePct(s)}
                    className={`px-2 py-1 rounded font-mono ${
                      slippagePct === s
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {s}%
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {cryptoState.pools.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedPoolId(p.id);
                    setReverseDirection(false);
                    setDexNotice(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    p.id === activePool.id
                      ? 'border-sky-600 bg-sky-50 text-sky-800 dark:border-sky-500 dark:bg-sky-950/50 dark:text-sky-300'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  <TokenBadge ticker={p.tokenA} size={16} />
                  <TokenBadge ticker={p.tokenB} size={16} />
                  <span>
                    {p.tokenA}/{p.tokenB}
                  </span>
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const res = onSwap(
                  activePool.id,
                  inputToken,
                  Number(swapInput),
                  slippagePct
                );
                setDexNotice({ ok: res.ok, text: res.message });
              }}
              className="space-y-4"
            >
              <div>
                <div className="flex items-center justify-between mb-1.5 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Pay ({inputToken})
                  </span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    Balance: {(cryptoState.balances[inputToken] || 0).toLocaleString('en-US', { maximumFractionDigits: 4 })}
                  </span>
                </div>
                <input
                  type="number"
                  step="any"
                  value={swapInput}
                  onChange={(e) => setSwapInput(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2.5 font-mono text-base font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 tabular-nums"
                />
              </div>

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setReverseDirection((d) => !d)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300"
                >
                  <ArrowDownUp className="h-3.5 w-3.5" />
                  Flip {inputToken} ↔ {swapQuote.outputToken}
                </button>
              </div>

              <div className="rounded-md bg-slate-50 p-3.5 text-xs space-y-2 dark:bg-slate-950/70">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Estimated Output</span>
                  <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {swapQuote.outputAmount.toFixed(6)} {swapQuote.outputToken}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Price Impact</span>
                  <span
                    className={`font-mono font-medium tabular-nums ${
                      swapQuote.priceImpactPct > 2
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {swapQuote.priceImpactPct.toFixed(3)}%
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">
                    LP Fee ({activePool.feePct}%)
                  </span>
                  <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                    {swapQuote.feePaid.toFixed(6)} {inputToken}
                  </span>
                </div>
              </div>

              {dexNotice && (
                <p
                  className={`text-xs font-medium ${
                    dexNotice.ok
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {dexNotice.text}
                </p>
              )}

              <button
                type="submit"
                className="w-full rounded-md bg-sky-700 py-2.5 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500"
              >
                Swap {inputToken} for {swapQuote.outputToken}
              </button>
            </form>
          </div>

          {/* Right: AMM Curve Chart + Add Liquidity */}
          <div className="lg:col-span-6 min-w-0 space-y-6">
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-sky-700 dark:text-sky-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {activePool.tokenA}/{activePool.tokenB} Bonding Price Curve
                  </h3>
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  Spot: {(activePool.reserveB / activePool.reserveA).toFixed(4)} {activePool.tokenB}/{activePool.tokenA}
                </span>
              </div>

              <div className="h-52 w-full min-w-0">
                <ResponsiveContainer width="100%" height={208} debounce={50}>
                  <AreaChart data={poolCurveData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" opacity={0.35} />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} width={64} />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || !payload.length) return null;
                        const row = payload[0].payload as (typeof poolCurveData)[number];
                        return (
                          <div className="rounded-md border border-slate-200 bg-white p-2.5 text-xs shadow-sm dark:border-slate-700 dark:bg-slate-900">
                            <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              Reserve: {row.reserveA} {activePool.tokenA}
                            </div>
                            <div className="mt-1 font-mono text-sky-700 dark:text-sky-400 tabular-nums">
                              Marginal Price: {row.priceBperA} {activePool.tokenB}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="priceBperA"
                      stroke="#0369a1"
                      fill="#0ea5e9"
                      fillOpacity={0.18}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Provide Pool Liquidity
                </h3>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  Your LP: {activePool.userLpShares.toFixed(2)} shares
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums rounded-md bg-slate-50 p-3 dark:bg-slate-950/70">
                <div>
                  <span className="text-slate-500">Reserve {activePool.tokenA}:</span>{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {activePool.reserveA.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Reserve {activePool.tokenB}:</span>{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {activePool.reserveB.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="number"
                  step="any"
                  value={lpAmountA}
                  onChange={(e) => setLpAmountA(e.target.value)}
                  className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    const res = onAddLiquidity(activePool.id, Number(lpAmountA));
                    setDexNotice({ ok: res.ok, text: res.message });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Deposit {activePool.tokenA} + {activePool.tokenB}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Staking & Collateralized Lending
  return (
    <div className="space-y-6">
      {defiNotice && (
        <div
          className={`rounded-md border px-4 py-3 text-xs font-medium ${
            defiNotice.ok
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300'
              : 'border-red-200 bg-red-50/70 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300'
          }`}
        >
          {defiNotice.text}
        </div>
      )}

      {/* Multi-Chain Staking Validators */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Coins className="h-4 w-4 text-sky-700 dark:text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Multi-Chain Proof-of-Stake Validators
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Delegate ETH, DOT, SOL, ATOM, and AGW to earn protocol staking rewards
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const res = onStakeAction('ETH', 'accrue');
              setDefiNotice({ ok: res.ok, text: res.message });
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <FastForward className="h-3.5 w-3.5" />
            Simulate +7 Days Rewards
          </button>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {cryptoState.staking.map((pos) => {
            const draftAmt = stakeAmounts[pos.symbol] ?? '1';
            return (
              <div
                key={pos.symbol}
                className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 text-xs"
              >
                <div className="min-w-[220px]">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {pos.symbol} · {pos.chain}{' '}
                    <span className="font-mono text-emerald-700 dark:text-emerald-400">
                      ({pos.aprPct}% APR)
                    </span>
                  </div>
                  <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                    {pos.validator} · {pos.unbondingPeriodDays}d unbond
                  </div>
                </div>

                <div className="font-mono tabular-nums space-y-0.5">
                  <div className="text-slate-900 dark:text-slate-100">
                    Staked: {pos.stakedAmount.toLocaleString('en-US', { maximumFractionDigits: 4 })} {pos.symbol}
                  </div>
                  <div className="text-emerald-700 dark:text-emerald-400">
                    Pending: {pos.pendingRewards.toFixed(4)} {pos.symbol}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="number"
                    step="any"
                    value={draftAmt}
                    onChange={(e) =>
                      setStakeAmounts((prev) => ({ ...prev, [pos.symbol]: e.target.value }))
                    }
                    className="w-20 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const res = onStakeAction(pos.symbol, 'stake', Number(draftAmt));
                      setDefiNotice({ ok: res.ok, text: res.message });
                    }}
                    className="rounded-md bg-sky-700 px-3 py-1.5 font-semibold text-white hover:bg-sky-800 whitespace-nowrap"
                  >
                    Stake
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const res = onStakeAction(pos.symbol, 'unstake', Number(draftAmt));
                      setDefiNotice({ ok: res.ok, text: res.message });
                    }}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    Unstake
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const res = onStakeAction(pos.symbol, 'claim');
                      setDefiNotice({ ok: res.ok, text: res.message });
                    }}
                    className="rounded-md border border-emerald-600 px-3 py-1.5 font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40 whitespace-nowrap"
                  >
                    Claim
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Collateralized Lending & Borrowing */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-6 rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Collateralized Lending Vault
              </h3>
            </div>
            <span
              className={`font-mono text-xs font-semibold tabular-nums ${
                lendingMetrics.healthFactor < 1.25
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              Health Factor:{' '}
              {lendingMetrics.totalDebtUsd > 0 ? lendingMetrics.healthFactor.toFixed(2) : '∞'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3 rounded-md bg-slate-50 p-3 text-xs font-mono tabular-nums dark:bg-slate-950/70">
            <div>
              <div className="text-slate-500">Collateral</div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                ${lendingMetrics.totalCollateralUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Borrowed</div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                ${lendingMetrics.totalDebtUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}
              </div>
            </div>
            <div>
              <div className="text-slate-500">LTV · Headroom</div>
              <div className="mt-0.5 font-semibold text-sky-700 dark:text-sky-400">
                {lendingMetrics.currentLtvPct.toFixed(1)}% · $
                {lendingMetrics.availableToBorrowUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}
              </div>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const res = onLendingAction(lendingAction, lendingSymbol, Number(lendingAmount));
              setDefiNotice({ ok: res.ok, text: res.message });
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-4 gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-950 text-xs">
              {(['supply', 'withdraw', 'borrow', 'repay'] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => {
                    setLendingAction(a);
                    if (a === 'borrow' || a === 'repay') setLendingSymbol('USDC');
                  }}
                  className={`py-1.5 rounded font-medium capitalize ${
                    lendingAction === a
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <select
                value={lendingSymbol}
                onChange={(e) => setLendingSymbol(e.target.value as CryptoSymbol)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                {lendingAction === 'borrow' || lendingAction === 'repay' ? (
                  <>
                    <option value="USDC">USDC</option>
                    <option value="AGW">AGW</option>
                  </>
                ) : (
                  <>
                    <option value="ETH">ETH</option>
                    <option value="BTC">BTC</option>
                    <option value="DOT">DOT</option>
                    <option value="SOL">SOL</option>
                  </>
                )}
              </select>
              <input
                type="number"
                step="any"
                value={lendingAmount}
                onChange={(e) => setLendingAmount(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <button
              type="submit"
              className="w-full rounded-md bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 capitalize"
            >
              {lendingAction} {lendingAmount || '0'} {lendingSymbol}
            </button>
          </form>
        </div>

        {/* Active Collateral & Debt Breakdown */}
        <div className="lg:col-span-6 rounded-lg border border-slate-200 bg-white p-6 space-y-4 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 border-b border-slate-100 pb-3 dark:border-slate-800">
            Active Lending Positions
          </h3>
          <div className="space-y-3 text-xs">
            <div className="font-medium text-slate-500 dark:text-slate-400">Supplied Collateral</div>
            {cryptoState.collateral.map((c) => (
              <div
                key={c.symbol}
                className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800"
              >
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{c.symbol}</span>{' '}
                  <span className="text-slate-500">· Max LTV {c.ltvMaxPct}% · +{c.supplyAprPct}% APR</span>
                </div>
                <span className="font-mono font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                  {c.supplied.toFixed(4)} (${(c.supplied * (priceMap[c.symbol] || 0)).toFixed(2)})
                </span>
              </div>
            ))}

            <div className="font-medium text-slate-500 dark:text-slate-400 pt-2">Borrowed Debt</div>
            {cryptoState.debt.map((d) => (
              <div
                key={d.symbol}
                className="flex items-center justify-between border-b border-slate-100 pb-2 dark:border-slate-800"
              >
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">{d.symbol}</span>{' '}
                  <span className="text-slate-500">· Borrow APR {d.borrowAprPct}%</span>
                </div>
                <span className="font-mono font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                  {d.borrowed.toLocaleString('en-US', { maximumFractionDigits: 4 })} {d.symbol}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
