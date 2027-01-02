import { useCallback, useEffect, useState, type CSSProperties } from 'react';

// Owner Edit panel — Travis (owner sign-in) or Root Operator Simulator can
// edit panel settings; everyone else sees read-only. Gate 3 / Kraken keys /
// secrets are never editable here.

type Settings = any;

const inputStyle: CSSProperties = {
  width: '100%', padding: '6px 8px', borderRadius: 8, border: '1px solid rgba(148,163,184,.4)',
  background: 'rgba(2,6,23,.7)', color: '#e2e8f0', fontSize: 12, boxSizing: 'border-box',
};
const labelStyle: CSSProperties = { fontSize: 11, color: '#94a3b8', display: 'block', margin: '8px 0 2px' };

export function OwnerEditPanel() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<any>(null);
  const [draft, setDraft] = useState<Settings>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [audit, setAudit] = useState<any[]>([]);

  const headers = useCallback(() => {
    const t = sessionStorage.getItem('alpha_operator_session') || '';
    return { 'Content-Type': 'application/json', ...(t ? { 'x-operator-session': t } : {}) };
  }, []);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/panel-settings', { credentials: 'include', headers: headers() });
      const d = await r.json().catch(() => null);
      if (d?.ok) { setData(d); setDraft(structuredClone(d.settings)); }
      if (d?.canEdit) {
        const a = await fetch('/api/panel-settings/audit', { credentials: 'include', headers: headers() });
        const ad = await a.json().catch(() => null);
        if (ad?.ok) setAudit(ad.audit || []);
      }
    } catch { setMsg('Could not load panel settings.'); }
  }, [headers]);

  useEffect(() => { if (open) void load(); }, [open, load]);

  const canEdit = Boolean(data?.canEdit);
  const set = (path: string, value: unknown) => {
    setDraft((prev: Settings) => {
      const next = structuredClone(prev);
      const parts = path.split('.');
      let cur = next;
      for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]];
      cur[parts[parts.length - 1]] = value;
      return next;
    });
  };
  const numField = (label: string, path: string, value: number) => (
    <div key={path}><span style={labelStyle}>{label}</span>
      <input style={inputStyle} type="number" step="any" disabled={!canEdit} value={value ?? ''}
        onChange={(e) => set(path, Number(e.target.value))} /></div>
  );
  const textField = (label: string, path: string, value: string) => (
    <div key={path}><span style={labelStyle}>{label}</span>
      <input style={inputStyle} disabled={!canEdit} value={value ?? ''}
        onChange={(e) => set(path, e.target.value)} /></div>
  );

  async function save() {
    setBusy(true); setMsg('');
    try {
      const r = await fetch('/api/panel-settings', {
        method: 'PUT', credentials: 'include', headers: headers(),
        body: JSON.stringify({ settings: draft }),
      });
      const d = await r.json().catch(() => null);
      if (d?.ok) { setMsg(`Saved (${(d.changedKeys || []).join(', ') || 'no changes'}). ${d.durable ? 'Durable in database.' : 'Memory only — database unavailable.'}`); await load(); }
      else setMsg(d?.error || 'Save failed.');
    } catch { setMsg('Save failed — network error.'); }
    setBusy(false);
  }
  async function reset() {
    setBusy(true); setMsg('');
    try {
      const r = await fetch('/api/panel-settings/reset', { method: 'POST', credentials: 'include', headers: headers() });
      const d = await r.json().catch(() => null);
      if (d?.ok) { setMsg('Reset to defaults.'); await load(); } else setMsg(d?.error || 'Reset failed.');
    } catch { setMsg('Reset failed — network error.'); }
    setBusy(false);
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} style={{
        position: 'fixed', left: 12, bottom: 100, zIndex: 60, padding: '8px 12px', borderRadius: 999,
        border: '1px solid rgba(245,158,11,.7)', background: 'rgba(2,6,23,.85)', color: '#fbbf24',
        fontSize: 12, fontWeight: 700, cursor: 'pointer',
      }}>Owner Edit · Panels</button>
    );
  }

  return (
    <div style={{
      position: 'fixed', left: 12, bottom: 144, zIndex: 60, width: 380, maxWidth: 'calc(100vw - 24px)',
      maxHeight: 'calc(100dvh - 224px)', overflowY: 'auto', borderRadius: 16, padding: 14,
      border: '1px solid rgba(245,158,11,.5)', background: 'rgba(2,6,23,.96)', color: '#e2e8f0',
      boxShadow: '0 18px 50px rgba(0,0,0,.55)',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ color: '#fbbf24' }}>Owner Edit · Panels</strong>
        <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 16 }}>✕</button>
      </div>
      <p style={{ fontSize: 12, color: '#94a3b8' }}>
        {data ? data.note : 'Loading…'} Gate 3, Kraken keys and secrets are locked — never editable here.
        {data && <> Storage: {data.storage}{data.durable ? ' (durable)' : ' (resets on restart)'}.</>}
      </p>
      {!draft && <p style={{ fontSize: 12 }}>Loading settings…</p>}
      {draft && (
        <>
          <h4 style={{ margin: '12px 0 0', fontSize: 13 }}>Supported assets</h4>
          {draft.supportedAssets.map((a: any, idx: number) => (
            <div key={idx} style={{ border: '1px solid rgba(148,163,184,.25)', borderRadius: 10, padding: 8, marginTop: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 64px', gap: 6 }}>
                <input style={inputStyle} disabled={!canEdit} value={a.symbol} aria-label="Symbol"
                  onChange={(e) => set(`supportedAssets.${idx}.symbol`, e.target.value)} />
                <input style={inputStyle} disabled={!canEdit} value={a.name} aria-label="Name"
                  onChange={(e) => set(`supportedAssets.${idx}.name`, e.target.value)} />
                <input style={inputStyle} disabled={!canEdit} type="number" value={a.decimals} aria-label="Decimals"
                  onChange={(e) => set(`supportedAssets.${idx}.decimals`, Number(e.target.value))} />
              </div>
              <input style={{ ...inputStyle, marginTop: 6 }} disabled={!canEdit} value={a.address} aria-label="Address"
                onChange={(e) => set(`supportedAssets.${idx}.address`, e.target.value)} />
              <label style={{ fontSize: 12, color: '#94a3b8', display: 'flex', gap: 6, marginTop: 6 }}>
                <input type="checkbox" disabled={!canEdit} checked={Boolean(a.enabled)}
                  onChange={(e) => set(`supportedAssets.${idx}.enabled`, e.target.checked)} /> Enabled
              </label>
            </div>
          ))}
          {canEdit && (
            <button disabled={busy} onClick={() => setDraft((p: Settings) => ({
              ...p, supportedAssets: [...p.supportedAssets,
                { symbol: 'NEW', name: 'New Asset', address: '0x0000000000000000000000000000000000000000', decimals: 18, enabled: false }],
            }))} style={{ marginTop: 8, padding: '6px 10px', borderRadius: 8, cursor: 'pointer' }}>+ Add asset</button>
          )}
          <h4 style={{ margin: '14px 0 0', fontSize: 13 }}>Wrapper contract addresses (Sepolia)</h4>
          {textField('AGW basket', 'wrappers.AGW', draft.wrappers.AGW)}
          {textField('AGWE (Ethereum)', 'wrappers.AGWE', draft.wrappers.AGWE)}
          {textField('AGWB (Bitcoin)', 'wrappers.AGWB', draft.wrappers.AGWB)}
          <h4 style={{ margin: '14px 0 0', fontSize: 13 }}>Fees (display/config, contract caps apply)</h4>
          {numField('Wrap fee % (max 5)', 'fees.wrapFeePct', draft.fees.wrapFeePct)}
          {numField('Unwrap fee % (max 5)', 'fees.unwrapFeePct', draft.fees.unwrapFeePct)}
          {numField('Cash-out service fee % (max 10)', 'fees.cashOutServiceFeePct', draft.fees.cashOutServiceFeePct)}
          {numField('Kraken Interac fee CAD', 'fees.krakenInteracFeeCad', draft.fees.krakenInteracFeeCad)}
          <h4 style={{ margin: '14px 0 0', fontSize: 13 }}>Premium tiers</h4>
          {textField('Pro tier name', 'premium.proName', draft.premium.proName)}
          {numField('Pro price CAD/mo', 'premium.proPriceCadMonthly', draft.premium.proPriceCadMonthly)}
          {textField('Operator tier name', 'premium.operatorName', draft.premium.operatorName)}
          {numField('Operator price CAD/mo', 'premium.operatorPriceCadMonthly', draft.premium.operatorPriceCadMonthly)}
          <h4 style={{ margin: '14px 0 0', fontSize: 13 }}>NFT tiers + royalty</h4>
          {numField('Bronze min AGW', 'nft.bronzeMinAgw', draft.nft.bronzeMinAgw)}
          {numField('Silver min AGW', 'nft.silverMinAgw', draft.nft.silverMinAgw)}
          {numField('Gold min AGW', 'nft.goldMinAgw', draft.nft.goldMinAgw)}
          {numField('5D Genesis min AGW', 'nft.genesisMinAgw', draft.nft.genesisMinAgw)}
          {numField('Royalty % (max 10)', 'nft.royaltyPct', draft.nft.royaltyPct)}
          <h4 style={{ margin: '14px 0 0', fontSize: 13 }}>Miner</h4>
          {numField('Simulated APY % (max 100)', 'miner.simulatedApyPct', draft.miner.simulatedApyPct)}
          {textField('APY label', 'miner.apyLabel', draft.miner.apyLabel)}
          {msg && <p style={{ fontSize: 12, color: '#fbbf24' }}>{msg}</p>}
          {canEdit ? (
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button disabled={busy} onClick={() => void save()} style={{
                flex: 1, padding: '9px 12px', borderRadius: 10, border: 'none', cursor: 'pointer',
                background: '#f59e0b', color: '#111827', fontWeight: 800,
              }}>{busy ? 'Saving…' : 'Save changes'}</button>
              <button disabled={busy} onClick={() => void reset()} style={{
                padding: '9px 12px', borderRadius: 10, cursor: 'pointer',
                border: '1px solid rgba(148,163,184,.5)', background: 'transparent', color: '#e2e8f0',
              }}>Reset defaults</button>
            </div>
          ) : (
            <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 12 }}>
              🔒 Locked — sign in as Travis (owner) or tap Root Operator Simulator login (Nicole, Justin, Mitchell, Ariel) to edit.
            </p>
          )}
          {canEdit && audit.length > 0 && (
            <>
              <h4 style={{ margin: '14px 0 0', fontSize: 13 }}>Audit log</h4>
              {audit.slice(0, 10).map((a, i) => (
                <p key={i} style={{ fontSize: 11, color: '#94a3b8', margin: '4px 0' }}>
                  {a.createdAt} · {a.actor} · {a.action} · {(a.changedKeys || []).join(', ')}
                </p>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
