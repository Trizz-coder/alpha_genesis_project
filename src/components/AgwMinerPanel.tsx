import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

// Alpha Genesis AGW Miner — DEMO / TESTNET / SIMULATED staking-mining panel.
// Stake is simulated AGW from a one-time demo test-stake grant. Hashrate and
// APY are simulated display figures, not backed by real reserves. Rewards
// accrue server-side over time and claiming moves simulated AGW only — no
// real payout, no blockchain transaction, Gate 3 (live money) OFF, and no
// profit or return is promised anywhere in this panel.

interface MinerState {
  balanceAgw: number;
  stakedAgw: number;
  mining: boolean;
  accruedAgw: number;
  totalClaimedAgw: number;
  totalEarnedAgw: number;
  simulatedHashrateHps: number;
  simulatedApyPct: number;
  rewardRatePerSecondAgw: number;
  rewardRatePerDayAgw: number;
  lastClaimAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface MinerConfig {
  startingGrantAgw: number;
  simulatedApyPct: number;
  simulatedHashratePerAgwHps: number;
  minStakeAgw: number;
  claimCooldownSeconds: number;
}

interface HistoryEntry {
  id: number;
  type: string;
  amountAgw: number;
  balanceAfterAgw: number;
  stakedAfterAgw: number;
  note: string;
  createdAt: string;
}

const MINER_ID_KEY = 'alpha-genesis-demo-miner-id';

function getMinerId(): string {
  try {
    const existing = window.localStorage.getItem(MINER_ID_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing;
    const fresh =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `miner-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(MINER_ID_KEY, fresh);
    return fresh;
  } catch {
    return `miner-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

function fmtAgw(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n !== 0 && Math.abs(n) < 0.0001) return n.toFixed(8);
  return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
}

function fmtHashrate(hps: number): string {
  if (hps >= 1_000_000) return `${(hps / 1_000_000).toFixed(2)} MH/s`;
  if (hps >= 1_000) return `${(hps / 1_000).toFixed(2)} kH/s`;
  return `${hps.toLocaleString()} H/s`;
}

export function AgwMinerPanel() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<MinerState | null>(null);
  const [config, setConfig] = useState<MinerConfig | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [storageNote, setStorageNote] = useState('');
  const [durable, setDurable] = useState<boolean | null>(null);
  const [amount, setAmount] = useState('100');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [tickAccrued, setTickAccrued] = useState<number | null>(null);
  const minerIdRef = useRef<string>('');
  const stateAtRef = useRef<number>(Date.now());

  const applyResponse = useCallback((d: any) => {
    if (d?.config) setConfig(d.config);
    if (typeof d?.storageNote === 'string') setStorageNote(d.storageNote);
    if (typeof d?.durable === 'boolean') setDurable(d.durable);
    if (d?.state) {
      setState(d.state);
      stateAtRef.current = Date.now();
      setTickAccrued(d.state.accruedAgw);
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    try {
      const r = await fetch(`/api/miner/history?minerId=${encodeURIComponent(minerIdRef.current)}`, {
        credentials: 'include',
      });
      const d = await r.json().catch(() => null);
      if (d?.ok && Array.isArray(d.history)) setHistory(d.history);
    } catch {
      /* history is best-effort */
    }
  }, []);

  const init = useCallback(async () => {
    if (!minerIdRef.current) minerIdRef.current = getMinerId();
    try {
      const r = await fetch('/api/miner/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ minerId: minerIdRef.current }),
      });
      const d = await r.json().catch(() => null);
      if (d?.ok) {
        applyResponse(d);
        if (d.created) setMessage(d.note);
      } else if (d?.error) {
        setMessage(d.error);
      }
      await refreshHistory();
    } catch {
      setMessage('Could not reach the server. No simulated funds moved.');
    }
  }, [applyResponse, refreshHistory]);

  const refreshStatus = useCallback(async () => {
    if (!minerIdRef.current) return;
    try {
      const r = await fetch(`/api/miner/status?minerId=${encodeURIComponent(minerIdRef.current)}`, {
        credentials: 'include',
      });
      const d = await r.json().catch(() => null);
      if (d?.ok) applyResponse(d);
    } catch {
      /* keep last known state */
    }
  }, [applyResponse]);

  // Load config/state once so the button can show mining status, and init
  // (one-time demo grant) the first time the panel is opened.
  useEffect(() => {
    minerIdRef.current = getMinerId();
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (open && !state) void init();
    if (open) void refreshHistory();
  }, [open, state, init, refreshHistory]);

  // Poll server-settled state while open; tick the accrued figure locally
  // between polls using the server-provided rate (display only — the server
  // is the source of truth and caps every claim at what it accrued).
  useEffect(() => {
    if (!open) return;
    const poll = window.setInterval(() => void refreshStatus(), 5000);
    return () => window.clearInterval(poll);
  }, [open, refreshStatus]);

  useEffect(() => {
    if (!state?.mining) return;
    const t = window.setInterval(() => {
      const elapsed = (Date.now() - stateAtRef.current) / 1000;
      setTickAccrued(state.accruedAgw + state.rewardRatePerSecondAgw * elapsed);
    }, 500);
    return () => window.clearInterval(t);
  }, [state]);

  async function act(path: string, body: Record<string, unknown> = {}) {
    setMessage('');
    setBusy(true);
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ minerId: minerIdRef.current, ...body }),
      });
      const d = await r.json().catch(() => null);
      if (!d?.ok) {
        setMessage(d?.error || 'Demo miner action failed. Nothing changed.');
        if (d?.state) applyResponse(d);
        return;
      }
      applyResponse(d);
      setMessage(d.note || '');
      await refreshHistory();
    } catch {
      setMessage('Could not reach the server. Nothing changed and no real money moved.');
    } finally {
      setBusy(false);
    }
  }

  const amountNum = Number(amount);
  const accruedShown = tickAccrued ?? state?.accruedAgw ?? 0;
  const apy = config?.simulatedApyPct ?? state?.simulatedApyPct ?? 12;

  const panelStyle: CSSProperties = {
    position: 'fixed', right: 12, bottom: 100, zIndex: 60, width: 360, maxWidth: 'calc(100vw - 24px)',
    maxHeight: 'calc(100dvh - 180px)', overflowY: 'auto', background: 'rgba(2,6,23,0.94)', color: '#e2e8f0',
    border: '1px solid #0891b2', borderRadius: 14, padding: 14, fontSize: 13,
    boxShadow: '0 18px 50px rgba(0,0,0,.55)', backdropFilter: 'blur(8px)',
  };
  const inputStyle: CSSProperties = {
    width: '100%', margin: '4px 0 8px', padding: '8px 10px', borderRadius: 8,
    border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0', boxSizing: 'border-box',
  };
  const badge: CSSProperties = {
    display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 800,
    background: '#451a03', color: '#fbbf24', border: '1px solid #b45309', marginRight: 6,
  };
  const statBox: CSSProperties = {
    border: '1px solid #1e293b', borderRadius: 10, padding: 8, textAlign: 'center',
  };
  const actionBtn = (bg: string): CSSProperties => ({
    flex: 1, padding: '9px 8px', borderRadius: 8, border: 'none', background: bg,
    color: '#fff', cursor: busy ? 'wait' : 'pointer', fontWeight: 700, fontSize: 13,
  });

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        style={{
          position: 'fixed', right: 12, bottom: 56, zIndex: 60, padding: '8px 12px',
          borderRadius: 999, border: '1px solid #0891b2', background: 'rgba(2,6,23,0.9)',
          color: '#67e8f9', cursor: 'pointer', fontSize: 12, fontWeight: 700,
        }}
      >
        AGW Miner · Demo{state?.mining ? ' · Mining' : ''}
      </button>
      {open && (
        <div style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ color: '#67e8f9' }}>AGW Miner — Staking &amp; Mining</strong>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} style={{ background: 'transparent', color: '#94a3b8', border: 'none', cursor: 'pointer' }}>✕</button>
          </div>
          <p style={{ margin: '8px 0' }}>
            <span style={badge}>DEMO</span>
            <span style={badge}>SIMULATED</span>
            <span style={badge}>TESTNET</span>
          </p>
          <p style={{ color: '#fbbf24', margin: '0 0 10px' }}>
            Staking, hashrate, {apy}% APY and rewards here are SIMULATED with demo test stake —
            not backed by real reserves, no real payouts, and no profit or return is promised.
            Gate 3 (live money) is OFF.
          </p>

          {!state ? (
            <p style={{ color: '#94a3b8' }}>
              Setting up your demo miner… you get a one-time grant of{' '}
              {(config?.startingGrantAgw ?? 1000).toLocaleString()} simulated AGW test stake.
            </p>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 10 }}>
                <div style={statBox}>
                  <div style={{ color: '#94a3b8', fontSize: 11 }}>Demo balance</div>
                  <strong>{fmtAgw(state.balanceAgw)} AGW</strong>
                </div>
                <div style={statBox}>
                  <div style={{ color: '#94a3b8', fontSize: 11 }}>Staked (simulated)</div>
                  <strong>{fmtAgw(state.stakedAgw)} AGW</strong>
                </div>
                <div style={statBox}>
                  <div style={{ color: '#94a3b8', fontSize: 11 }}>Accrued rewards</div>
                  <strong style={{ color: '#6ee7b7' }}>{fmtAgw(accruedShown)} AGW</strong>
                </div>
                <div style={statBox}>
                  <div style={{ color: '#94a3b8', fontSize: 11 }}>Total earned (sim.)</div>
                  <strong>{fmtAgw(state.totalEarnedAgw)} AGW</strong>
                </div>
                <div style={statBox}>
                  <div style={{ color: '#94a3b8', fontSize: 11 }}>Hashrate (simulated)</div>
                  <strong>{state.mining ? fmtHashrate(state.simulatedHashrateHps) : '0 H/s'}</strong>
                </div>
                <div style={statBox}>
                  <div style={{ color: '#94a3b8', fontSize: 11 }}>APY (simulated)</div>
                  <strong>{apy}%</strong>
                  <div style={{ color: '#64748b', fontSize: 11 }}>
                    {state.mining ? `≈ ${fmtAgw(state.rewardRatePerDayAgw)} AGW/day sim.` : 'not mining'}
                  </div>
                </div>
              </div>

              <p style={{ margin: '0 0 10px', color: state.mining ? '#6ee7b7' : '#94a3b8' }}>
                {state.mining
                  ? `● Mining (simulated) — rewards accrue server-side over time on your staked demo AGW.`
                  : '○ Not mining. Stake demo AGW, then press Start Mining.'}
              </p>

              <label>
                Simulated AGW amount
                <input
                  style={inputStyle}
                  type="number"
                  min={0}
                  step="any"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                {[10, 100, 500, 1000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmount(String(preset))}
                    style={{ flex: 1, padding: '6px 4px', borderRadius: 8, border: '1px solid #334155', background: '#1e293b', color: '#e2e8f0', cursor: 'pointer', fontSize: 12 }}
                  >
                    {preset.toLocaleString()} AGW
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setAmount(String(Math.floor(state.balanceAgw)))}
                  style={{ flex: 1, padding: '6px 4px', borderRadius: 8, border: '1px solid #334155', background: '#1e293b', color: '#e2e8f0', cursor: 'pointer', fontSize: 12 }}
                >
                  Max
                </button>
              </div>

              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <button
                  type="button"
                  style={actionBtn('#0891b2')}
                  disabled={busy || !Number.isFinite(amountNum) || amountNum <= 0}
                  onClick={() => void act('/api/miner/stake', { amountAgw: amountNum })}
                >
                  Stake (simulated)
                </button>
                <button
                  type="button"
                  style={actionBtn('#334155')}
                  disabled={busy || !Number.isFinite(amountNum) || amountNum <= 0 || state.stakedAgw <= 0}
                  onClick={() => void act('/api/miner/unstake', { amountAgw: amountNum })}
                >
                  Unstake
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                {state.mining ? (
                  <button type="button" style={actionBtn('#b91c1c')} disabled={busy} onClick={() => void act('/api/miner/stop')}>
                    Stop Mining
                  </button>
                ) : (
                  <button
                    type="button"
                    style={actionBtn('#059669')}
                    disabled={busy || state.stakedAgw <= 0}
                    onClick={() => void act('/api/miner/start')}
                  >
                    Start Mining (simulated)
                  </button>
                )}
                <button
                  type="button"
                  style={actionBtn('#7c3aed')}
                  disabled={busy || accruedShown <= 0}
                  onClick={() => void act('/api/miner/claim')}
                >
                  Claim {fmtAgw(accruedShown)} AGW (sim.)
                </button>
              </div>
              <p style={{ color: '#64748b', fontSize: 11, margin: '0 0 4px' }}>
                Claims are capped server-side at what has actually accrued
                {config ? `, with a ${config.claimCooldownSeconds}s cooldown` : ''}. Claiming moves
                simulated AGW to your demo balance only — it is not a real payout.
              </p>
            </>
          )}

          {message && <p style={{ color: '#fbbf24' }}>{message}</p>}
          {storageNote && (
            <p style={{ color: durable ? '#6ee7b7' : '#fbbf24' }}>{storageNote}</p>
          )}

          <div style={{ borderTop: '1px solid #1e293b', marginTop: 12, paddingTop: 10 }}>
            <strong>Rewards &amp; activity history</strong>
            <span style={{ color: '#94a3b8' }}> — simulated AGW only</span>
            {history.length === 0 ? (
              <p style={{ color: '#94a3b8' }}>No demo miner activity yet.</p>
            ) : (
              <div style={{ marginTop: 8 }}>
                {history.map((h) => (
                  <div key={h.id} style={{ borderBottom: '1px solid #0f172a', padding: '6px 0' }}>
                    <span style={{ textTransform: 'capitalize', fontWeight: 700 }}>{h.type}</span>{' '}
                    <span style={{ color: '#6ee7b7' }}>{fmtAgw(h.amountAgw)} AGW (sim.)</span>
                    <div style={{ color: '#64748b', fontSize: 11 }}>
                      {new Date(h.createdAt).toLocaleString()} · balance {fmtAgw(h.balanceAfterAgw)} ·
                      staked {fmtAgw(h.stakedAfterAgw)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
