import crypto from 'crypto';
import type express from 'express';
import { sessionFromRequest } from './alphaAuth.ts';

// Root Operator Simulator + per-user Kraken connect + revenue config.
// Owner UI access only: live-money routes still require OWNER_API_TOKEN and
// Gate 3 stays locked. Operator passwords are scrypt-hashed in server memory
// and reset on restart (first login sets the password again).
// Per-user Kraken keys are AES-256-GCM encrypted in server memory, never
// returned to the browser, never logged. They also reset on restart until a
// durable vault table is added — the UI says so plainly.

const operatorAllowlist = (
  process.env.OPERATOR_OWNER_ALLOWLIST ||
  'Nicole Courtorielle|nikkicourtorielle@gmail.com;Justin Thomas|jtlovesnikki1980@gmail.com;Mitchell Keenan|mitchellkeenan43@gmail.com;Ariel Rose|arielrose03@gmail.com'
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
  note: 'Premium checkout is not wired yet — no payment is taken in the app. Fees are shown before any confirm; no profit is promised.',
};

export function registerOperatorKrakenRoutes(app: express.Express): void {
  app.post('/api/operator/login', (req, res) => {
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
    const existing = operatorHashes.get(email);
    let firstLogin = false;
    if (!existing) {
      operatorHashes.set(email, hashPassword(password));
      firstLogin = true;
    } else if (!verifyPassword(password, existing)) {
      res.status(401).json({ ok: false, error: 'Wrong password for this operator account.' });
      return;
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
      note: 'Owner screens only. No owner token, Kraken, GitHub or Render access. Gate 3 live trading stays locked OFF. Travis is primary owner.',
    });
  });

  app.get('/api/operator/status', (req, res) => {
    const token = String(req.headers['x-operator-session'] || '');
    const op = operatorSessions.get(token);
    if (!op || op.exp < Date.now()) {
      res.json({ ok: true, signedIn: false });
      return;
    }
    res.json({ ok: true, signedIn: true, name: op.name, email: op.email, role: 'Root Operator Simulator', liveMoneyAccess: false });
  });

  app.post('/api/operator/logout', (req, res) => {
    operatorSessions.delete(String(req.headers['x-operator-session'] || ''));
    res.json({ ok: true });
  });

  app.get('/api/revenue/config', (_req, res) => {
    res.json({ ok: true, ...REVENUE_CONFIG });
  });

  app.get('/api/kraken-connect/status', (req, res) => {
    const email = callerEmail(req);
    if (!email) {
      res.json({ ok: true, signedIn: false, connected: false });
      return;
    }
    const entry = krakenVault.get(email);
    res.json({
      ok: true,
      signedIn: true,
      connected: Boolean(entry),
      interacEmail: entry?.interacEmail || null,
      balanceCad: entry?.balanceCad ?? null,
      connectedAt: entry?.connectedAt || null,
      fees: { krakenInteracFeeCad: REVENUE_CONFIG.krakenInteracFeeCad, cashOutServiceFeePct: REVENUE_CONFIG.cashOutServiceFeePct },
      note: 'Your Kraken, your money, your fees. Keys are encrypted on the server and never shown again. Connection resets if the server restarts.',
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
    krakenVault.set(email, { ...encrypted, interacEmail, connectedAt: new Date().toISOString(), balanceCad });
    res.json({ ok: true, connected: true, balanceCad, interacEmail, note: 'Connected to your own Kraken. Live trades and cash-out use your money and your fees only.' });
  });

  app.post('/api/kraken-connect/disconnect', (req, res) => {
    const email = callerEmail(req);
    if (email) krakenVault.delete(email);
    res.json({ ok: true, connected: false });
  });
}
