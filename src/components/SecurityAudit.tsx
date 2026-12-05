import React from 'react';
import { Code2, Play, ShieldAlert } from 'lucide-react';
import { AUDIT_FINDINGS, AuditFinding } from '../contract/source';

interface SecurityAuditProps {
  onRunScenario: (key: NonNullable<AuditFinding['scenarioKey']>) => void;
  onInspectLines: (lineStart: number, lineEnd: number) => void;
}

export const SecurityAudit: React.FC<SecurityAuditProps> = ({
  onRunScenario,
  onInspectLines,
}) => {
  const severityStyle = (sev: AuditFinding['severity']) => {
    switch (sev) {
      case 'High':
        return 'text-red-700 dark:text-red-400';
      case 'Medium':
        return 'text-amber-700 dark:text-amber-400';
      case 'Low':
        return 'text-sky-700 dark:text-sky-400';
      default:
        return 'text-slate-600 dark:text-slate-400';
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              AlphaGenesisWrapper.sol Security &amp; Invariant Review
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Static and behavioral findings derived directly from the Solidity implementation. Run any scenario below to execute the exact transaction sequence in the live EVM sandbox and inspect the resulting state or revert.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            <span>High: 1</span>
            <span aria-hidden="true">·</span>
            <span>Medium: 1</span>
            <span aria-hidden="true">·</span>
            <span>Low: 1</span>
            <span aria-hidden="true">·</span>
            <span>Info: 1</span>
          </div>
        </div>
      </div>

      <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        {AUDIT_FINDINGS.map((finding) => (
          <div key={finding.id} className="p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs">
                  <span className={`inline-flex items-center gap-1 font-semibold ${severityStyle(finding.severity)}`}>
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {finding.severity}
                  </span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">{finding.id}</span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">{finding.lines}</span>
                </div>
                <h3 className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {finding.title}
                </h3>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onInspectLines(finding.lineStart, finding.lineEnd)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  View Source
                </button>
                {finding.scenarioKey && finding.scenarioLabel && (
                  <button
                    type="button"
                    onClick={() => onRunScenario(finding.scenarioKey!)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 whitespace-nowrap shrink-0"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {finding.scenarioLabel}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs leading-relaxed">
              <div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">Mechanism</div>
                <p className="mt-1 text-slate-600 dark:text-slate-400">{finding.summary}</p>
              </div>
              <div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">Impact</div>
                <p className="mt-1 text-slate-600 dark:text-slate-400">{finding.impact}</p>
              </div>
              <div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">Mitigation</div>
                <p className="mt-1 text-slate-600 dark:text-slate-400">{finding.recommendation}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
