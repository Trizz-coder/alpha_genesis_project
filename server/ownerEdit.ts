import type express from 'express';
import { accountsDatabaseConfigured, getAlphaDbPool, sessionFromRequest } from './alphaAuth.ts';
import { operatorSessionFromRequest } from './operatorKraken.ts';

// Owner-only panel edit controls. Travis (owner account session) or a Root
// Operator Simulator session may edit display/config settings; everyone else
// gets read-only. Settings persist in PostgreSQL (alpha_panel_settings) with
// an audit log (alpha_panel_audit); memory fallback is labelled honestly.
// NEVER editable here: Gate 3 / live-money switch, Kraken keys, secrets,
// owner token. Fee edits are display/config within contract caps only — they
// do not change on-chain contract fees.

export interface SupportedAsset { symbol: string; name: string; address: string; decimals: number; enabled: boolean }
export interface PanelSettings {
  supportedAssets: SupportedAsset[];
  wrappers: { AGW: string; AGWE: string; AGWB: string };
  fees: { wrapFeePct: number; unwrapFeePct: number; cashOutServiceFeePct: number; krakenInteracFeeCad: number };
  premium: { proName: string; proPriceCadMonthly: number; operatorName: string; operatorPriceCadMonthly: number };
  nft: { bronzeMinAgw: number; silverMinAgw: number; goldMinAgw: number; genesisMinAgw: number; royaltyPct: number };
  miner: { simulatedApyPct: number; apyLabel: string };
}

