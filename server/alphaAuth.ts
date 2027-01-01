import crypto from 'crypto';
import type express from 'express';
import { Pool } from 'pg';
import { isOwnerEmail } from './owners.ts';

// Alpha Genesis accounts — owned by Travis Bartlett / Northwave Automation.
// Accounts live in PostgreSQL (Render) via DATABASE_URL. No Firebase/Google.
// Passwords are scrypt-hashed; sessions are HMAC-signed httpOnly cookies.

export const ACCOUNTS_DB_NOT_CONFIGURED =
  'Accounts database not configured — add DATABASE_URL in Render Dashboard > alpha-genesis-env Environment Group.';

export type AlphaRole = 'owner' | 'user';

export interface AlphaUser {
  uid: string;
  email: string;
  displayName: string | null;
  role: AlphaRole;
  createdAt: string;
}

interface DbUserRow {
  id: string;
  email: string;
  display_name: string | null;
  password_hash: string;
  role: AlphaRole;
  created_at: Date | string;
}

const SESSION_COOKIE = 'alpha_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

let pool: Pool | null = null;
let tableReady: Promise<void> | null = null;

export function accountsDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function sessionSecret(): string | null {
  const secret =
    process.env.SESSION_SECRET?.trim() ||
    process.env.OWNER_API_TOKEN?.trim() ||
    process.env.ALPHA_SECRET_KEY?.trim() ||
    '';
  return secret.length >= 16 ? secret : null;
}

export function accountsConfigured(): boolean {
  return accountsDatabaseConfigured() && Boolean(sessionSecret());
}

export function getAlphaDbPool(): Pool | null {
  return getPool();
}

function getPool(): Pool | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  if (!pool) {
    let ssl: { rejectUnauthorized: boolean } | undefined;
    try {
      const parsed = new URL(url);
      const host = parsed.hostname;
      const needsSsl =
        parsed.searchParams.get('sslmode') === 'require' ||
        (host.includes('.') && host !== 'localhost' && !host.endsWith('.internal'));
      if (needsSsl) ssl = { rejectUnauthorized: false };
    } catch {
      // Let pg surface connection errors.
    }
    pool = new Pool({ connectionString: url, ssl, max: 5 });
    pool.on('error', (err) => console.error('Alpha accounts DB pool error:', err.message));
  }
  return pool;
}

async function ensureUsersTable(): Promise<Pool> {
  const db = getPool();
  if (!db) throw new AuthError(503, ACCOUNTS_DB_NOT_CONFIGURED);
  if (!tableReady) {
    tableReady = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS alpha_users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          display_name TEXT,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('owner','user')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          last_login_at TIMESTAMPTZ
        )
      `);
      await db.query(
        'CREATE INDEX IF NOT EXISTS alpha_users_email_idx ON alpha_users (lower(email))'
      );
    })().catch((err) => {
      tableReady = null;
      throw err;
    });
  }
  await tableReady;
  return db;
}

export class AuthError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

// --- password hashing (scrypt) ---
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      KEY_LEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 },
      (err, derived) => (err ? reject(err) : resolve(derived))
    );
  });
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt);
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), derived.toString('base64')].join('$');
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    const derived = await scryptAsync(password, salt);
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// Dummy hash so unknown-email logins take similar time to wrong-password ones.
let dummyHashPromise: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(crypto.randomBytes(24).toString('hex'));
  return dummyHashPromise;
}

// --- signed session tokens ---
interface SessionPayload {
  sub: string;
  email: string;
  name: string | null;
  role: AlphaRole;
  iat: number;
  exp: number;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function signSession(user: AlphaUser): string {
  const secret = sessionSecret();
  if (!secret) throw new AuthError(503, 'Session secret not configured — add SESSION_SECRET (or OWNER_API_TOKEN) in Render Dashboard > alpha-genesis-env Environment Group.');
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    sub: user.uid,
    email: user.email,
    name: user.displayName,
    role: user.role,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  const body = base64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(body).digest();
  return `${body}.${base64url(sig)}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const secret = sessionSecret();
  if (!secret || !token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.sub || !payload.email || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.role !== 'owner' && payload.role !== 'user') return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie || '';
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function sessionFromRequest(req: express.Request): SessionPayload | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const payload = verifySessionToken(auth.slice('Bearer '.length).trim());
    if (payload) return payload;
  }
  const cookieToken = parseCookies(req)[SESSION_COOKIE];
  return cookieToken ? verifySessionToken(cookieToken) : null;
}

function setSessionCookie(res: express.Response, token: string): void {
  const secure = process.env.NODE_ENV === 'production';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${SESSION_TTL_SECONDS}; SameSite=Lax${secure ? '; Secure' : ''}`
  );
}

function clearSessionCookie(res: express.Response): void {
  const secure = process.env.NODE_ENV === 'production';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? '; Secure' : ''}`
  );
}

// --- rate limiting (in-process, per IP+email) ---
const attempts = new Map<string, { count: number; resetAt: number }>();
function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= max;
}

function clientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function validEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function toAlphaUser(row: DbUserRow): AlphaUser {
  return {
    uid: row.id,
    email: row.email,
    displayName: row.display_name,
    role: isOwnerEmail(row.email) ? 'owner' : 'user',
    createdAt: new Date(row.created_at).toISOString(),
  };
}

