import { useState, type CSSProperties } from 'react';

// AI Insights walkthrough — per-category explanations of Alpha Genesis.
// Static text always works; "Ask AI Brain" uses /api/ai/chat (Gemini with
// openrouter/free fallback) and falls back to the static text if AI is down.
// Honest labels: real-time data is real, demo/paper money is not. No profit
// promises, no financial-advice guarantees.

interface Category { id: string; title: string; label: string; body: string; ask: string }

const CATEGORIES: Category[] = [
  { id: 'markets', title: 'Markets', label: 'Live prices · Demo balances',
    body: 'Live crypto and stock prices with charts. Prices are real-time; portfolio balances and paper trades are simulated until you connect a real wallet or exchange.',
    ask: 'Explain the Markets section of Alpha Genesis in simple words, including what is live and what is demo.' },
  { id: 'wallet', title: 'Wallet', label: 'Demo until real wallet connected',
    body: 'Your multi-chain wallet view (BTC, ETH, SOL, DOT, ATOM, Alpha Zone). Demo balances are app-assigned. Never paste a seed phrase anywhere — not in chat, not in the app.',
    ask: 'Explain the Wallet section of Alpha Genesis and seed-phrase safety in simple words.' },
  { id: 'wrap', title: 'Wrap — AGW / AGWE / AGWB', label: 'Sepolia testnet · 0.5% fee',
    body: 'Two coins fused into one: AGWE wraps ETH, AGWB wraps BTC, AGW is the basket of both. Deployed on Sepolia testnet — test coins only, no real reserves locked yet. Wrap/unwrap fee 0.5%. Mainnet waits for real reserves.',
    ask: 'Explain AGW, AGWE and AGWB wrapping in Alpha Genesis, testnet status and the 0.5% fee, no profit promises.' },
  { id: 'nfts', title: 'Wrapped NFTs', label: 'Demo / testnet simulation',
    body: 'Mint a Genesis NFT tier from your AGW wrap amount: Bronze, Silver, Gold, 5D Genesis. Minting is simulated on testnet — no real money, gas, or resale value promised. Royalty config 5% to the owner on future mainnet sales.',
    ask: 'Explain the Wrapped NFTs section of Alpha Genesis, tiers and demo/testnet limits.' },
  { id: 'miner', title: 'AGW Miner', label: 'Simulated APY · No real payouts',
    body: 'Stake simulated AGW from the demo grant, start/stop mining, claim simulated rewards. Hashrate and APY are simulated display figures, not backed by real reserves. No real payout until real reserves fund it.',
    ask: 'Explain the AGW Miner in Alpha Genesis and why its APY is simulated, no profit promises.' },
  { id: 'kraken', title: 'Kraken Connect', label: 'Your Kraken · Your money · Your fees',
    body: 'Connect your own Kraken in 3 steps: open Kraken API page, paste key + private key into the encrypted server vault, add your Interac email. Live trades and cash-out use your money only. Gate 3 live trading stays locked until the owner enables it after a passed test.',
    ask: 'Explain Kraken Connect in Alpha Genesis: whose money, whose fees, and what Gate 3 locked means.' },
  { id: 'premium', title: 'Premium', label: 'Alpha Pro $19 · Operator $49 CAD/mo',
    body: 'Premium tiers unlock AI signals, paper-first trading bots and the advanced backtester. Checkout is gated — no payment is taken until Stripe is configured and enabled. Premium never guarantees profit.',
    ask: 'Explain Alpha Genesis Premium tiers, pricing and checkout status honestly.' },
  { id: 'bots', title: 'Trading Bots & AI Trading', label: 'Paper first · Live locked OFF',
    body: 'SMA/RSI signal bots and a backtester with leaderboard showing losses and drawdown, kill switch and max-loss controls. Paper trading only — live trading is locked OFF behind Gate 3.',
    ask: 'Explain the trading bots in Alpha Genesis, paper-first rules and risk controls.' },
  { id: 'cashout', title: 'Cash Out & Invest', label: 'Kraken $10 Interac + 1% service fee',
    body: 'Cash out through your own Kraken to your bank by Interac e-Transfer. Fees shown before every confirm: Kraken $10 plus 1% service fee. Your cash-out comes from your account, never the owner\u2019s.',
    ask: 'Explain Cash Out in Alpha Genesis, fees and whose account the money comes from.' },
];