export const DEFAULT_PANEL_SETTINGS: PanelSettings = {
  supportedAssets: [
    { symbol: 'ETH', name: 'Native Ether', address: '0x0000000000000000000000000000000000000000', decimals: 18, enabled: true },
    { symbol: 'WETH', name: 'Wrapped Ether', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', decimals: 18, enabled: true },
    { symbol: 'WBTC', name: 'Wrapped Bitcoin', address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', decimals: 8, enabled: true },
    { symbol: 'USDC', name: 'USD Coin', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6, enabled: true },
    { symbol: 'AGWE', name: 'Alpha Genesis Wrapped Ethereum', address: '0x576AD0b1b61a3dc77860adE1f50E15b522a3Ef02', decimals: 18, enabled: true },
    { symbol: 'AGWB', name: 'Alpha Genesis Wrapped Bitcoin', address: '0x6e0e0b08766A908eE248ab43266A1FEBb8e3C07B', decimals: 8, enabled: true },
  ],
  wrappers: {
    AGW: '0x5A115eF87C50d4e1E510Aedcc3A44053cdf3CF49',
    AGWE: '0x576AD0b1b61a3dc77860adE1f50E15b522a3Ef02',
    AGWB: '0x6e0e0b08766A908eE248ab43266A1FEBb8e3C07B',
  },
  fees: { wrapFeePct: 0.5, unwrapFeePct: 0.5, cashOutServiceFeePct: 1, krakenInteracFeeCad: 10 },
  premium: { proName: 'Alpha Pro', proPriceCadMonthly: 19, operatorName: 'Operator', operatorPriceCadMonthly: 49 },
  nft: { bronzeMinAgw: 1, silverMinAgw: 10, goldMinAgw: 100, genesisMinAgw: 1000, royaltyPct: 5 },
  miner: { simulatedApyPct: 12, apyLabel: 'Simulated APY (demo/testnet, not backed by real reserves)' },
};

let memorySettings: PanelSettings = structuredClone(DEFAULT_PANEL_SETTINGS);
let memoryAudit: Array<Record<string, unknown>> = [];
let dbReady = false;
let dbRetryAt = 0;

async function pool() {
  if (!accountsDatabaseConfigured()) return null;
  const p = getAlphaDbPool();
  if (!p) return null;
  if (dbReady) return p;
  if (Date.now() < dbRetryAt) return null;
  try {
    await p.query(`CREATE TABLE IF NOT EXISTS alpha_panel_settings (
      id INT PRIMARY KEY, settings JSONB NOT NULL, updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await p.query(`CREATE TABLE IF NOT EXISTS alpha_panel_audit (
      id BIGSERIAL PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
      changed_keys TEXT[] NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    dbReady = true;
    return p;
  } catch {
    dbRetryAt = Date.now() + 30_000;
    return null;
  }
}

async function loadSettings(): Promise<{ settings: PanelSettings; storage: string; durable: boolean }> {
  const p = await pool();
  if (p) {
    try {
      const r = await p.query<{ settings: PanelSettings }>('SELECT settings FROM alpha_panel_settings WHERE id = 1');
      if (r.rows[0]?.settings) return { settings: r.rows[0].settings, storage: 'postgres', durable: true };
      return { settings: structuredClone(DEFAULT_PANEL_SETTINGS), storage: 'postgres', durable: true };
    } catch { dbReady = false; dbRetryAt = Date.now() + 30_000; }
  }
  return { settings: memorySettings, storage: 'memory', durable: false };
}

async function saveSettings(settings: PanelSettings, actor: string, action: string, changed: string[]) {
  memorySettings = settings;
  const p = await pool();
  if (p) {
    try {
      await p.query(
        `INSERT INTO alpha_panel_settings (id, settings, updated_by, updated_at) VALUES (1, $1::jsonb, $2, now())
         ON CONFLICT (id) DO UPDATE SET settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [JSON.stringify(settings), actor]
      );
      await p.query('INSERT INTO alpha_panel_audit (actor, action, changed_keys) VALUES ($1, $2, $3)', [actor, action, changed]);
      return { storage: 'postgres', durable: true };
    } catch { dbReady = false; dbRetryAt = Date.now() + 30_000; }
  }
  memoryAudit = [{ actor, action, changedKeys: changed, createdAt: new Date().toISOString() }, ...memoryAudit].slice(0, 100);
  return { storage: 'memory', durable: false };
}

// Travis (primary owner account) AND every Root Operator Simulator owner on
// the allowlist (Nicole Courtorielle, Justin Thomas, Mitchell Keenan, Ariel
// Rose, Colin Bartlett, Michael Bartlett) share the same panel-edit scope, so operators can update panels when
// Travis is not around. Travis can reset defaults anytime and revoke an
// operator via OPERATOR_OWNER_ALLOWLIST. Audit records name + email + via.
function editor(req: express.Request): { email: string; name: string; via: string; actor: string } | null {
  const s = sessionFromRequest(req);
  if (s?.role === 'owner') {
    const email = s.email.toLowerCase();
    return { email, name: 'Travis Bartlett (primary owner)', via: 'owner-account', actor: `Travis Bartlett <${email}> via owner-account` };
  }
  const op = operatorSessionFromRequest(req);
  if (op) return { email: op.email, name: op.name, via: 'root-operator', actor: `${op.name} <${op.email}> via root-operator` };
  return null;
}

const ADDR = /^0x[a-fA-F0-9]{40}$/;
const num = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;
const str = (v: unknown, max = 80) =>
  typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= max ? v.trim() : null;

export function validatePanelSettings(input: unknown): { settings?: PanelSettings; error?: string } {
  if (!input || typeof input !== 'object') return { error: 'Settings object required.' };
  const raw = JSON.stringify(input).toLowerCase();
  if (/gate3|gate_3|kraken.*(key|secret)|owner_api_token|secret|password|mnemonic|seed/.test(raw)) {
    return { error: 'Gate 3, Kraken keys and secrets are never editable from panels.' };
  }
  const i = input as Record<string, any>;
  if (!Array.isArray(i.supportedAssets) || i.supportedAssets.length < 1 || i.supportedAssets.length > 30) {
    return { error: 'supportedAssets must be 1-30 rows.' };
  }
  const assets: SupportedAsset[] = [];
  for (const a of i.supportedAssets) {
    const symbol = str(a?.symbol, 12); const name = str(a?.name, 80);
    const decimals = num(a?.decimals, 0, 36);
    if (!symbol || !/^[A-Za-z0-9-]+$/.test(symbol) || !name || !ADDR.test(String(a?.address || '')) ||
        decimals === null || !Number.isInteger(decimals) || typeof a?.enabled !== 'boolean') {
      return { error: `Invalid supported asset row: ${symbol || '(no symbol)'}. Check symbol, name, 0x address, decimals 0-36, enabled.` };
    }
    assets.push({ symbol: symbol.toUpperCase(), name, address: String(a.address), decimals, enabled: a.enabled });
  }
  if (new Set(assets.map((a) => a.symbol)).size !== assets.length) return { error: 'Duplicate asset symbols.' };
  const w = i.wrappers || {};
  if (!ADDR.test(String(w.AGW || '')) || !ADDR.test(String(w.AGWE || '')) || !ADDR.test(String(w.AGWB || ''))) {
    return { error: 'Wrapper addresses AGW/AGWE/AGWB must be valid 0x addresses.' };
  }
  const f = i.fees || {};
  const wrap = num(f.wrapFeePct, 0, 5); const unwrap = num(f.unwrapFeePct, 0, 5);
  const cash = num(f.cashOutServiceFeePct, 0, 10); const interac = num(f.krakenInteracFeeCad, 0, 100);
  if (wrap === null || unwrap === null || cash === null || interac === null) {
    return { error: 'Fees out of range: wrap/unwrap 0-5% (contract cap), cash-out service 0-10%, Interac fee $0-100.' };
  }
  const pr = i.premium || {};
  const proName = str(pr.proName, 40); const opName = str(pr.operatorName, 40);
  const proPrice = num(pr.proPriceCadMonthly, 0, 1000); const opPrice = num(pr.operatorPriceCadMonthly, 0, 1000);
  if (!proName || !opName || proPrice === null || opPrice === null) return { error: 'Premium names/prices invalid (prices $0-1000 CAD/mo).' };
  const n = i.nft || {};
  const bronze = num(n.bronzeMinAgw, 0, 1e9); const silver = num(n.silverMinAgw, 0, 1e9);
  const gold = num(n.goldMinAgw, 0, 1e9); const genesis = num(n.genesisMinAgw, 0, 1e9);
  const royalty = num(n.royaltyPct, 0, 10);
  if (bronze === null || silver === null || gold === null || genesis === null || royalty === null ||
      !(bronze <= silver && silver <= gold && gold <= genesis)) {
    return { error: 'NFT thresholds must rise Bronze ≤ Silver ≤ Gold ≤ Genesis; royalty 0-10% (contract cap).' };
  }
  const m = i.miner || {};
  const apy = num(m.simulatedApyPct, 0, 100); const apyLabel = str(m.apyLabel, 120);
  if (apy === null || !apyLabel) return { error: 'Miner simulated APY must be 0-100% with a label.' };
  return { settings: {
    supportedAssets: assets,
    wrappers: { AGW: String(w.AGW), AGWE: String(w.AGWE), AGWB: String(w.AGWB) },
    fees: { wrapFeePct: wrap, unwrapFeePct: unwrap, cashOutServiceFeePct: cash, krakenInteracFeeCad: interac },
    premium: { proName, proPriceCadMonthly: proPrice, operatorName: opName, operatorPriceCadMonthly: opPrice },
    nft: { bronzeMinAgw: bronze, silverMinAgw: silver, goldMinAgw: gold, genesisMinAgw: genesis, royaltyPct: royalty },
    miner: { simulatedApyPct: apy, apyLabel },
  } };
}

export function registerOwnerEditRoutes(app: express.Express): void {
  app.get('/api/panel-settings', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { settings, storage, durable } = await loadSettings();
    const ed = editor(req);
    res.json({ ok: true, settings, defaults: DEFAULT_PANEL_SETTINGS, canEdit: Boolean(ed),
      editor: ed ? { email: ed.email, name: ed.name, via: ed.via } : null,
      editors: 'Travis (primary owner) + Root Operator Simulator owners: Nicole Courtorielle, Justin Thomas, Mitchell Keenan, Ariel Rose, Colin Bartlett, Michael Bartlett', storage, durable,
      locked: ['Gate 3 live-money switch', 'Kraken keys', 'Secrets / owner token'],
      note: ed ? `Owner edit mode (${ed.name}): changes save to the database and are audit-logged under your name.`
               : 'Read-only. Sign in as Travis (owner) or Root Operator Simulator to edit panels.' });
  });

  app.put('/api/panel-settings', async (req, res) => {
    const ed = editor(req);
    if (!ed) { res.status(403).json({ ok: false, error: 'Owner-only: sign in as Travis (owner) or Root Operator Simulator to edit panels.' }); return; }
    const { settings, error } = validatePanelSettings(req.body?.settings);
    if (!settings) { res.status(400).json({ ok: false, error }); return; }
    const before = (await loadSettings()).settings;
    const changed = (Object.keys(settings) as Array<keyof PanelSettings>)
      .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(settings[k]));
    const info = await saveSettings(settings, ed.actor, 'update', changed);
    res.json({ ok: true, settings, changedKeys: changed, ...info,
      note: 'Saved. Fee/label edits are display/config within contract caps; on-chain contract fees do not change from panels.' });
  });

  app.post('/api/panel-settings/reset', async (req, res) => {
    const ed = editor(req);
    if (!ed) { res.status(403).json({ ok: false, error: 'Owner-only: sign in as Travis (owner) or Root Operator Simulator to reset panels.' }); return; }
    const settings = structuredClone(DEFAULT_PANEL_SETTINGS);
    const info = await saveSettings(settings, ed.actor, 'reset-to-defaults', Object.keys(settings));
    res.json({ ok: true, settings, ...info, note: 'Reset to defaults and audit-logged.' });
  });

  app.get('/api/panel-settings/audit', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!editor(req)) { res.status(403).json({ ok: false, error: 'Owner-only audit log.' }); return; }
    const p = await pool();
    if (p) {
      try {
        const r = await p.query('SELECT actor, action, changed_keys, created_at FROM alpha_panel_audit ORDER BY id DESC LIMIT 50');
        res.json({ ok: true, storage: 'postgres', durable: true,
          audit: r.rows.map((x: any) => ({ actor: x.actor, action: x.action, changedKeys: x.changed_keys, createdAt: new Date(x.created_at).toISOString() })) });
        return;
      } catch { dbReady = false; }
    }
    res.json({ ok: true, storage: 'memory', durable: false, audit: memoryAudit });
  });
}
