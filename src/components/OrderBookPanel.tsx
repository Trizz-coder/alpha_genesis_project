import React, { useCallback, useEffect, useState } from 'react';
import { Layers, RefreshCw } from 'lucide-react';

interface DepthLevel {
  price: number;
  size: number;
}

interface OrderBookPanelProps {
  symbol: string;
  midPrice: number;
  isStock?: boolean;
  variant?: 'full' | 'slim';
  onSelectPrice?: (price: number) => void;
}

export const OrderBookPanel: React.FC<OrderBookPanelProps> = ({
  symbol,
  midPrice,
  isStock = false,
  variant = 'full',
  onSelectPrice,
}) => {
  const [bids, setBids] = useState<DepthLevel[]>([]);
  const [asks, setAsks] = useState<DepthLevel[]>([]);
  const [source, setSource] = useState<string>('loading');
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const syntheticPriceCents = isStock || symbol === 'AGW' ? Math.round(midPrice * 100) : 0;

  const loadBook = useCallback(async () => {
    if (isStock || symbol === 'AGW') {
      const px = syntheticPriceCents > 0 ? syntheticPriceCents / 100 : 100;
      const step = Math.max(0.01, px * 0.0005);
      setBids(
        Array.from({ length: 8 }, (_, idx) => ({
          price: Number((px - step * (idx + 1)).toFixed(2)),
          size: Number(((8 - idx) * 14.5).toFixed(2)),
        }))
      );
      setAsks(
        Array.from({ length: 8 }, (_, idx) => ({
          price: Number((px + step * (idx + 1)).toFixed(2)),
          size: Number(((8 - idx) * 13.8).toFixed(2)),
        }))
      );
      setSource(symbol === 'AGW' ? 'app-assigned-depth' : 'simulated-depth');
      setFetchedAt(new Date().toISOString());
      return;
    }

    setLoading(true);
    try {
      const resp = await fetch(`/api/crypto/orderbook/${encodeURIComponent(symbol)}`);
      if (resp.ok) {
        const json = (await resp.json()) as {
          bids?: DepthLevel[];
          asks?: DepthLevel[];
          source?: string;
          fetchedAt?: string;
        };
        if (Array.isArray(json.bids) && Array.isArray(json.asks)) {
          setBids(json.bids);
          setAsks(json.asks);
          setSource(json.source || 'simulated-depth');
          setFetchedAt(json.fetchedAt || new Date().toISOString());
        }
      }
    } catch {
      // Keep last known book or fallback ladder
    } finally {
      setLoading(false);
    }
  }, [symbol, isStock, syntheticPriceCents]);

  useEffect(() => {
    void loadBook();
  }, [loadBook]);

  const bestBid = bids[0]?.price ?? midPrice;
  const bestAsk = asks[0]?.price ?? midPrice;
  const spreadUsd = Math.max(0, bestAsk - bestBid);
  const spreadBps = bestBid > 0 ? (spreadUsd / bestBid) * 10_000 : 0;
  const maxSize = Math.max(
    0.0001,
    ...bids.map((b) => b.size),
    ...asks.map((a) => a.size)
  );
  const decimals = symbol === 'USDC' ? 4 : 2;

  if (variant === 'slim') {
    const slimBids = bids.slice(0, 4);
    const slimAsks = asks.slice(0, 4);
    return (
      <div className="glass-subpanel rounded-xl p-3 space-y-2 text-[11px] font-mono tabular-nums">
        <div className="flex flex-wrap items-center justify-between gap-2 font-sans">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
            <Layers className="h-3.5 w-3.5 text-teal-500" />
            <span>Live Order Book Depth Strip ({symbol})</span>
          </div>
          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
            {source === 'coinbase-l2' ? 'Coinbase L2' : source === 'app-assigned-depth' ? 'App-assigned' : 'Simulated'} · Spread {spreadBps.toFixed(1)} bps
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <div className="flex justify-between text-[10px] font-sans text-emerald-700 dark:text-emerald-400">
              <span>Bids</span>
              <span>Size</span>
            </div>
            {slimBids.map((lvl, idx) => {
              const pct = Math.min(100, (lvl.size / maxSize) * 100);
              return (
                <button
                  key={`sb-${idx}`}
                  type="button"
                  onClick={() => onSelectPrice?.(lvl.price)}
                  className="relative flex w-full items-center justify-between rounded px-1.5 py-0.5 hover:bg-emerald-500/15 transition-colors"
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 right-0 rounded bg-emerald-500/15"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-emerald-600 dark:text-emerald-400 font-semibold">
                    ${lvl.price.toFixed(decimals)}
                  </span>
                  <span className="relative text-slate-600 dark:text-slate-300">
                    {lvl.size.toFixed(2)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[10px] font-sans text-rose-600 dark:text-rose-400">
              <span>Asks</span>
              <span>Size</span>
            </div>
            {slimAsks.map((lvl, idx) => {
              const pct = Math.min(100, (lvl.size / maxSize) * 100);
              return (
                <button
                  key={`sa-${idx}`}
                  type="button"
                  onClick={() => onSelectPrice?.(lvl.price)}
                  className="relative flex w-full items-center justify-between rounded px-1.5 py-0.5 hover:bg-rose-500/15 transition-colors"
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 right-0 rounded bg-rose-500/15"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative text-rose-600 dark:text-rose-400 font-semibold">
                    ${lvl.price.toFixed(decimals)}
                  </span>
                  <span className="relative text-slate-600 dark:text-slate-300">
                    {lvl.size.toFixed(2)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <section className="glass-panel rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-3.5 dark:border-slate-800/80">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-sky-500" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Order Book &amp; Market Depth ({symbol})
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {source === 'coinbase-l2'
                ? 'Live Coinbase L2 Depth'
                : source === 'app-assigned-depth'
                  ? 'App-assigned depth (pegged to ETH)'
                  : 'Simulated depth around live quote'}{' '}
              {fetchedAt ? `· ${new Date(fetchedAt).toLocaleTimeString('en-US', { hour12: false })}` : ''}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            Spread: ${spreadUsd.toFixed(decimals)} ({spreadBps.toFixed(1)} bps)
          </span>
          {!isStock && (
            <button
              type="button"
              onClick={() => void loadBook()}
              disabled={loading}
              aria-label="Refresh order book"
              className="rounded-md border border-slate-300 bg-white/80 p-1.5 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/60 dark:divide-slate-800/70 text-xs font-mono tabular-nums">
        {/* Bids */}
        <div className="p-4 space-y-1.5">
          <div className="flex justify-between text-[11px] font-sans font-semibold text-emerald-700 dark:text-emerald-400 pb-1">
            <span>Bid Price (USD)</span>
            <span>Size ({symbol})</span>
          </div>
          {bids.map((lvl, idx) => {
            const pct = Math.min(100, (lvl.size / maxSize) * 100);
            return (
              <button
                key={`bid-${idx}`}
                type="button"
                onClick={() => onSelectPrice?.(lvl.price)}
                className="relative flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-emerald-500/10 transition-colors"
              >
                <span
                  className="pointer-events-none absolute inset-y-0 right-0 rounded bg-emerald-500/15"
                  style={{ width: `${pct}%` }}
                />
                <span className="relative font-semibold text-emerald-700 dark:text-emerald-400">
                  ${lvl.price.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}
                </span>
                <span className="relative text-slate-700 dark:text-slate-300">
                  {lvl.size.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                </span>
              </button>
            );
          })}
        </div>

        {/* Asks */}
        <div className="p-4 space-y-1.5">
          <div className="flex justify-between text-[11px] font-sans font-semibold text-rose-600 dark:text-rose-400 pb-1">
            <span>Ask Price (USD)</span>
            <span>Size ({symbol})</span>
          </div>
          {asks.map((lvl, idx) => {
            const pct = Math.min(100, (lvl.size / maxSize) * 100);
            return (
              <button
                key={`ask-${idx}`}
                type="button"
                onClick={() => onSelectPrice?.(lvl.price)}
                className="relative flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-rose-500/10 transition-colors"
              >
                <span
                  className="pointer-events-none absolute inset-y-0 right-0 rounded bg-rose-500/15"
                  style={{ width: `${pct}%` }}
                />
                <span className="relative font-semibold text-rose-600 dark:text-rose-400">
                  ${lvl.price.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}
                </span>
                <span className="relative text-slate-700 dark:text-slate-300">
                  {lvl.size.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};
