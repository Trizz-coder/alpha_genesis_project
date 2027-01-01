import crypto from 'crypto';
import type express from 'express';
import type { Pool } from 'pg';
import { accountsDatabaseConfigured, getAlphaDbPool, sessionFromRequest } from './alphaAuth.ts';
import { premiumCheckoutStatus } from './premiumCheckout.ts';

// Root Operator Simulator + per-user Kraken connect + revenue config.
// Owner UI access only: live-money routes still require OWNER_API_TOKEN and
// Gate 3 stays locked.
// Durable store: operator password hashes (scrypt) and the per-user Kraken
// vault (AES-256-GCM ciphertext only) live in PostgreSQL via the existing
// DATABASE_URL pool (same database as Alpha Genesis accounts), so they
// survive server restarts. Secrets are never returned to the browser and
// never logged. If the database is unavailable, both fall back to server
// memory (reset on restart) and every status response says so plainly via
// storage:'memory', durable:false. Operator sessions stay in memory (12h);
// after a restart operators sign in again with the same durable password.

const operatorAllowlist = (
  process.env.OPERATOR_OWNER_ALLOWLIST ||
  'Nicole Courtorielle|nikkicourtorielle@gmail.com;Justin Thomas|jtlovesnikki1980@gmail.com;Mitchell Keenan|mitchellkeenan43@gmail.com;Ariel Rose|arielrose03@gmail.com;Colin Bartlett|cabartlett25@gmail.com;Michael Bartlett|micheal_bartlett@hotmail.com'
)
  .split(';')
  .map((entry) => {
    const [name, email] = entry.split('|');
    return { name: (name || '').trim(), email: (email || '').trim().toLowerCase() };
  })
  .filter((a) => a.name && a.email);

const operatorHashes = new Map<string, string>();
const operatorSessions = new Map<string, { email: string; name: string; exp: number }>();

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

interface KrakenVaultEntry {
  iv: string;
  tag: string;
  data: string;
  interacEmail: string;
  connectedAt: string;
  balanceCad: number | null;
}
const krakenVault = new Map<string, KrakenVaultEntry>();