async function requireDb(): Promise<Pool> {
  if (!accountsDatabaseConfigured()) throw new AuthError(503, ACCOUNTS_DB_NOT_CONFIGURED);
  if (!sessionSecret()) {
    throw new AuthError(
      503,
      'Session secret not configured — add SESSION_SECRET (or OWNER_API_TOKEN) in Render Dashboard > alpha-genesis-env Environment Group.'
    );
  }
  try {
    return await ensureUsersTable();
  } catch (err) {
    if (err instanceof AuthError) throw err;
    console.error('Alpha accounts DB unavailable:', err instanceof Error ? err.message : err);
    throw new AuthError(503, 'Accounts database is configured but unreachable. Check DATABASE_URL in Render Dashboard > alpha-genesis-env Environment Group.');
  }
}

export function registerAlphaAuthRoutes(app: express.Express): void {
  app.get('/api/auth/status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      provider: 'Alpha Genesis accounts (PostgreSQL)',
      accountsDatabaseConfigured: accountsDatabaseConfigured(),
      accountsConfigured: accountsConfigured(),
      ...(accountsConfigured() ? {} : { error: ACCOUNTS_DB_NOT_CONFIGURED }),
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    try {
      const email = normalizeEmail(req.body?.email);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const nameRaw = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const displayName = nameRaw ? nameRaw.slice(0, 80) : null;
      if (!rateLimit(`register:${clientIp(req)}`, 10, 60 * 60 * 1000)) {
        throw new AuthError(429, 'Too many account attempts. Try again later.');
      }
      if (!validEmail(email)) throw new AuthError(400, 'Enter a valid email address.');
      if (password.length < 8 || password.length > 128) {
        throw new AuthError(400, 'Password must be 8–128 characters.');
      }
      const db = await requireDb();
      const existing = await db.query('SELECT id FROM alpha_users WHERE lower(email) = $1', [email]);
      if (existing.rowCount) throw new AuthError(409, 'An account with that email already exists. Sign in instead.');
      const role: AlphaRole = isOwnerEmail(email) ? 'owner' : 'user';
      const id = crypto.randomUUID();
      const passwordHash = await hashPassword(password);
      const inserted = await db.query<DbUserRow>(
        `INSERT INTO alpha_users (id, email, display_name, password_hash, role, last_login_at)
         VALUES ($1, $2, $3, $4, $5, now())
         RETURNING id, email, display_name, password_hash, role, created_at`,
        [id, email, displayName, passwordHash, role]
      );
      const user = toAlphaUser(inserted.rows[0]);
      const token = signSession(user);
      setSessionCookie(res, token);
      res.status(201).json({ ok: true, user, token });
    } catch (err) {
      const status = err instanceof AuthError ? err.statusCode : 500;
      res.status(status).json({ ok: false, error: err instanceof Error ? err.message : 'Account creation failed.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const email = normalizeEmail(req.body?.email);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!rateLimit(`login:${clientIp(req)}:${email}`, 10, 15 * 60 * 1000)) {
        throw new AuthError(429, 'Too many sign-in attempts. Try again in a few minutes.');
      }
      if (!validEmail(email) || !password) throw new AuthError(400, 'Enter your email and password.');
      const db = await requireDb();
      const found = await db.query<DbUserRow>(
        'SELECT id, email, display_name, password_hash, role, created_at FROM alpha_users WHERE lower(email) = $1',
        [email]
      );
      const row = found.rows[0];
      const ok = await verifyPassword(password, row?.password_hash || (await dummyHash()));
      if (!row || !ok) throw new AuthError(401, 'Email or password is incorrect.');
      // Owner-list emails always carry owner role, even if the account was
      // created before being added; removed owners are demoted likewise.
      const desiredRole: AlphaRole = isOwnerEmail(email) ? 'owner' : 'user';
      if (row.role !== desiredRole) {
        await db.query('UPDATE alpha_users SET role = $2, updated_at = now() WHERE id = $1', [row.id, desiredRole]);
        row.role = desiredRole;
      }
      await db.query('UPDATE alpha_users SET last_login_at = now() WHERE id = $1', [row.id]);
      const user = toAlphaUser(row);
      const token = signSession(user);
      setSessionCookie(res, token);
      res.json({ ok: true, user, token });
    } catch (err) {
      const status = err instanceof AuthError ? err.statusCode : 500;
      res.status(status).json({ ok: false, error: err instanceof Error ? err.message : 'Sign-in failed.' });
    }
  });

  app.post('/api/auth/logout', (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = sessionFromRequest(req);
    if (!session) {
      res.status(401).json({ ok: false, error: 'Not signed in.' });
      return;
    }
    // Confirm the account still exists when DB is available; cookie alone is
    // enough for identity display if DB is temporarily unreachable.
    if (accountsDatabaseConfigured()) {
      try {
        const db = await ensureUsersTable();
        const found = await db.query<DbUserRow>(
          'SELECT id, email, display_name, password_hash, role, created_at FROM alpha_users WHERE id = $1',
          [session.sub]
        );
        if (!found.rows[0]) {
          clearSessionCookie(res);
          res.status(401).json({ ok: false, error: 'Account no longer exists.' });
          return;
        }
        res.json({ ok: true, user: toAlphaUser(found.rows[0]) });
        return;
      } catch {
        // fall through to session payload
      }
    }
    res.json({
      ok: true,
      user: {
        uid: session.sub,
        email: session.email,
        displayName: session.name,
        role: isOwnerEmail(session.email) ? 'owner' : 'user',
        createdAt: new Date(session.iat * 1000).toISOString(),
      } satisfies AlphaUser,
    });
  });
}
