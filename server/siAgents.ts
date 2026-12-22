// SI agent orchestration — Alpha Genesis (Travis Bartlett / Northwave Automation)
//
// Key roles (values live ONLY in Render Dashboard > alpha-genesis-env):
//   ALPHA_SECRET_KEY           orchestration key (server-to-server control header)
//   OWNER_API_TOKEN            owner control key (server-to-server control header)
//   VITE_ALPHA_PUBLISHABLE_KEY public app ID only — NEVER grants control
//   ALPHA_AI_API_KEY           brain for agent routes (Alpha AI Brain, server-only)
//
// Agents PROPOSE only. They never execute live trades, transfers, or cash-outs.
// Paper mode + owner approval + kill switch always apply.

import crypto from 'crypto';
import type express from 'express';

export interface SiSession {
  sub: string;
  email: string;
  role: 'owner' | 'user';
}

export interface SiAgentDeps {
  sessionFromRequest: (req: express.Request) => SiSession | null;
  brainConfigured: () => boolean;
  brainModel: () => string;
  persona: () => string;
  sevenAlgorithmsContext: string;
  chatCompletion: (params: {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    temperature?: number;
  }) => Promise<{ text: string; model: string }>;
}

export const SI_AGENTS = [
  {
    id: 'market',
    name: 'Market Agent',
    role: 'Reads market context and explains what is moving and why. Delayed data must be labeled delayed.',
    prompt:
      'You are the Market Agent. Summarize market conditions from the supplied context only. Label delayed/indicative data as delayed, never as real-time. Do not invent prices.',
  },
  {
    id: 'trading',
    name: 'Trading Agent (Paper)',
    role: 'Applies the Seven Algorithms and proposes a paper-mode intent (BUY/SELL/HOLD). Never executes.',
    prompt:
      'You are the Trading Agent, PAPER MODE ONLY. Apply the Seven Algorithms, classify the regime, and propose a netted intent (BUY/SELL/HOLD) with rationale and risk notes. This is a proposal for the owner to approve or reject; nothing executes. Never guarantee profit.',
  },
  {
    id: 'risk',
    name: 'Risk / Guardian Agent',
    role: 'Checks guardrails: kill switch, caps, demo-vs-live separation, owner gates. Can recommend blocking.',
    prompt:
      'You are the Risk / Guardian Agent for Travis Bartlett (Owner / RootOwner / EmergencyGuardian). Audit the supplied context against guardrails: paper default, owner live switch, caps, kill switch, demo vs live money separation, honest labels. Recommend allow / block / owner-review with reasons.',
  },
  {
    id: 'ops',
    name: 'Ops Agent',
    role: 'Diagnostics and app health: keys configured (booleans only), feeds, deploy status, next fixes.',
    prompt:
      'You are the Ops Agent. Diagnose app health from the supplied context. Refer to secrets by NAME only (configured or not), never values. Give concrete next steps, separating Travis-only steps from code fixes.',
  },
  {
    id: 'research',
    name: 'Research Agent',
    role: 'News/research synthesis with sources and uncertainty stated plainly.',
    prompt:
      'You are the Research Agent. Synthesize the supplied context/news, cite what came from where when given, state uncertainty, and separate fact from speculation. No financial advice, no guaranteed outcomes.',
  },
] as const;

export type SiAgentId = (typeof SI_AGENTS)[number]['id'];

const SECRETS_LOCATION = 'Render Dashboard > alpha-genesis-env Environment Group';

// Kill switch: env can force it on at boot; owner can toggle at runtime.
// Runtime state is in-memory (resets on redeploy to the env default).
let killSwitchOn = /^(1|true|yes|on)$/i.test(process.env.SI_KILL_SWITCH?.trim() || '');

export function siKillSwitchOn(): boolean {
  return killSwitchOn;
}

interface AuditEntry {
  runId: string;
  at: string;
  agent: string;
  actor: string;
  auth: string;
  outcome: 'proposed' | 'blocked_kill_switch' | 'brain_not_configured' | 'error' | 'kill_switch_toggled';
  taskPreview: string;
}
const auditLog: AuditEntry[] = [];
function audit(entry: AuditEntry): void {
  auditLog.unshift(entry);
  if (auditLog.length > 100) auditLog.length = 100;
}

// --- auth helpers ---
function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function headerValue(req: express.Request, name: string): string {
  const v = req.headers[name];
  return typeof v === 'string' ? v.trim() : '';
}

export interface SiAuth {
  ok: boolean;
  actor: string;
  auth: 'owner-session' | 'control-keys' | 'owner-token' | 'none';
  orchestrationKeyOk: boolean;
  ownerTokenOk: boolean;
}