function vaultKey(): Buffer | null {
  const secret =
    process.env.ALPHA_SECRET_KEY?.trim() || process.env.OWNER_API_TOKEN?.trim() || '';
  if (secret.length < 16) return null;
  return crypto.createHash('sha256').update(secret).digest();
}
function encryptVault(plain: string): { iv: string; tag: string; data: string } | null {
  const key = vaultKey();
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}
function decryptVault(entry: KrakenVaultEntry): string | null {
  const key = vaultKey();
  if (!key) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(entry.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(entry.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(entry.data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
export function isOperatorEmail(email: unknown): boolean {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return Boolean(normalized) && operatorAllowlist.some((a) => a.email === normalized);
}

/**
 * Decrypt one user's vault Kraken keys, server-side only, at trade time.
 * Returns null when nothing is connected or decryption fails. Callers must
 * never log or return these values to the browser.
 */
export async function getVaultKrakenKeys(
  emailRaw: string,
): Promise<{ apiKey: string; apiSecret: string } | null> {
  const email = emailRaw.trim().toLowerCase();
  if (!email) return null;
  let entry: KrakenVaultEntry | null = krakenVault.get(email) ?? null;
  const pool = await durablePool();
  if (pool) {
    try {
      const found = await pool.query<{ iv: string; tag: string; data: string; interac_email: string; balance_cad: string | null; connected_at: Date | string }>(
        'SELECT iv, tag, data, interac_email, balance_cad, connected_at FROM alpha_kraken_vault WHERE email = $1',
        [email],
      );
      const row = found.rows[0];
      if (row) {
        entry = {
          iv: row.iv, tag: row.tag, data: row.data,
          interacEmail: row.interac_email,
          balanceCad: row.balance_cad === null ? null : Number(row.balance_cad),
          connectedAt: new Date(row.connected_at).toISOString(),
        };
        krakenVault.set(email, entry);
      } else if (entry) {
        // Durable store is authoritative: a deleted vault row means
        // disconnected, even if a stale memory copy remains.
        krakenVault.delete(email);
        entry = null;
      }
    } catch (err) {
      markDurableFailure(err);
    }
  }
  if (!entry) return null;
  const plain = decryptVault(entry);
  if (!plain) return null;
  try {
    const parsed = JSON.parse(plain) as { apiKey?: unknown; apiSecret?: unknown };
    const apiKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
    const apiSecret = typeof parsed.apiSecret === 'string' ? parsed.apiSecret.trim() : '';
    return apiKey && apiSecret ? { apiKey, apiSecret } : null;
  } catch {
    return null;
  }
}

// --- durable store (PostgreSQL via existing DATABASE_URL) ---
let durableReady = false;
let durableEverReady = false;
let durableRetryAt = 0;
let lastDurableErrorCode: string | null = null;

function markDurableFailure(err: unknown): void {
  durableReady = false;
  durableRetryAt = Date.now() + 30_000;
  const code = (err as { code?: unknown } | null)?.code;
  lastDurableErrorCode = typeof code === 'string' && code ? code : 'unavailable';
  // Error code only — never connection strings or secret values.
  console.error('Operator/Kraken durable store unavailable, using memory fallback. Code:', lastDurableErrorCode);
}

async function durablePool(): Promise<Pool | null> {
  if (!accountsDatabaseConfigured()) return null;
  const pool = getAlphaDbPool();
  if (!pool) return null;
  if (durableReady) return pool;
  if (Date.now() < durableRetryAt) return null;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS alpha_operator_passwords (
        email TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_login_at TIMESTAMPTZ
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS alpha_kraken_vault (
        email TEXT PRIMARY KEY,
        iv TEXT NOT NULL,
        tag TEXT NOT NULL,
        data TEXT NOT NULL,
        interac_email TEXT NOT NULL,
        balance_cad NUMERIC,
        connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    durableReady = true;
    durableEverReady = true;
    lastDurableErrorCode = null;
    return pool;
  } catch (err) {
    markDurableFailure(err);
    return null;
  }
}

interface StorageInfo {
  storage: 'postgres' | 'memory';
  durable: boolean;
  storageErrorCode?: string;
}

async function storageInfo(probe = false): Promise<StorageInfo> {
  const pool = await durablePool();
  if (pool && probe) {
    try {
      await pool.query('SELECT 1');
    } catch (err) {
      markDurableFailure(err);
      return { storage: 'memory', durable: false, ...(lastDurableErrorCode ? { storageErrorCode: lastDurableErrorCode } : {}) };
    }
  }
  if (pool) return { storage: 'postgres', durable: true };
  return {
    storage: 'memory',
    durable: false,
    ...(accountsDatabaseConfigured() && lastDurableErrorCode ? { storageErrorCode: lastDurableErrorCode } : {}),
  };
}

function storageNote(info: StorageInfo): string {
  return info.durable
    ? 'Saved in the database — operator password and encrypted Kraken vault survive server restarts.'
    : 'Memory only right now — operator password and Kraken vault reset if the server restarts.';
}

async function krakenBalanceCad(apiKey: string, apiSecret: string): Promise<number | null> {
  const path = '/0/private/Balance';
  const nonce = String(Date.now() * 1000);
  const postData = `nonce=${nonce}`;
  const sha = crypto.createHash('sha256').update(nonce + postData).digest();
  const hmac = crypto
    .createHmac('sha512', Buffer.from(apiSecret, 'base64'))
    .update(Buffer.concat([Buffer.from(path), sha]))
    .digest('base64');
  const res = await fetch(`https://api.kraken.com${path}`, {
    method: 'POST',
    headers: { 'API-Key': apiKey, 'API-Sign': hmac, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: postData,
  });
  const json = (await res.json()) as { error?: string[]; result?: Record<string, string> };
  if (json.error && json.error.length > 0) throw new Error(json.error.join(', '));
  const cad = json.result?.ZCAD ?? json.result?.CAD;
  return cad !== undefined ? Number(cad) : null;
}

export function operatorSessionFromRequest(req: express.Request): { email: string; name: string } | null {
  const token = String(req.headers['x-operator-session'] || '');
  const op = operatorSessions.get(token);
  return op && op.exp > Date.now() && isOperatorEmail(op.email) ? { email: op.email, name: op.name } : null;
}

function callerEmail(req: express.Request): string | null {
  const session = sessionFromRequest(req);
  if (session?.email) return session.email.toLowerCase();
  const token = String(req.headers['x-operator-session'] || '');
  const op = operatorSessions.get(token);
  if (op && op.exp > Date.now()) return op.email;
  return null;
}

export const REVENUE_CONFIG = {
  wrapFeePct: 0.5,
  krakenInteracFeeCad: 10,
  cashOutServiceFeePct: 1,
  premium: [
    { id: 'free', name: 'Free', priceCadMonthly: 0, features: ['Paper trading', 'Live prices', 'Demo wallet'] },
    { id: 'pro', name: 'Alpha Pro', priceCadMonthly: 19, features: ['AI signals', 'Trading bots (paper-first)', 'Priority support'] },
    { id: 'operator', name: 'Operator', priceCadMonthly: 49, features: ['Everything in Pro', 'Advanced backtester', 'Early features'] },
  ],
  note: 'Premium checkout is gated: no payment is taken unless Stripe is configured and enabled (see checkout status). Fees are shown before any confirm; no profit is promised.',
};

export function registerOperatorKrakenRoutes(app: express.Express): void {
  app.post('/api/operator/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const person = operatorAllowlist.find((a) => a.email === email);
    if (!person) {
      res.status(403).json({ ok: false, error: 'This email is not on the Root Operator Simulator allowlist.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ ok: false, error: 'Password must be at least 6 characters.' });
      return;
    }

    let firstLogin = false;
    let info: StorageInfo = { storage: 'memory', durable: false };
    const pool = await durablePool();
    let handledByDb = false;
    if (pool) {
      try {
        const found = await pool.query<{ password_hash: string }>(
          'SELECT password_hash FROM alpha_operator_passwords WHERE email = $1',
          [email]
        );
        let stored = found.rows[0]?.password_hash;
        if (!stored) {
          const newHash = hashPassword(password);
          const inserted = await pool.query(
            `INSERT INTO alpha_operator_passwords (email, name, password_hash, last_login_at)
             VALUES ($1, $2, $3, now())
             ON CONFLICT (email) DO NOTHING
             RETURNING email`,
            [email, person.name, newHash]
          );
          if (inserted.rowCount) {
            firstLogin = true;
            operatorHashes.set(email, newHash);
          } else {
            // Lost a first-login race; verify against the row that won.
            const again = await pool.query<{ password_hash: string }>(
              'SELECT password_hash FROM alpha_operator_passwords WHERE email = $1',
              [email]
            );
            stored = again.rows[0]?.password_hash;
          }
        }
        if (!firstLogin) {
          if (!stored || !verifyPassword(password, stored)) {
            res.status(401).json({ ok: false, error: 'Wrong password for this operator account.' });
            return;
          }
          operatorHashes.set(email, stored);
          await pool
            .query('UPDATE alpha_operator_passwords SET last_login_at = now() WHERE email = $1', [email])
            .catch(() => undefined);
        }
        handledByDb = true;
        info = { storage: 'postgres', durable: true };
      } catch (err) {
        markDurableFailure(err);
      }
    }
    if (!handledByDb) {
      // Memory fallback. If the durable store worked earlier in this process
      // but is unreachable now, refuse to mint a fresh first-login password —
      // that could bypass the durable one. Cached hashes still verify.
      const existing = operatorHashes.get(email);
      if (!existing) {
        if (durableEverReady) {
          res.status(503).json({
            ok: false,
            error: 'Operator database is temporarily unreachable. Try again in a minute — your saved password has not changed.',
            storage: 'memory',
            durable: false,
          });
          return;
        }
        operatorHashes.set(email, hashPassword(password));
        firstLogin = true;
      } else if (!verifyPassword(password, existing)) {
        res.status(401).json({ ok: false, error: 'Wrong password for this operator account.' });
        return;
      }
      info = await storageInfo();
    }

    const token = crypto.randomBytes(32).toString('hex');
    operatorSessions.set(token, { email, name: person.name, exp: Date.now() + 12 * 60 * 60 * 1000 });
    res.json({
      ok: true,
      token,
      name: person.name,
      email,
      role: 'Root Operator Simulator',
      ownerAccess: true,
      liveMoneyAccess: false,
      firstLogin,
      ...info,
      note: `Owner screens only. No owner token, Kraken, GitHub or Render access. Gate 3 live trading stays locked OFF. Travis is primary owner. ${storageNote(info)}`,
    });
  });

  app.get('/api/operator/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const info = await storageInfo(true);
    const token = String(req.headers['x-operator-session'] || '');
    const op = operatorSessions.get(token);
    if (!op || op.exp < Date.now()) {
      res.json({ ok: true, signedIn: false, ...info, note: storageNote(info) });
      return;
    }
    res.json({
      ok: true,
      signedIn: true,
      name: op.name,
      email: op.email,
      role: 'Root Operator Simulator',
      liveMoneyAccess: false,
      ...info,
      note: storageNote(info),
    });
  });

  app.post('/api/operator/logout', (req, res) => {
    operatorSessions.delete(String(req.headers['x-operator-session'] || ''));
    res.json({ ok: true });
  });

  app.get('/api/revenue/config', (_req, res) => {
    const checkout = premiumCheckoutStatus();
    res.json({ ok: true, ...REVENUE_CONFIG, checkout, note: `${checkout.note} Fees are shown before any confirm.` });
  });

  app.get('/api/kraken-connect/status', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const info = await storageInfo(true);
    const email = callerEmail(req);
    if (!email) {
      res.json({ ok: true, signedIn: false, connected: false, ...info, note: storageNote(info) });
      return;
    }
    let entry: { interacEmail: string; balanceCad: number | null; connectedAt: string } | null = null;
    let entryDurable = false;
    const pool = info.durable ? await durablePool() : null;
    if (pool) {
      try {
        // Metadata only — ciphertext never leaves the server.
        const found = await pool.query<{ interac_email: string; balance_cad: string | null; connected_at: Date | string }>(
          'SELECT interac_email, balance_cad, connected_at FROM alpha_kraken_vault WHERE email = $1',
          [email]
        );
        const row = found.rows[0];
        if (row) {
          entry = {
            interacEmail: row.interac_email,
            balanceCad: row.balance_cad === null ? null : Number(row.balance_cad),
            connectedAt: new Date(row.connected_at).toISOString(),
          };
          entryDurable = true;
        }
      } catch (err) {
        markDurableFailure(err);
      }
    }
    if (!entry) {
      const mem = krakenVault.get(email);
      if (mem) entry = { interacEmail: mem.interacEmail, balanceCad: mem.balanceCad, connectedAt: mem.connectedAt };
    }
    const effective: StorageInfo = entry && !entryDurable ? { storage: 'memory', durable: false } : info;
    res.json({
      ok: true,
      signedIn: true,
      connected: Boolean(entry),
      interacEmail: entry?.interacEmail || null,
      balanceCad: entry?.balanceCad ?? null,
      connectedAt: entry?.connectedAt || null,
      fees: { krakenInteracFeeCad: REVENUE_CONFIG.krakenInteracFeeCad, cashOutServiceFeePct: REVENUE_CONFIG.cashOutServiceFeePct },
      ...effective,
      note: `Your Kraken, your money, your fees. Keys are encrypted on the server and never shown again. ${storageNote(effective)}`,
    });
  });

  app.post('/api/kraken-connect/connect', async (req, res) => {
    const email = callerEmail(req);
    if (!email) {
      res.status(401).json({ ok: false, error: 'Sign in to Alpha Genesis first, then connect your own Kraken.' });
      return;
    }
    const apiKey = String(req.body?.apiKey || '').trim();
    const apiSecret = String(req.body?.apiSecret || '').trim();
    const interacEmail = String(req.body?.interacEmail || '').trim().toLowerCase();
    if (apiKey.length < 10 || apiSecret.length < 10) {
      res.status(400).json({ ok: false, error: 'Paste both the Kraken API key and the private key.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(interacEmail)) {
      res.status(400).json({ ok: false, error: 'Enter the Interac e-Transfer email for your bank cash-out.' });
      return;
    }
    let balanceCad: number | null = null;
    try {
      balanceCad = await krakenBalanceCad(apiKey, apiSecret);
    } catch (err) {
      res.status(400).json({ ok: false, error: `Kraken did not accept that key: ${err instanceof Error ? err.message : 'unknown error'}. Check the key has Query Funds permission and try again.` });
      return;
    }
    const encrypted = encryptVault(JSON.stringify({ apiKey, apiSecret }));
    if (!encrypted) {
      res.status(503).json({ ok: false, error: 'Server vault is not configured yet. Nothing was saved.' });
      return;
    }
    const connectedAt = new Date().toISOString();
    krakenVault.set(email, { ...encrypted, interacEmail, connectedAt, balanceCad });
    let info: StorageInfo = { storage: 'memory', durable: false };
    const pool = await durablePool();
    if (pool) {
      try {
        await pool.query(
          `INSERT INTO alpha_kraken_vault (email, iv, tag, data, interac_email, balance_cad, connected_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, now())
           ON CONFLICT (email) DO UPDATE SET
             iv = EXCLUDED.iv, tag = EXCLUDED.tag, data = EXCLUDED.data,
             interac_email = EXCLUDED.interac_email, balance_cad = EXCLUDED.balance_cad,
             connected_at = EXCLUDED.connected_at, updated_at = now()`,
          [email, encrypted.iv, encrypted.tag, encrypted.data, interacEmail, balanceCad, connectedAt]
        );
        info = { storage: 'postgres', durable: true };
      } catch (err) {
        markDurableFailure(err);
        info = await storageInfo();
      }
    } else {
      info = await storageInfo();
    }
    res.json({
      ok: true,
      connected: true,
      balanceCad,
      interacEmail,
      ...info,
      note: `Connected to your own Kraken. Live trades and cash-out use your money and your fees only. ${storageNote(info)}`,
    });
  });

  app.post('/api/kraken-connect/disconnect', async (req, res) => {
    const email = callerEmail(req);
    if (email) krakenVault.delete(email);
    if (email && accountsDatabaseConfigured()) {
      const pool = await durablePool();
      if (!pool) {
        res.status(503).json({
          ok: false,
          connected: false,
          storage: 'memory',
          durable: false,
          error: 'Database is temporarily unreachable, so the saved vault copy could not be confirmed deleted. Try disconnect again in a minute.',
        });
        return;
      }
      try {
        await pool.query('DELETE FROM alpha_kraken_vault WHERE email = $1', [email]);
      } catch (err) {
        markDurableFailure(err);
        res.status(503).json({
          ok: false,
          connected: false,
          storage: 'memory',
          durable: false,
          error: 'Database is temporarily unreachable, so the saved vault copy could not be confirmed deleted. Try disconnect again in a minute.',
        });
        return;
      }
    }
    res.json({ ok: true, connected: false });
  });
}
