import { useEffect, useState, type CSSProperties } from 'react';

// Root Operator Simulator login + easy Kraken connect wizard + revenue tiers.
// Honest labels: premium checkout is gated OFF until Stripe is configured
// and enabled on the server (buttons say so and take no payment), no profit
// promises, live money only ever comes from the signed-in user's own Kraken.

interface RevenueConfig {
  wrapFeePct: number;
  krakenInteracFeeCad: number;
  cashOutServiceFeePct: number;
  premium: { id: string; name: string; priceCadMonthly: number; features: string[] }[];
  note: string;
}

interface CheckoutStatus {
  checkoutReady: boolean;
  tiers: { id: string; checkoutReady: boolean }[];
  note: string;
}

const FALLBACK: RevenueConfig = {
  wrapFeePct: 0.5,
  krakenInteracFeeCad: 10,
  cashOutServiceFeePct: 1,
  premium: [
    { id: 'free', name: 'Free', priceCadMonthly: 0, features: ['Paper trading', 'Live prices', 'Demo wallet'] },
    { id: 'pro', name: 'Alpha Pro', priceCadMonthly: 19, features: ['AI signals', 'Trading bots (paper-first)', 'Priority support'] },
    { id: 'operator', name: 'Operator', priceCadMonthly: 49, features: ['Everything in Pro', 'Advanced backtester', 'Early features'] },
  ],
  note: 'Premium checkout is not wired / Stripe is not configured yet — no payment is taken in the app.',
};