function siAuth(req: express.Request, deps: SiAgentDeps): SiAuth {
  const orchestrationKeyOk = timingSafeEqualStr(
    headerValue(req, 'x-alpha-secret-key'),
    process.env.ALPHA_SECRET_KEY?.trim() || ''
  );
  const ownerTokenOk = timingSafeEqualStr(
    headerValue(req, 'x-owner-token'),
    process.env.OWNER_API_TOKEN?.trim() || ''
  );
  const session = deps.sessionFromRequest(req);
  if (session?.role === 'owner') {
    return { ok: true, actor: session.email, auth: 'owner-session', orchestrationKeyOk, ownerTokenOk };
  }
  if (orchestrationKeyOk && ownerTokenOk) {
    return { ok: true, actor: 'control-keys', auth: 'control-keys', orchestrationKeyOk, ownerTokenOk };
  }
  if (ownerTokenOk) {
    return { ok: true, actor: 'owner-token', auth: 'owner-token', orchestrationKeyOk, ownerTokenOk };
  }
  return { ok: false, actor: 'anonymous', auth: 'none', orchestrationKeyOk, ownerTokenOk };
}

// --- rate limit (in-process) ---
const runAttempts = new Map<string, { count: number; resetAt: number }>();
function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = runAttempts.get(key);
  if (!entry || entry.resetAt < now) {
    if (runAttempts.size >= 10_000) runAttempts.clear();
    runAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > max;
}

export function siKeysStatus() {
  return {
    orchestrationKeyConfigured: Boolean(process.env.ALPHA_SECRET_KEY?.trim()),
    ownerTokenConfigured: Boolean(process.env.OWNER_API_TOKEN?.trim()),
    publishableKeyConfigured: Boolean(process.env.VITE_ALPHA_PUBLISHABLE_KEY?.trim()),
    siKillSwitchOn: killSwitchOn,
  };
}