const btn: CSSProperties = {
  padding: '7px 10px', borderRadius: 999, cursor: 'pointer', fontSize: 12, fontWeight: 700,
  border: '1px solid rgba(56,189,248,.6)', background: 'rgba(2,6,23,.85)', color: '#38bdf8',
};

export function AiInsightsPanel() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [aiText, setAiText] = useState('');
  const [busy, setBusy] = useState(false);
  const cat = CATEGORIES[step];

  async function askAi() {
    setBusy(true); setAiText('');
    try {
      const r = await fetch('/api/ai/chat', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ module: 'ai-insights', message: cat.ask, history: [], context: { category: cat.id } }),
      });
      const d = await r.json().catch(() => null);
      if (d?.ok && d.text) setAiText(d.text);
      else setAiText(`AI Brain unavailable right now — static guide above still applies. (${d?.error || 'no response'})`);
    } catch {
      setAiText('AI Brain unavailable right now — static guide above still applies.');
    }
    setBusy(false);
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} style={{ ...btn, position: 'fixed', right: 12, bottom: 100, zIndex: 60 }}>
        AI Insights · Tour
      </button>
    );
  }
  return (
    <div style={{
      position: 'fixed', right: 12, bottom: 144, zIndex: 60, width: 370, maxWidth: 'calc(100vw - 24px)',
      maxHeight: 'calc(100dvh - 224px)', overflowY: 'auto', borderRadius: 16, padding: 14,
      border: '1px solid rgba(56,189,248,.5)', background: 'rgba(2,6,23,.96)', color: '#e2e8f0',
      boxShadow: '0 18px 50px rgba(0,0,0,.55)',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ color: '#38bdf8' }}>AI Insights · App Walkthrough</strong>
        <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 16 }}>✕</button>
      </div>
      <p style={{ fontSize: 12, color: '#94a3b8' }}>
        The real-time data is real, the demo money isn\u2019t. No profit promises, no financial-advice guarantees.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0' }}>
        {CATEGORIES.map((c, i) => (
          <button key={c.id} onClick={() => { setStep(i); setAiText(''); }} style={{
            ...btn, padding: '5px 9px', fontSize: 11,
            background: i === step ? 'rgba(56,189,248,.25)' : 'rgba(2,6,23,.85)',
          }}>{c.title}</button>
        ))}
      </div>
      <h4 style={{ margin: '10px 0 2px', fontSize: 15 }}>{step + 1}/{CATEGORIES.length} · {cat.title}</h4>
      <p style={{ fontSize: 11, color: '#fbbf24', margin: 0 }}>{cat.label}</p>
      <p style={{ fontSize: 13, lineHeight: 1.55 }}>{cat.body}</p>
      {aiText && (
        <div style={{ border: '1px solid rgba(56,189,248,.35)', borderRadius: 10, padding: 10, fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
          <strong style={{ color: '#38bdf8' }}>AI Brain: </strong>{aiText}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button style={btn} disabled={step === 0} onClick={() => { setStep(step - 1); setAiText(''); }}>← Back</button>
        <button style={{ ...btn, flex: 1 }} disabled={busy} onClick={() => void askAi()}>
          {busy ? 'Asking AI Brain…' : 'Ask AI Brain about this'}
        </button>
        <button style={btn} disabled={step === CATEGORIES.length - 1}
          onClick={() => { setStep(step + 1); setAiText(''); }}>Next →</button>
      </div>
    </div>
  );
}
