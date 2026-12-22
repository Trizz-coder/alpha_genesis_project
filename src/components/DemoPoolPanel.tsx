import { useEffect, useState } from 'react';
import {
  DEMO_POOL_FEE,
  LAUNCH_ROADMAP,
  createDemoPool,
  demoAddLiquidity,
  demoBuyAgw,
  demoPriceUsd,
  demoRemoveLiquidity,
  demoSellAgw,
  impermanentLossPct,
  lpValueUsdc,
  type DemoPoolState,
} from '../engine/demoAmmPool';

// DEMO/TESTNET liquidity pool — pretend balances only. No real money, no
// mainnet, no AGW sale. AGW has no real market yet; demo price comes from
// seed amounts, not an exchange.

const STORAGE_KEY = 'alpha_genesis_demo_pool_v1';
const card =
  'rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60';
const input =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800';
const btn =
  'rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const btnAlt =
  'rounded-lg bg-slate-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

function fmt(n: number, digits = 2): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: digits });
}

function loadPool(): DemoPoolState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DemoPoolState;
      if (parsed && typeof parsed.reserveAgw === 'number' && parsed.reserveAgw > 0) return parsed;
    }
  } catch {
    // fall through to fresh seed
  }
  return createDemoPool();
}

export function DemoPoolPanel() {
  const [pool, setPool] = useState<DemoPoolState>(() => loadPool());
  const [buyUsdc, setBuyUsdc] = useState('100');
  const [sellAgw, setSellAgw] = useState('1000');
  const [lpUsdc, setLpUsdc] = useState('500');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(pool));
    } catch {
      // demo state only; ignore storage failures
    }
  }, [pool]);

  const price = demoPriceUsd(pool);
  const il = impermanentLossPct(pool);

  const run = (fn: () => { state: DemoPoolState; message: string }) => {
    setError(null);
    try {
      const { state, message } = fn();
      setPool(state);
      setNotice(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo pool action failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className={card}>
        <h2 className="text-lg font-bold">AGW / USDC Liquidity Pool — DEMO / TESTNET</h2>
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          Pretend balances only. No real money, no mainnet, and no AGW is being sold. AGW has
          no real market yet — the demo price below comes from the seed amounts, not an exchange.
          Nothing here promises profit.
        </p>
        {error && (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</p>
        )}
        {notice && (
          <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</p>
        )}

        <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>Demo price<br /><strong>${price.toFixed(4)} / AGW</strong></div>
          <div>Pool reserves (demo)<br /><strong>{fmt(pool.reserveAgw, 0)} AGW · ${fmt(pool.reserveUsdc)}</strong></div>
          <div>Your demo wallet<br /><strong>{fmt(pool.walletAgw)} AGW · ${fmt(pool.walletUsdc)}</strong></div>
          <div>Swap fee / demo fees earned<br /><strong>{DEMO_POOL_FEE * 100}% · ${fmt(pool.feesEarnedUsdc)}</strong></div>
          <div>Your LP shares<br /><strong>{fmt(pool.lpShares)} ({pool.totalLpShares ? ((pool.lpShares / pool.totalLpShares) * 100).toFixed(3) : '0'}% of pool)</strong></div>
          <div>LP position value (demo)<br /><strong>${fmt(lpValueUsdc(pool))}</strong></div>
          <div>Impermanent loss vs holding<br /><strong>{il === null ? '— (add liquidity first)' : `${(il * 100).toFixed(3)}%`}</strong></div>
          <div>Demo swaps<br /><strong>{pool.swaps}</strong></div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <div>
            <label className="text-sm font-semibold">Buy demo AGW (spend demo USDC)</label>
            <input className={`${input} mt-1`} type="number" min="0" value={buyUsdc} onChange={(e) => setBuyUsdc(e.target.value)} />
            <button
              className={`${btn} mt-2`}
              onClick={() =>
                run(() => {
                  const r = demoBuyAgw(pool, Number(buyUsdc));
                  return {
                    state: r.state,
                    message: `Demo buy: $${fmt(r.amountIn)} → ${fmt(r.amountOut)} AGW (fee ~$${fmt(r.feeUsdcEstimate)}, price impact ${r.priceImpactPct.toFixed(2)}%). Demo only.`,
                  };
                })
              }
            >
              Buy demo AGW
            </button>
          </div>
          <div>
            <label className="text-sm font-semibold">Sell demo AGW (get demo USDC)</label>
            <input className={`${input} mt-1`} type="number" min="0" value={sellAgw} onChange={(e) => setSellAgw(e.target.value)} />
            <button
              className={`${btn} mt-2`}
              onClick={() =>
                run(() => {
                  const r = demoSellAgw(pool, Number(sellAgw));
                  return {
                    state: r.state,
                    message: `Demo sell: ${fmt(r.amountIn)} AGW → $${fmt(r.amountOut)} (fee ~$${fmt(r.feeUsdcEstimate)}, price impact ${r.priceImpactPct.toFixed(2)}%). Demo only.`,
                  };
                })
              }
            >
              Sell demo AGW
            </button>
          </div>
          <div>
            <label className="text-sm font-semibold">Add demo liquidity (USDC side)</label>
            <input className={`${input} mt-1`} type="number" min="0" value={lpUsdc} onChange={(e) => setLpUsdc(e.target.value)} />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                className={btn}
                onClick={() =>
                  run(() => ({
                    state: demoAddLiquidity(pool, Number(lpUsdc)),
                    message: 'Demo liquidity added — LP shares minted. Watch impermanent loss if the demo price moves.',
                  }))
                }
              >
                Add liquidity
              </button>
              <button
                className={btnAlt}
                onClick={() =>
                  run(() => ({
                    state: demoRemoveLiquidity(pool, 1),
                    message: 'All demo liquidity removed back to your demo wallet.',
                  }))
                }
              >
                Remove all LP
              </button>
            </div>
          </div>
        </div>

        <button
          className={`${btnAlt} mt-5`}
          onClick={() => {
            setPool(createDemoPool());
            setNotice('Demo pool reset to seed amounts and a fresh demo wallet.');
            setError(null);
          }}
        >
          Reset demo pool
        </button>
      </div>

      <div className={card}>
        <h2 className="text-lg font-bold">Launch Roadmap — real liquidity is NOT live</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          Every real-money step below is still outstanding. Until they are done, AGW stays
          demo/paper only and nothing is sold.
        </p>
        <ul className="mt-4 space-y-3 text-sm">
          {LAUNCH_ROADMAP.map((item) => (
            <li key={item.step} className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
              <div>
                <strong>{item.step}</strong>
                <div className="text-slate-600 dark:text-slate-300">{item.detail}</div>
              </div>
              <span
                className={`rounded px-2 py-0.5 text-xs font-semibold ${
                  item.status.startsWith('In app')
                    ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200'
                }`}
              >
                {item.status}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