export function registerSiAgentRoutes(app: express.Express, deps: SiAgentDeps): void {
  const unauthorized = (res: express.Response) => {
    res.status(401).json({
      ok: false,
      error:
        'SI orchestration is owner/control only. Sign in as the owner, or send both control headers (X-Alpha-Secret-Key + X-Owner-Token) from a server. The publishable key never grants control. Key values live in ' +
        SECRETS_LOCATION +
        '.',
    });
  };

  app.get('/api/agents/status', (req, res) => {
    const auth = siAuth(req, deps);
    if (!auth.ok) return unauthorized(res);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      system: 'Alpha Genesis SI Agent Orchestration',
      owner: 'Travis Bartlett (Owner / RootOwner / EmergencyGuardian), Northwave Automation',
      mode: 'paper / propose-only — agents never execute live trades or transfers',
      killSwitchOn,
      brain: {
        configured: deps.brainConfigured(),
        model: deps.brainModel(),
        keyName: 'ALPHA_AI_API_KEY',
        ...(deps.brainConfigured()
          ? {}
          : { error: `Alpha AI Brain key not configured — add ALPHA_AI_API_KEY in ${SECRETS_LOCATION}.` }),
      },
      keyRoles: {
        ALPHA_SECRET_KEY: 'orchestration/control header (server-only)',
        OWNER_API_TOKEN: 'owner control header (server-only)',
        VITE_ALPHA_PUBLISHABLE_KEY: 'public app ID only — no control power',
        ALPHA_AI_API_KEY: 'brain for agent routes (server-only)',
      },
      keysConfigured: siKeysStatus(),
      agents: SI_AGENTS.map(({ id, name, role }) => ({ id, name, role })),
      guardrails: [
        'Paper trading default; live requires wallet + server keys + Travis owner switch (Gates 1-3)',
        'Agents propose; owner approves; nothing auto-executes',
        'Kill switch blocks all agent runs',
        'Demo/testnet vs live mainnet and delayed vs real-time always labeled',
        'Rate limit: 20 agent runs / 15 min per actor+IP',
      ],
      recentAudit: auditLog.slice(0, 20),
      secretsLocation: SECRETS_LOCATION,
    });
  });

  app.post('/api/agents/kill-switch', (req, res) => {
    const auth = siAuth(req, deps);
    if (!auth.ok || auth.auth === 'control-keys') {
      // Toggling the kill switch needs the owner session or owner token.
      if (!(auth.ok && (auth.auth === 'owner-session' || auth.auth === 'owner-token'))) {
        return unauthorized(res);
      }
    }
    const enabled = (req.body as { enabled?: unknown })?.enabled;
    if (typeof enabled !== 'boolean') {
      res.status(400).json({ ok: false, error: 'Send JSON { "enabled": true|false }.' });
      return;
    }
    killSwitchOn = enabled;
    audit({
      runId: crypto.randomUUID(),
      at: new Date().toISOString(),
      agent: 'orchestration',
      actor: auth.actor,
      auth: auth.auth,
      outcome: 'kill_switch_toggled',
      taskPreview: `kill switch ${enabled ? 'ON' : 'OFF'}`,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, killSwitchOn });
  });

  app.post('/api/agents/run', async (req, res) => {
    const auth = siAuth(req, deps);
    // Running an agent needs owner session OR BOTH control keys.
    if (!auth.ok || auth.auth === 'owner-token') return unauthorized(res);

    const body = (req.body ?? {}) as { agent?: unknown; task?: unknown; context?: unknown };
    const agent = SI_AGENTS.find((a) => a.id === body.agent);
    if (!agent) {
      res.status(400).json({
        ok: false,
        error: `Unknown agent. Use one of: ${SI_AGENTS.map((a) => a.id).join(', ')}.`,
      });
      return;
    }
    const task = typeof body.task === 'string' ? body.task.trim() : '';
    if (!task || task.length > 4000) {
      res.status(400).json({ ok: false, error: 'Send a non-empty "task" up to 4000 characters.' });
      return;
    }
    let contextJson = '{}';
    if (body.context !== undefined) {
      if (!body.context || typeof body.context !== 'object' || Array.isArray(body.context)) {
        res.status(400).json({ ok: false, error: '"context" must be a JSON object.' });
        return;
      }
      contextJson = JSON.stringify(body.context);
      if (contextJson.length > 65_536) {
        res.status(413).json({ ok: false, error: 'Context payload too large (max 64 KB).' });
        return;
      }
    }

    const runId = crypto.randomUUID();
    const baseAudit = {
      runId,
      at: new Date().toISOString(),
      agent: agent.id,
      actor: auth.actor,
      auth: auth.auth,
      taskPreview: task.slice(0, 160),
    };

    if (killSwitchOn) {
      audit({ ...baseAudit, outcome: 'blocked_kill_switch' });
      res.status(423).json({
        ok: false,
        runId,
        error: 'SI kill switch is ON — agent runs are blocked. Owner can turn it off in the SI panel.',
      });
      return;
    }
    if (rateLimited(`${auth.actor}:${req.ip}`, 20, 15 * 60 * 1000)) {
      res.status(429).json({ ok: false, runId, error: 'Agent run rate limit reached (20 / 15 min). Try again later.' });
      return;
    }
    if (!deps.brainConfigured()) {
      audit({ ...baseAudit, outcome: 'brain_not_configured' });
      res.status(503).json({
        ok: false,
        runId,
        error: `Alpha AI Brain key not configured — add ALPHA_AI_API_KEY in ${SECRETS_LOCATION}. Agent routes are wired and will answer once the key is in.`,
      });
      return;
    }

    try {
      const { text, model } = await deps.chatCompletion({
        temperature: 0.3,
        messages: [
          {
            role: 'system',
            content: [
              deps.persona(),
              '',
              agent.prompt,
              '',
              deps.sevenAlgorithmsContext,
              '',
              'Respond with ONLY a JSON object: {"summary": string, "proposal": string, "risks": string[], "nextSteps": string[], "confidence": "low"|"medium"|"high"}. ' +
                'The proposal is for owner approval only — state clearly that nothing has been executed.',
            ].join('\n'),
          },
          {
            role: 'user',
            content: `Task: ${task}\n\nContext JSON:\n${contextJson}`,
          },
        ],
      });
      let proposal: unknown = null;
      try {
        proposal = JSON.parse(text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
      } catch {
        proposal = { summary: text, proposal: text, risks: [], nextSteps: [], confidence: 'low' };
      }
      audit({ ...baseAudit, outcome: 'proposed' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        runId,
        agent: agent.id,
        agentName: agent.name,
        mode: 'paper / propose-only',
        executed: false,
        ownerApprovalRequired: true,
        model,
        proposal,
        at: baseAudit.at,
      });
    } catch (err) {
      audit({ ...baseAudit, outcome: 'error' });
      const statusCode =
        err && typeof err === 'object' && 'statusCode' in err && typeof (err as any).statusCode === 'number'
          ? (err as any).statusCode
          : 502;
      res.status(statusCode).json({
        ok: false,
        runId,
        error: err instanceof Error ? err.message : 'Agent run failed.',
      });
    }
  });
}
