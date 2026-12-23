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
import { getAlphaDbPool } from './alphaAuth.ts';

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
  checkAgentAllowance?: (
    req: express.Request
  ) => Promise<{ ok: boolean; error?: string; plan?: string; limit?: number | null }>;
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
  outcome: 'proposed' | 'blocked_kill_switch' | 'brain_not_configured' | 'plan_limit' | 'error' | 'kill_switch_toggled';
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
    interledgerSiKeyConfigured: Boolean(process.env.INTERLEDGER_SI_API_KEY?.trim()),
    keyVerifyRoute: '/api/v1/keys/verify',
    siKillSwitchOn: killSwitchOn,
  };
}

// --- key verification (/api/v1/keys/verify) ---
// Works from any website / React app / browser client (CORS enabled, no
// credentials). Verifies a presented key against server keys BY ROLE and
// returns only role + scopes — never key values. Audit entries record
// role/app/ip/time/outcome only, never the presented key.
interface KeyVerifyAuditEntry {
  at: string;
  role: string;
  app: string;
  ip: string;
  outcome: 'valid' | 'invalid' | 'rate_limited';
}
const keyVerifyAuditLog: KeyVerifyAuditEntry[] = [];
function keyVerifyAudit(entry: KeyVerifyAuditEntry): void {
  keyVerifyAuditLog.unshift(entry);
  if (keyVerifyAuditLog.length > 100) keyVerifyAuditLog.length = 100;
}

const KEY_ROLES: Array<{ env: string; role: string; scopes: string[] }> = [
  {
    env: 'OWNER_API_TOKEN',
    role: 'owner/control',
    scopes: ['owner:control', 'agents:run', 'agents:status', 'keys:verify', 'ai:chat'],
  },
  {
    env: 'ALPHA_SECRET_KEY',
    role: 'orchestration',
    scopes: ['orchestration', 'agents:status', 'keys:verify', 'ai:chat'],
  },
  {
    env: 'INTERLEDGER_SI_API_KEY',
    role: 'interledger-si',
    scopes: ['interledger:si', 'agents:status', 'keys:verify', 'ai:chat'],
  },
  {
    env: 'VITE_ALPHA_PUBLISHABLE_KEY',
    role: 'publishable',
    scopes: ['public:read', 'keys:verify'],
  },
];


// --- owner key generator (/api/v1/keys/generate, list, revoke) ---
// Travis owns the whole system: generated keys are shown ONCE, only a
// SHA-256 hash + prefix/last4 are stored in PostgreSQL (alpha_api_keys).
export const GENERATED_KEY_TYPES: Record<
  string,
  { prefix: string; role: string; scopes: string[]; label: string }
> = {
  publishable: { prefix: 'pk_', role: 'publishable', scopes: ['public:read', 'keys:verify'], label: 'Publishable (public app ID)' },
  secret: { prefix: 'sk_', role: 'orchestration', scopes: ['orchestration', 'agents:status', 'keys:verify', 'ai:chat'], label: 'Secret / orchestration' },
  orchestration: { prefix: 'sk_', role: 'orchestration', scopes: ['orchestration', 'agents:status', 'keys:verify', 'ai:chat'], label: 'Secret / orchestration' },
  owner: { prefix: 'own_', role: 'owner/control', scopes: ['owner:control', 'agents:run', 'agents:status', 'keys:verify', 'ai:chat'], label: 'Owner / control' },
  'interledger-si': { prefix: 'ilp_si_', role: 'interledger-si', scopes: ['interledger:si', 'agents:status', 'keys:verify', 'ai:chat'], label: 'Interledger SI' },
  agent: { prefix: 'agt_', role: 'agent', scopes: ['agents:status', 'keys:verify', 'ai:chat'], label: 'Agent (incl. Alpha AI Brain chat)' },
  api: { prefix: 'api_', role: 'api', scopes: ['api:read', 'keys:verify', 'ai:chat'], label: 'Generic API (incl. Alpha AI Brain chat)' },
};
const KNOWN_SCOPES = new Set([
  'public:read','keys:verify','orchestration','agents:status','agents:run',
  'owner:control','interledger:si','api:read','api:write','ai:chat',
]);

