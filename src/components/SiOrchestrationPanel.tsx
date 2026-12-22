import { useCallback, useEffect, useState } from 'react';
import type { AlphaUser } from '../lib/alphaAuth';

interface SiAgentInfo {
  id: string;
  name: string;
  role: string;
}

interface SiStatus {
  ok: boolean;
  mode: string;
  killSwitchOn: boolean;
  brain: { configured: boolean; model: string; error?: string };
  keyRoles: Record<string, string>;
  keysConfigured: Record<string, boolean>;
  agents: SiAgentInfo[];
  guardrails: string[];
  recentAudit: Array<{
    runId: string;
    at: string;
    agent: string;
    actor: string;
    outcome: string;
    taskPreview: string;
  }>;
}

async function siFetch(path: string, init?: RequestInit): Promise<any> {
  const resp = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data?.ok === false) {
    throw new Error(data?.error || `Request failed (${resp.status})`);
  }
  return data;
}

/**
 * SI Agent Orchestration panel — owner session only.
 * No secret keys are ever typed or shown here; control keys stay server-side
 * in Render Dashboard > alpha-genesis-env Environment Group.
 */
export function SiOrchestrationPanel({
  alphaUser,
  onOpenAccount,
}: {
  alphaUser: AlphaUser | null;
  onOpenAccount: () => void;
}) {
  const [status, setStatus] = useState<SiStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agent, setAgent] = useState<string>('market');
  const [task, setTask] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<any | null>(null);

  const isOwner = alphaUser?.role === 'owner';

  const refresh = useCallback(async () => {
    if (!isOwner) return;
    try {
      setStatus(await siFetch('/api/agents/status'));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load SI status.');
    }
  }, [isOwner]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!alphaUser) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60">
        <h2 className="text-lg font-bold">SI Agent Orchestration</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          The SI agents are controlled by the owner. Sign in with your Alpha Genesis owner account
          to command them — no secret keys are typed in the browser.
        </p>
        <button
          type="button"
          onClick={onOpenAccount}
          className="mt-4 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white"
        >
          Create account / Sign in
        </button>
      </div>
    );
  }

  if (!isOwner) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60">
        <h2 className="text-lg font-bold">SI Agent Orchestration</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          Signed in as {alphaUser.email}. Agent orchestration is owner-only (Travis Bartlett,
          Owner / RootOwner / EmergencyGuardian). You can still chat with the Alpha AI Brain.
        </p>
      </div>
    );
  }

  const runAgent = async () => {
    if (!task.trim() || running) return;
    setRunning(true);
    setResult(null);
    setError(null);
    try {
      const data = await siFetch('/api/agents/run', {
        method: 'POST',
        body: JSON.stringify({ agent, task: task.trim(), context: { source: 'SI panel', mode: 'paper' } }),
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent run failed.');
    } finally {
      setRunning(false);
      void refresh();
    }
  };

  const toggleKillSwitch = async () => {
    if (!status) return;
    try {
      await siFetch('/api/agents/kill-switch', {
        method: 'POST',
        body: JSON.stringify({ enabled: !status.killSwitchOn }),
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kill switch toggle failed.');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">SI Agent Orchestration</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Owner: Travis Bartlett · Mode: paper / propose-only — agents never execute live
              trades or transfers. You approve everything.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void toggleKillSwitch()}
            className={`rounded-lg px-4 py-2 text-sm font-semibold text-white ${
              status?.killSwitchOn ? 'bg-emerald-600' : 'bg-red-600'
            }`}
          >
            {status?.killSwitchOn ? 'Kill switch ON — turn off' : 'Kill switch: stop all agents'}
          </button>
        </div>

        {error && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {error}
          </p>
        )}

        {status && (
          <>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries(status.keyRoles).map(([name, role]) => (
                <div
                  key={name}
                  className="rounded-xl border border-slate-200 p-3 dark:border-slate-800"
                >
                  <p className="font-mono text-xs font-bold">{name}</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{role}</p>
                </div>
              ))}
            </div>
            <p className="mt-3 text-sm">
              Brain:{' '}
              {status.brain.configured ? (
                <span className="font-semibold text-emerald-600">
                  configured ({status.brain.model})
                </span>
              ) : (
                <span className="font-semibold text-amber-600">
                  waiting for ALPHA_AI_API_KEY in Render alpha-genesis-env
                </span>
              )}
            </p>
            <ul className="mt-2 list-disc pl-5 text-xs text-slate-500 dark:text-slate-400">
              {status.guardrails.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60">
        <h3 className="font-bold">Run an agent (proposal only)</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {(status?.agents ?? []).map((a) => (
            <button
              key={a.id}
              type="button"
              title={a.role}
              onClick={() => setAgent(a.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                agent === a.id
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              {a.name}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          {status?.agents.find((a) => a.id === agent)?.role}
        </p>
        <textarea
          value={task}
          onChange={(e) => setTask(e.target.value)}
          rows={3}
          maxLength={4000}
          placeholder="Task for the agent, e.g. Review today's market context and propose a paper intent with risks."
          className="mt-3 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
        />
        <button
          type="button"
          disabled={running || !task.trim() || Boolean(status?.killSwitchOn)}
          onClick={() => void runAgent()}
          className="mt-3 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {running ? 'Agent thinking…' : status?.killSwitchOn ? 'Blocked by kill switch' : 'Run agent'}
        </button>

        {result?.proposal && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-sm dark:border-emerald-900 dark:bg-emerald-950/30">
            <p className="font-bold">
              {result.agentName} proposal — NOT executed. Owner approval required.
            </p>
            {result.proposal.summary && <p className="mt-2">{result.proposal.summary}</p>}
            {result.proposal.proposal && (
              <p className="mt-2 whitespace-pre-wrap">{result.proposal.proposal}</p>
            )}
            {Array.isArray(result.proposal.risks) && result.proposal.risks.length > 0 && (
              <>
                <p className="mt-2 font-semibold">Risks</p>
                <ul className="list-disc pl-5">
                  {result.proposal.risks.map((r: string) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </>
            )}
            {Array.isArray(result.proposal.nextSteps) && result.proposal.nextSteps.length > 0 && (
              <>
                <p className="mt-2 font-semibold">Next steps</p>
                <ul className="list-disc pl-5">
                  {result.proposal.nextSteps.map((s: string) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-2 text-xs text-slate-500">
              Model: {result.model} · Run: {result.runId}
            </p>
          </div>
        )}
      </div>

      {status && status.recentAudit.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white/80 p-6 dark:border-slate-800 dark:bg-slate-900/60">
          <h3 className="font-bold">Recent agent audit</h3>
          <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
            {status.recentAudit.map((a) => (
              <li key={a.runId}>
                {new Date(a.at).toLocaleString()} · {a.agent} · {a.outcome} · {a.actor} —{' '}
                {a.taskPreview}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