export function OperatorKrakenPanel() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'operator' | 'kraken' | 'premium'>('operator');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [operator, setOperator] = useState<{ name: string; email: string } | null>(null);
  const [message, setMessage] = useState('');
  const [step, setStep] = useState(1);
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [interacEmail, setInteracEmail] = useState('');
  const [kraken, setKraken] = useState<{ connected: boolean; balanceCad: number | null; interacEmail: string | null }>({
    connected: false,
    balanceCad: null,
    interacEmail: null,
  });
  const [revenue, setRevenue] = useState<RevenueConfig>(FALLBACK);
  const [checkout, setCheckout] = useState<CheckoutStatus | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState('');
  const [durable, setDurable] = useState<boolean | null>(null);

  const storageLabel =
    durable === true
      ? '💾 Durable database: operator password + encrypted Kraken vault survive server restarts.'
      : durable === false
        ? '⚠ Memory only right now: operator password + Kraken vault reset if the server restarts.'
        : '';

  const operatorToken = () => sessionStorage.getItem('alpha_operator_session') || '';

  useEffect(() => {
    fetch('/api/revenue/config')
      .then((r) => r.json())
      .then((d) => { if (d?.ok) setRevenue(d); })
      .catch(() => undefined);
    fetch('/api/premium/checkout/status')
      .then((r) => r.json())
      .then((d) => { if (d?.ok) setCheckout(d); })
      .catch(() => undefined);
    fetch('/api/operator/status', { headers: { 'X-Operator-Session': operatorToken() } })
      .then((r) => r.json())
      .then((d) => {
        if (d?.signedIn) setOperator({ name: d.name, email: d.email });
        if (typeof d?.durable === 'boolean') setDurable(d.durable);
      })
      .catch(() => undefined);
    refreshKraken();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refreshKraken() {
    try {
      const r = await fetch('/api/kraken-connect/status', {
        headers: { 'X-Operator-Session': operatorToken() },
        credentials: 'include',
      });
      const d = await r.json();
      if (d?.ok) {
        setKraken({ connected: Boolean(d.connected), balanceCad: d.balanceCad ?? null, interacEmail: d.interacEmail ?? null });
        if (typeof d.durable === 'boolean') setDurable(d.durable);
      }
    } catch {
      /* status stays as-is */
    }
  }

  async function operatorLogin() {
    setMessage('');
    try {
      const r = await fetch('/api/operator/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const d = await r.json();
      if (!d?.ok) {
        setMessage(d?.error || 'Login failed.');
        return;
      }
      sessionStorage.setItem('alpha_operator_session', d.token);
      if (typeof d.durable === 'boolean') setDurable(d.durable);
      setOperator({ name: d.name, email: d.email });
      setPassword('');
      setMessage(d.firstLogin ? 'Password set. Welcome, operator.' : 'Welcome back, operator.');
      refreshKraken();
    } catch {
      setMessage('Could not reach the server. Try again.');
    }
  }

  async function connectKraken() {
    setMessage('');
    try {
      const r = await fetch('/api/kraken-connect/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Operator-Session': operatorToken() },
        credentials: 'include',
        body: JSON.stringify({ apiKey, apiSecret, interacEmail }),
      });
      const d = await r.json();
      if (!d?.ok) {
        setMessage(d?.error || 'Connection failed.');
        return;
      }
      setApiKey('');
      setApiSecret('');
      if (typeof d.durable === 'boolean') setDurable(d.durable);
      setMessage(d.durable === false ? 'Your Kraken is connected (memory only — resets if the server restarts). Your money, your fees.' : 'Your Kraken is connected and saved in the database. Your money, your fees.');
      refreshKraken();
    } catch {
      setMessage('Could not reach the server. Try again.');
    }
  }

  async function startCheckout(tierId: string) {
    setMessage('');
    setCheckoutBusy(tierId);
    try {
      const r = await fetch('/api/premium/checkout/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ tier: tierId }),
      });
      const d = await r.json().catch(() => null);
      if (d?.ok && d?.checkoutUrl) {
        // Real hosted Stripe page — only reachable when the server reports
        // checkout ready (Stripe configured + explicitly enabled).
        window.location.href = d.checkoutUrl;
        return;
      }
      setMessage(d?.error || 'Checkout is not wired yet — no payment was taken.');
    } catch {
      setMessage('Could not reach the server. No payment was taken.');
    } finally {
      setCheckoutBusy('');
    }
  }

  const tierCheckoutReady = (tierId: string) =>
    Boolean(checkout?.tiers?.find((t) => t.id === tierId)?.checkoutReady);

  const panelStyle: CSSProperties = {
    position: 'fixed', left: 12, bottom: 56, zIndex: 60, width: 340, maxWidth: 'calc(100vw - 24px)',
    maxHeight: 'calc(100dvh - 136px)', overflowY: 'auto', background: 'rgba(2,6,23,0.92)', color: '#e2e8f0',
    border: '1px solid #059669', borderRadius: 14, padding: 14, fontSize: 13,
    boxShadow: '0 18px 50px rgba(0,0,0,.55)', backdropFilter: 'blur(8px)',
  };
  const inputStyle: CSSProperties = {
    width: '100%', margin: '4px 0 8px', padding: '8px 10px', borderRadius: 8,
    border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0',
  };
  const btnStyle: CSSProperties = {
    padding: '8px 12px', borderRadius: 8, border: 'none', background: '#059669',
    color: '#fff', cursor: 'pointer', fontWeight: 600,
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        style={{
          position: 'fixed', left: 12, bottom: 12, zIndex: 60, padding: '8px 12px',
          borderRadius: 999, border: '1px solid #059669', background: 'rgba(2,6,23,0.9)',
          color: '#34d399', cursor: 'pointer', fontSize: 12, fontWeight: 700,
        }}
      >
        Root Operator Simulator login
      </button>
      {open && (
        <div style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ color: '#34d399' }}>Alpha Genesis Owner &amp; Kraken</strong>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} style={{ background: 'transparent', color: '#94a3b8', border: 'none', cursor: 'pointer' }}>✕</button>
          </div>
          <div style={{ display: 'flex', gap: 6, margin: '10px 0' }}>
            {(['operator', 'kraken', 'premium'] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)} style={{ ...btnStyle, background: tab === t ? '#059669' : '#1e293b', flex: 1 }}>
                {t === 'operator' ? 'Operator' : t === 'kraken' ? 'Connect Kraken' : 'Premium'}
              </button>
            ))}
          </div>

          {storageLabel && <p style={{ color: durable ? '#6ee7b7' : '#fbbf24', margin: '0 0 8px' }}>{storageLabel}</p>}

          {tab === 'operator' && (
            <div>
              {operator ? (
                <p>Signed in as <strong>{operator.name}</strong> ({operator.email}) — Root Operator Simulator, owner screens. Live money stays locked OFF; Travis is primary owner.</p>
              ) : (
                <>
                  <p>Allowlisted operators only. First login sets your own password (6+ characters).</p>
                  <input style={inputStyle} type="email" placeholder="Operator email" value={email} onChange={(e) => setEmail(e.target.value)} />
                  <input style={inputStyle} type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
                  <button type="button" style={btnStyle} onClick={operatorLogin}>Sign in</button>
                </>
              )}
            </div>
          )}

          {tab === 'kraken' && (
            <div>
              <p><strong>Your Kraken, your bank, your money.</strong> Live trades and cash-out only ever use your own connected account — never the owner's.</p>
              {kraken.connected ? (
                <p>✅ Connected{kraken.balanceCad !== null ? ` — CAD balance $${kraken.balanceCad.toFixed(2)}` : ''}. Cash-out email: {kraken.interacEmail}</p>
              ) : (
                <>
                  <p>Step {step} of 3</p>
                  {step === 1 && (
                    <>
                      <p>Open Kraken → Settings → API → Create API key. Checkboxes: <strong>Query Funds ON, Create &amp; Modify Orders ON, Withdraw Funds OFF</strong> (turn withdraw on later only for cash-out).</p>
                      <a href="https://pro.kraken.com/app/settings/api" target="_blank" rel="noreferrer" style={{ color: '#34d399' }}>Open Kraken API page</a>
                      <div style={{ marginTop: 8 }}><button type="button" style={btnStyle} onClick={() => setStep(2)}>I made the key</button></div>
                    </>
                  )}
                  {step === 2 && (
                    <>
                      <p>Paste both values. They are encrypted on the server and never shown again. Never paste them in chat.</p>
                      <input style={inputStyle} placeholder="Kraken API key" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
                      <input style={inputStyle} type="password" placeholder="Kraken private key" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} />
                      <button type="button" style={btnStyle} onClick={() => setStep(3)}>Next: bank email</button>
                    </>
                  )}
                  {step === 3 && (
                    <>
                      <p>Interac e-Transfer email for cash-out to your bank. Fees shown before every confirm: Kraken ${revenue.krakenInteracFeeCad} Interac fee + {revenue.cashOutServiceFeePct}% Alpha Genesis service fee.</p>
                      <input style={inputStyle} type="email" placeholder="you@example.com" value={interacEmail} onChange={(e) => setInteracEmail(e.target.value)} />
                      <button type="button" style={btnStyle} onClick={connectKraken}>Connect my Kraken</button>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'premium' && (
            <div>
              {revenue.premium.map((tier) => (
                <div key={tier.id} style={{ border: '1px solid #1e293b', borderRadius: 10, padding: 10, marginBottom: 8 }}>
                  <strong>{tier.name}</strong> — {tier.priceCadMonthly === 0 ? 'Free' : `$${tier.priceCadMonthly} CAD/month`}
                  <ul style={{ margin: '6px 0 0 16px', padding: 0 }}>
                    {tier.features.map((f) => <li key={f}>{f}</li>)}
                  </ul>
                  {tier.priceCadMonthly > 0 && (
                    <button
                      type="button"
                      disabled={checkoutBusy === tier.id}
                      onClick={() => startCheckout(tier.id)}
                      style={{
                        ...btnStyle,
                        marginTop: 8,
                        width: '100%',
                        background: tierCheckoutReady(tier.id) ? '#059669' : '#1e293b',
                        color: tierCheckoutReady(tier.id) ? '#fff' : '#94a3b8',
                        cursor: checkoutBusy === tier.id ? 'wait' : 'pointer',
                      }}
                    >
                      {checkoutBusy === tier.id
                        ? 'Checking checkout…'
                        : tierCheckoutReady(tier.id)
                          ? `Upgrade to ${tier.name} — $${tier.priceCadMonthly} CAD/month via Stripe`
                          : `${tier.name} checkout not wired yet — no payment taken`}
                    </button>
                  )}
                </div>
              ))}
              <p>Wrap/unwrap fee: {revenue.wrapFeePct}%. Cash-out: Kraken ${revenue.krakenInteracFeeCad} + {revenue.cashOutServiceFeePct}% service fee.</p>
              <p style={{ color: '#94a3b8' }}>{checkout?.note || revenue.note} Paper/demo trading stays free. No profit is promised.</p>
            </div>
          )}

          {message && <p style={{ color: '#fbbf24' }}>{message}</p>}
        </div>
      )}
    </>
  );
}