let apiKeysTableReady: Promise<void> | null = null;
async function ensureApiKeysTable() {
  const db = getAlphaDbPool();
  if (!db) return null;
  if (!apiKeysTableReady) {
    apiKeysTableReady = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS alpha_api_keys (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          app TEXT,
          type TEXT NOT NULL,
          role TEXT NOT NULL,
          scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
          key_hash TEXT NOT NULL UNIQUE,
          key_prefix TEXT NOT NULL,
          last4 TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          revoked_at TIMESTAMPTZ,
          last_used_at TIMESTAMPTZ
        )`);
      await db.query('CREATE INDEX IF NOT EXISTS alpha_api_keys_hash_idx ON alpha_api_keys (key_hash)');
    })().catch((err) => { apiKeysTableReady = null; throw err; });
  }
  await apiKeysTableReady;
  return db;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isOwnerRequest(req: express.Request, deps: SiAgentDeps): boolean {
  const session = deps.sessionFromRequest(req);
  if (session?.role === 'owner') return true;
  const ownerExpected = process.env.OWNER_API_TOKEN?.trim() || '';
  const bearer = headerValue(req, 'authorization').replace(/^Bearer\s+/i, '').trim();
  return (
    timingSafeEqualStr(headerValue(req, 'x-owner-token'), ownerExpected) ||
    timingSafeEqualStr(bearer, ownerExpected)
  );
}


export interface AlphaApiKeyAuth {
  role: string;
  scopes: string[];
  keyId: string | null; // generated-key row id, null for env keys
  canAiChat: boolean;
}

// Roles allowed to call the Alpha AI Brain server-to-server (e.g. Quantum
// Oracle with a generated agent/api key). Publishable keys never qualify.
// Legacy generated keys minted before the ai:chat scope existed still count
// by role; new keys carry the scope explicitly.
const AI_CHAT_ROLES = new Set(['owner/control', 'orchestration', 'interledger-si', 'agent', 'api']);

/** Verify a presented Alpha API key (env role key or generated DB key). */
export async function verifyAlphaApiKey(presented: string): Promise<AlphaApiKeyAuth | null> {
  const key = (presented || '').trim();
  if (!key) return null;
  for (const candidate of KEY_ROLES) {
    const expected = process.env[candidate.env]?.trim() || '';
    if (expected && timingSafeEqualStr(key, expected)) {
      return {
        role: candidate.role,
        scopes: candidate.scopes,
        keyId: null,
        canAiChat: candidate.scopes.includes('ai:chat') && AI_CHAT_ROLES.has(candidate.role),
      };
    }
  }
  try {
    const db = await ensureApiKeysTable();
    if (!db) return null;
    const found = await db.query(
      'SELECT id, role, scopes, revoked_at FROM alpha_api_keys WHERE key_hash = $1',
      [sha256Hex(key)]
    );
    const row = found.rows[0] as
      | { id: string; role: string; scopes: unknown; revoked_at: string | null }
      | undefined;
    if (!row || row.revoked_at) return null;
    await db.query('UPDATE alpha_api_keys SET last_used_at = now() WHERE id = $1', [row.id]);
    const scopes = Array.isArray(row.scopes) ? (row.scopes as string[]) : [];
    return {
      role: row.role,
      scopes,
      keyId: row.id,
      canAiChat: AI_CHAT_ROLES.has(row.role) && row.role !== 'publishable',
    };
  } catch {
    return null;
  }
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

  // POST /api/v1/keys/verify — CORS-enabled key check for any client.
  // Header: X-API-Key: <key>  (Authorization: Bearer <key> also accepted)
  // Body:   { "app": "my-app" }  (optional)
  app.options('/api/v1/keys/verify', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.status(204).end();
  });

  app.post('/api/v1/keys/verify', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
    res.removeHeader('Access-Control-Allow-Credentials');
    res.setHeader('Cache-Control', 'no-store');
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const appName =
      typeof (req.body as { app?: unknown } | undefined)?.app === 'string'
        ? ((req.body as { app: string }).app.trim().slice(0, 80) || 'unknown-app')
        : 'unknown-app';
    if (rateLimited(`keys-verify:${ip}`, 30, 15 * 60 * 1000)) {
      keyVerifyAudit({ at: new Date().toISOString(), role: 'none', app: appName, ip, outcome: 'rate_limited' });
      return res.status(429).json({ ok: false, error: 'Key verification failed' });
    }
    const bearer = headerValue(req, 'authorization').replace(/^Bearer\s+/i, '').trim();
    const presented = headerValue(req, 'x-api-key') || bearer;
    // Check every configured role (no early exit on match position beyond
    // role priority) with timing-safe comparison.
    let matched: (typeof KEY_ROLES)[number] | null = null;
    for (const candidate of KEY_ROLES) {
      const expected = process.env[candidate.env]?.trim() || '';
      if (presented && expected && timingSafeEqualStr(presented, expected) && !matched) {
        matched = candidate;
      }
    }
    if (!matched && presented) {
      // Generated keys: hash lookup in PostgreSQL, revoked check, lastUsed.
      try {
        const db = await ensureApiKeysTable();
        if (db) {
          const found = await db.query(
            'SELECT id, role, scopes, revoked_at FROM alpha_api_keys WHERE key_hash = $1',
            [sha256Hex(presented)]
          );
          const row = found.rows[0] as
            | { id: string; role: string; scopes: unknown; revoked_at: string | null }
            | undefined;
          if (row && !row.revoked_at) {
            await db.query('UPDATE alpha_api_keys SET last_used_at = now() WHERE id = $1', [row.id]);
            const scopes = Array.isArray(row.scopes) ? (row.scopes as string[]) : [];
            keyVerifyAudit({ at: new Date().toISOString(), role: row.role, app: appName, ip, outcome: 'valid' });
            return res.json({
              ok: true, valid: true, role: row.role, app: appName, scopes,
              owner: 'Travis Bartlett', service: 'Alpha Genesis',
              checkedAt: new Date().toISOString(),
            });
          }
        }
      } catch {
        // DB unavailable: env-key result stands; generic failure below.
      }
    }
    if (!matched) {
      keyVerifyAudit({ at: new Date().toISOString(), role: 'none', app: appName, ip, outcome: 'invalid' });
      return res.status(401).json({ ok: false, error: 'Key verification failed' });
    }
    keyVerifyAudit({ at: new Date().toISOString(), role: matched.role, app: appName, ip, outcome: 'valid' });
    return res.json({
      ok: true,
      valid: true,
      role: matched.role,
      app: appName,
      scopes: matched.scopes,
      owner: 'Travis Bartlett',
      service: 'Alpha Genesis',
      checkedAt: new Date().toISOString(),
    });
  });


  const dbMissing = (res: express.Response) =>
    res.status(503).json({
      ok: false,
      error:
        'Accounts database not configured — add DATABASE_URL in Render Dashboard > alpha-genesis-env Environment Group.',
    });
  const ownerOnly = (res: express.Response) =>
    res.status(401).json({ ok: false, error: 'Key management is owner-only. Sign in as the owner.' });

  app.post('/api/v1/keys/generate', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isOwnerRequest(req, deps)) return ownerOnly(res);
    const body = (req.body || {}) as { type?: unknown; name?: unknown; app?: unknown; scopes?: unknown };
    const type = typeof body.type === 'string' ? body.type.trim().toLowerCase() : '';
    const spec = GENERATED_KEY_TYPES[type];
    if (!spec) {
      return res.status(400).json({
        ok: false,
        error: `Unknown key type. Use one of: ${Object.keys(GENERATED_KEY_TYPES).join(', ')}.`,
      });
    }
    const name = (typeof body.name === 'string' && body.name.trim()
      ? body.name.trim()
      : typeof body.app === 'string' && body.app.trim()
        ? body.app.trim()
        : spec.label).slice(0, 80);
    const appName = typeof body.app === 'string' && body.app.trim() ? body.app.trim().slice(0, 80) : null;
    let scopes = spec.scopes;
    if (Array.isArray(body.scopes)) {
      const requested = body.scopes.filter(
        (x): x is string => typeof x === 'string' && KNOWN_SCOPES.has(x)
      );
      // Never let a non-owner type mint owner/control scopes.
      scopes = requested.filter((x) => spec.scopes.includes(x) || x === 'keys:verify');
      if (scopes.length === 0) scopes = spec.scopes;
    }
    let db;
    try { db = await ensureApiKeysTable(); } catch { return dbMissing(res); }
    if (!db) return dbMissing(res);
    const secretPart = crypto.randomBytes(32).toString('base64url');
    const key = `${spec.prefix}${secretPart}`;
    const id = crypto.randomUUID();
    const last4 = key.slice(-4);
    await db.query(
      `INSERT INTO alpha_api_keys (id, name, app, type, role, scopes, key_hash, key_prefix, last4)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9)`,
      [id, name, appName, type, spec.role, JSON.stringify(scopes), sha256Hex(key), spec.prefix, last4]
    );
    return res.status(201).json({
      ok: true,
      key, // shown ONCE — only the hash is stored
      warning: 'Copy this key now. It is shown once and cannot be recovered; only its hash is stored.',
      id, name, app: appName, type, role: spec.role, scopes,
      keyPrefix: spec.prefix, last4,
      verifyRoute: 'POST /api/v1/keys/verify',
      createdAt: new Date().toISOString(),
    });
  });

  app.get('/api/v1/keys', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isOwnerRequest(req, deps)) return ownerOnly(res);
    let db;
    try { db = await ensureApiKeysTable(); } catch { return dbMissing(res); }
    if (!db) return dbMissing(res);
    const result = await db.query(
      `SELECT id, name, app, type, role, scopes, key_prefix, last4,
              created_at, revoked_at, last_used_at
         FROM alpha_api_keys ORDER BY created_at DESC LIMIT 200`
    );
    return res.json({
      ok: true,
      keys: result.rows.map((r: Record<string, unknown>) => ({
        id: r.id, name: r.name, app: r.app, type: r.type, role: r.role,
        scopes: r.scopes, keyPrefix: r.key_prefix, last4: r.last4,
        createdAt: r.created_at, revokedAt: r.revoked_at, lastUsedAt: r.last_used_at,
        revoked: Boolean(r.revoked_at),
      })),
    });
  });

  app.post('/api/v1/keys/:id/revoke', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isOwnerRequest(req, deps)) return ownerOnly(res);
    let db;
    try { db = await ensureApiKeysTable(); } catch { return dbMissing(res); }
    if (!db) return dbMissing(res);
    const result = await db.query(
      'UPDATE alpha_api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id',
      [req.params.id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ ok: false, error: 'Key not found or already revoked.' });
    }
    return res.json({ ok: true, id: req.params.id, revoked: true });
  });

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
        INTERLEDGER_SI_API_KEY: 'optional Interledger SI key (server-only, if Travis adds one)',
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
      keyVerifyRoute: 'POST /api/v1/keys/verify (CORS, X-API-Key header, role+scopes only)',
      recentKeyVerifications: keyVerifyAuditLog.slice(0, 20),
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

    if (deps.checkAgentAllowance) {
      const allowance = await deps.checkAgentAllowance(req);
      if (!allowance.ok) {
        audit({ ...baseAudit, outcome: 'plan_limit' });
        res.status(429).json({ ok: false, runId, error: allowance.error, plan: allowance.plan, limit: allowance.limit });
        return;
      }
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
