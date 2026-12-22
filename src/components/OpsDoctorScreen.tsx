import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  FileSearch,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Undo2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import {
  AppDoctorState,
  DoctorScreenStatus,
} from '../engine/appDoctorEngine';
import { StreamStatus } from '../services/marketDataStream';
import { TradingBotsState, checkLiveTradingTripleGate } from '../engine/tradingBotsEngine';
import {
  ServerKeysStatus,
  UNCHECKED_SERVER_KEYS,
  fetchServerKeysStatus,
} from '../services/serverKeysStatus';

interface OpsDoctorScreenProps {
  doctorState: AppDoctorState;
  screenStatuses: DoctorScreenStatus[];
  marketSource: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
  streamEnabled: boolean;
  streamStatus: StreamStatus;
  lastTickAt: string | null;
  walletAddress: string | null;
  botsState: TradingBotsState;
  runningAudit: boolean;
  onRunFullAudit: () => void;
  onUndoFix: (fixId: string) => void;
  onResolveOwnerNeed: (needId: string, note: string) => void;
  onClearResolved: () => void;
}

export const OpsDoctorScreen: React.FC<OpsDoctorScreenProps> = ({
  doctorState,
  screenStatuses,
  marketSource,
  streamEnabled,
  streamStatus,
  lastTickAt,
  walletAddress,
  botsState,
  runningAudit,
  onRunFullAudit,
  onUndoFix,
  onResolveOwnerNeed,
  onClearResolved,
}) => {
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [serverKeys, setServerKeys] = useState<ServerKeysStatus>(UNCHECKED_SERVER_KEYS);

  useEffect(() => {
    fetchServerKeysStatus()
      .then(setServerKeys)
      .catch(() => setServerKeys({ ...UNCHECKED_SERVER_KEYS, checked: true }));
  }, []);

  const priceLive = marketSource !== 'offline-reference' || streamStatus === 'open';
  const enabledBotsCount =
    botsState.signalBots.filter((b) => b.enabled).length + (botsState.arbitrageBot.enabled ? 1 : 0);
  const gate = checkLiveTradingTripleGate({
    walletConnected: Boolean(walletAddress),
    secretsConfigured: serverKeys.tradingKeysConfigured,
    secretsDetail: serverKeys.detail,
    ownerLiveSwitch: botsState.ownerLiveSwitch,
  });

  const codeAudit = doctorState.codeAudit;
  const openNeeds = doctorState.needsOwner.filter((n) => !n.resolved).length;

  return (
    <div className="space-y-6">
      {/* Safety Guardrails Banner */}
      <div className="glass-panel rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 border-sky-500/30">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400 border border-sky-400/20">
            <Stethoscope className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                Self-Healing Ops AI &amp; App Doctor
              </h2>
              <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                {openNeeds === 0 ? 'All clear' : `${openNeeds} waiting on you`}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
              Monitors live price sync, feed connectivity, codebase hygiene, and screen numbers in plain English.
              <strong> Strictly guarded:</strong> never places or cancels trades, never changes your live-trading lock, never moves real money, and never deletes data or sole file copies. Every automated fix is reversible with Undo.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={runningAudit}
            onClick={onRunFullAudit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${runningAudit ? 'animate-spin' : ''}`} />
            {runningAudit ? 'Running Health Check...' : 'Run Full Audit Now'}
          </button>
          {(doctorState.issues.length > 0 || doctorState.fixesLog.length > 0) && (
            <button
              type="button"
              onClick={onClearResolved}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white/80 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear Resolved
            </button>
          )}
        </div>
      </div>

      {/* Plain-Word Telemetry Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Price Feed</span>
            <Activity className="h-4 w-4 text-sky-500" />
          </div>
          <div className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
            {priceLive && <span className="live-glow-dot" aria-hidden="true" />}
            <span>{priceLive ? 'Live' : 'Offline Cache'}</span>
          </div>
          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Stream: {streamEnabled ? streamStatus : 'Paused'} · {lastTickAt || 'Waiting tick'}
          </div>
        </div>

        <div className="glass-panel rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Wallet Connection</span>
            <Wallet className="h-4 w-4 text-sky-500" />
          </div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100">
            {walletAddress ? 'Connected' : 'No wallet connected'}
          </div>
          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {walletAddress || 'Simulated Demo Ledger only'}
          </div>
        </div>

        <div className="glass-panel rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Bot State</span>
            <Bot className="h-4 w-4 text-sky-500" />
          </div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100">
            {enabledBotsCount > 0 ? `${enabledBotsCount} On` : 'All Off'} ·{' '}
            <span className={gate.liveAllowed ? 'text-rose-500' : 'text-sky-500'}>
              {botsState.ownerLiveSwitch && walletAddress ? 'Live Armed' : 'Paper Locked'}
            </span>
          </div>
          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            App Doctor never modifies bot gates
          </div>
        </div>

        <div className="glass-panel rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Duplicate Code Audit</span>
            <FileSearch className="h-4 w-4 text-sky-500" />
          </div>
          <div className="text-base font-bold text-slate-900 dark:text-slate-100">
            {codeAudit
              ? codeAudit.cleanArchitecture
                ? '0 Duplicates'
                : `${codeAudit.exactDuplicates.length + codeAudit.nameCollisions.length} Group(s)`
              : 'Pending Scan'}
          </div>
          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {codeAudit
              ? `${codeAudit.componentsCount} components · ${codeAudit.enginesCount} engines · ${codeAudit.servicesCount} services`
              : 'Scans src/ files cleanly'}
          </div>
        </div>
      </section>

      {/* Module & Screen Health Table */}
      <section className="glass-panel rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-3.5 dark:border-slate-800/80">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Screen &amp; Subsystem Health Check
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Every module is checked for live data alignment, label honesty, and clean numbers.
            </p>
          </div>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {doctorState.lastAuditAt
              ? `Last audit: ${new Date(doctorState.lastAuditAt).toLocaleTimeString('en-US', { hour12: false })}`
              : 'Auto-auditing active'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200/70 bg-slate-50/70 text-slate-500 dark:border-slate-800/80 dark:bg-slate-950/50 dark:text-slate-400">
              <tr>
                <th className="px-5 py-2.5 font-medium">Module / Screen</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-5 py-2.5 font-medium">Plain-Language Check</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
              {screenStatuses.map((row) => (
                <tr key={row.id}>
                  <td className="px-5 py-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {row.name}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {row.status === 'Working' ? (
                      <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Working
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Needs attention
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-slate-600 dark:text-slate-300">
                    {row.reason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Three Separate Newest-First Lists: Issues Found | Fixes Applied (Undo) | Needs You */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* 1. Issues Found */}
        <div className="glass-panel rounded-xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/70 px-5 py-3.5 dark:border-slate-800/80">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Issues Found ({doctorState.issues.length})
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">Newest first</span>
          </div>
          {doctorState.issues.length === 0 ? (
            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
              No inconsistencies or broken feeds found. Run an audit anytime to cross-check every ticket and feed.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70 max-h-96 overflow-y-auto">
              {doctorState.issues.map((issue) => (
                <div key={issue.id} className="p-4 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {issue.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {issue.timestamp}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {issue.aiSentence}
                  </p>
                  <div className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                    {issue.resolved ? 'Status: Auto-fixed' : 'Status: Open'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 2. Fixes Applied (With Working Undo) */}
        <div className="glass-panel rounded-xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/70 px-5 py-3.5 dark:border-slate-800/80">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Fixes Applied ({doctorState.fixesLog.length})
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">Reversible</span>
          </div>
          {doctorState.fixesLog.length === 0 ? (
            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
              No self-healing patches needed yet. Any automatic number sync or feed retry appears here with before/after records and an Undo button.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70 max-h-96 overflow-y-auto">
              {doctorState.fixesLog.map((fix) => (
                <div key={fix.id} className="p-4 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {fix.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {fix.timestamp}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {fix.aiSentence}
                  </p>
                  <div className="glass-subpanel rounded-md p-2 font-mono text-[11px] space-y-0.5 tabular-nums">
                    <div className="text-slate-500 dark:text-slate-400">Before: {fix.beforeLabel}</div>
                    <div className="text-emerald-700 dark:text-emerald-400">After: {fix.afterLabel}</div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {fix.undone ? 'Reverted via Undo' : 'Applied'}
                    </span>
                    <button
                      type="button"
                      disabled={fix.undone}
                      onClick={() => onUndoFix(fix.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      <Undo2 className="h-3 w-3" />
                      {fix.undone ? 'Undone' : 'Undo'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 3. Needs You (Owner Decisions / Escalations) */}
        <div className="glass-panel rounded-xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/70 px-5 py-3.5 dark:border-slate-800/80">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-sky-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Needs You ({openNeeds})
              </h3>
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">Owner decisions</span>
          </div>
          {doctorState.needsOwner.length === 0 ? (
            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
              Nothing needs your approval right now. Any uncertain issue, security setting, or offline dependency appears here cleanly.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70 max-h-96 overflow-y-auto">
              {doctorState.needsOwner.map((item) => (
                <div key={item.id} className="p-4 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {item.timestamp}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {item.aiSentence}
                  </p>
                  {item.resolved ? (
                    <div className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                      Resolved: {item.resolutionNote || 'Acknowledged by owner'}
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Decision note (optional)"
                        value={decisionNotes[item.id] || ''}
                        onChange={(e) =>
                          setDecisionNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onResolveOwnerNeed(item.id, decisionNotes[item.id] || 'Approved by owner')
                        }
                        className="rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500 whitespace-nowrap"
                      >
                        Mark Decided
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
