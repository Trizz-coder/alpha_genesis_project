import React, { useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert, Wallet, Bot } from 'lucide-react';
import { StreamStatus } from '../services/marketDataStream';
import {
  ServerKeysStatus,
  UNCHECKED_SERVER_KEYS,
  fetchServerKeysStatus,
} from '../services/serverKeysStatus';
import { apiRequest } from '../services/apiRequest';
import { TradingBotsState, checkLiveTradingTripleGate } from '../engine/tradingBotsEngine';

export interface AppErrorLogEntry {
  id: string;
  timestamp: string;
  source: string;
  message: string;
}

interface DiagnosticsScreenProps {
  marketSource: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
  streamEnabled: boolean;
  streamStatus: StreamStatus;
  lastTickAt: string | null;
  walletAddress: string | null;
  chainId: string | null;
  botsState: TradingBotsState;
  stocksStatus: { liveCount: number; totalCount: number; lastFetchedAt: string | null; error: string | null };
  errors: AppErrorLogEntry[];
  onClearErrors: () => void;
  onRefreshFeeds: () => void;
}

export const DiagnosticsScreen: React.FC<DiagnosticsScreenProps> = ({
  marketSource,
  streamEnabled,
  streamStatus,
  lastTickAt,
  walletAddress,
  chainId,
  botsState,
  stocksStatus,
  errors,
  onClearErrors,
  onRefreshFeeds,
}) => {
  const [serverKeys, setServerKeys] = useState<ServerKeysStatus>(UNCHECKED_SERVER_KEYS);
  const [serverHealthy, setServerHealthy] = useState<boolean | null>(null);

  const checkSeqRef = useRef(0);
  const checkInFlightRef = useRef(false);
  const checkServer = async () => {
    // No overlapping checks + sequence guard: a slow check started
    // during a Render wake-up must not resolve after a newer healthy
    // check and flip the UI back to waking/unreachable while the API
    // is fine. Short timeout/backoff so a check finishes well inside
    // the 30s interval.
    if (checkInFlightRef.current) return;
    checkInFlightRef.current = true;
    const seq = ++checkSeqRef.current;
    const opts = { timeoutMs: 12_000, wakeUpDelaysMs: [2000, 4000] };
    try {
      const [health, keys] = await Promise.all([
        apiRequest<{ ok?: boolean }>('/api/health', opts).catch(() => null),
        fetchServerKeysStatus(opts).catch(() => null),
      ]);
      if (seq !== checkSeqRef.current) return;
      // Either endpoint answering proves the backend is reachable.
      setServerHealthy(Boolean(health?.ok) || Boolean(keys?.checked));
      if (keys) {
        setServerKeys(keys);
      }
    } catch {
      if (seq === checkSeqRef.current) setServerHealthy(false);
    } finally {
      checkInFlightRef.current = false;
    }
  };

  useEffect(() => {
    void checkServer();
    const t = setInterval(() => void checkServer(), 30000);
    return () => clearInterval(t);
  }, []);

  const priceFeedLive = marketSource !== 'offline-reference' || streamStatus === 'open';
  const enabledBotsCount =
    botsState.signalBots.filter((b) => b.enabled).length + (botsState.arbitrageBot.enabled ? 1 : 0);
  const gate = checkLiveTradingTripleGate({
    walletConnected: Boolean(walletAddress),
    secretsConfigured: serverKeys.tradingKeysConfigured,
    secretsDetail: serverKeys.detail,
    ownerLiveSwitch: botsState.ownerLiveSwitch,
  });

  return (
    <div className="space-y-6">
      {/* Mandatory Honest Status Banner */}
      <div className="glass-panel rounded-xl border-amber-500/35 p-4 text-xs text-amber-950 dark:text-amber-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <div className="font-semibold text-sm">
              Live prices, simulated holdings — demo balances until a real wallet is connected.
            </div>
            <p className="mt-0.5 text-xs opacity-85">
              All price feeds, wallet links, bot locks, and runtime errors are surfaced here directly without hiding failures.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            onRefreshFeeds();
            void checkServer();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-white/80 px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100 dark:bg-slate-900/80 dark:text-amber-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[38px]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Re-check Status
        </button>
      </div>

      {/* Plain-Language Health Checks */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Price Feed */}
        <div className="glass-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Crypto Price Feed</span>
            <Activity className="h-4 w-4 text-sky-500" />
          </div>
          <div
            className={`flex items-center gap-2 text-base font-bold ${
              priceFeedLive ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {priceFeedLive && <span className="live-glow-dot" aria-hidden="true" />}
            <span>{priceFeedLive ? 'Live' : 'Offline (Cached)'}</span>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-0.5 font-mono tabular-nums">
            <div>Source: {marketSource === 'coingecko-live' ? 'CoinGecko Live' : marketSource === 'coinbase-live' ? 'Coinbase Live' : 'Offline Cache'}</div>
            <div>Stream: {streamEnabled ? streamStatus : 'Paused'}</div>
            <div>Last tick: {lastTickAt || 'No ticks yet'}</div>
          </div>
        </div>

        {/* Wallet Connection */}
        <div className="glass-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Wallet Connection</span>
            <Wallet className="h-4 w-4 text-sky-700 dark:text-sky-400" />
          </div>
          <div
            className={`text-base font-bold ${
              walletAddress ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-200'
            }`}
          >
            {walletAddress ? 'Wallet Connected' : 'No wallet connected'}
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-0.5 font-mono">
            <div className="truncate">{walletAddress || 'Simulated Demo Ledger active'}</div>
            <div>Chain: {chainId || 'None'}</div>
            <div>Holdings label: Demo balance</div>
          </div>
        </div>

        {/* Bot State */}
        <div className="glass-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Trading Bot State</span>
            <Bot className="h-4 w-4 text-sky-700 dark:text-sky-400" />
          </div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100">
            {enabledBotsCount > 0 ? `${enabledBotsCount} Active` : 'All Off'} ·{' '}
            <span className={gate.liveAllowed ? 'text-rose-600 dark:text-rose-400' : 'text-sky-700 dark:text-sky-400'}>
              {gate.liveAllowed ? 'Live' : 'Paper'}
            </span>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-0.5 font-mono tabular-nums">
            <div>Signal bots on: {botsState.signalBots.filter((b) => b.enabled).length}/3</div>
            <div>Arbitrage scanner: {botsState.arbitrageBot.enabled ? 'On' : 'Off'}</div>
            <div>Paper trades logged: {botsState.tradeHistory.length}</div>
          </div>
        </div>

        {/* Stocks & AI Backend */}
        <div className="glass-panel rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Stocks &amp; AI Backend</span>
            {serverHealthy ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            )}
          </div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100">
            Stocks: {stocksStatus.liveCount}/{stocksStatus.totalCount} quotes (Yahoo delayed)
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-0.5 font-mono">
            <div>Backend API: {serverHealthy === null ? 'Checking...' : serverHealthy ? 'Reachable' : 'Waking up / unreachable — rechecking'}</div>
            <div>
              Server trading keys (Gate 2):{' '}
              {!serverKeys.checked
                ? 'Checking...'
                : serverKeys.tradingKeysConfigured
                  ? 'ALPHA_SECRET_KEY + OWNER_API_TOKEN present in Render env group'
                  : 'Missing in Render env group'}
            </div>
            <div>
              Alpha AI Brain Key (AI only):{' '}
              {!serverKeys.checked
                ? 'Checking...'
                : serverKeys.alphaAiApiKeyConfigured
                  ? 'Configured in Render env group'
                  : 'Missing in Render env group'}
            </div>
            <div>
              Alpha Genesis Zone:{' '}
              {!serverKeys.checked
                ? 'Checking...'
                : serverKeys.zone
                  ? serverKeys.zone.summary
                  : 'Status unknown — server did not report zone config (not the same as unset)'}
            </div>
            <div>Stocks check: {stocksStatus.lastFetchedAt ? new Date(stocksStatus.lastFetchedAt).toLocaleTimeString('en-US', { hour12: false }) : 'Pending'}</div>
          </div>
        </div>
      </section>

      {/* Honest Error Log */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Runtime &amp; Feed Error Log ({errors.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Any upstream API timeout, missing secret key, or order rejection appears here in plain language.
            </p>
          </div>
          {errors.length > 0 && (
            <button
              type="button"
              onClick={onClearErrors}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              Clear Log
            </button>
          )}
        </div>

        {errors.length === 0 ? (
          <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
            No feed, AI, or network errors recorded in this session yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {errors.map((err) => (
              <div key={err.id} className="px-5 py-3 text-xs flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="font-semibold text-rose-700 dark:text-rose-400">{err.source}</div>
                  <div className="text-slate-700 dark:text-slate-300">{err.message}</div>
                </div>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {err.timestamp}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
