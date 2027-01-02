import { useEffect, useMemo, useState, type CSSProperties } from 'react';

// Alpha Genesis Wrapped NFTs — DEMO / TESTNET simulation panel.
// Minting is simulated from demo AGW wrap activity: no blockchain
// transaction, no real money, no gas. The ERC-721 contract source is in
// contracts/AlphaGenesisWrappedNFT.sol and is NOT deployed yet. Royalty is
// 5% EIP-2981 configuration to Travis / treasury only — nothing is
// collected until a real mainnet contract exists. No profit or resale
// value is promised.

interface NftTierStatus {
  id: string;
  name: string;
  minWrapAgw: number;
  supplyCap: number;
  minted: number;
  remaining: number;
  art: { core: string; ring: string; glow: string; label: string };
}

interface NftStatus {
  ok: boolean;
  tiers: NftTierStatus[];
  totalMinted: number;
  royalty: { pct: number; receiver: string | null; receiverLabel: string; collected: boolean; note: string };
  contract: { deployed: boolean; address: string | null; source: string; plannedNetwork: string; note: string };
  storage: string;
  durable: boolean;
  storageNote: string;
  note: string;
}

interface NftMint {
  tokenId: number;
  tier: string;
  tierName: string;
  wrapAmountAgw: number;
  ownerLabel: string;
  walletAddress: string | null;
  artSeed: string;
  traits: { hueShift: number; orbitRings: number; facets: number; spinSeconds: number };
  simulatedTxHash: string;
  mintedAt: string;
}

const FALLBACK_TIERS: NftTierStatus[] = [
  { id: 'bronze', name: 'Bronze Wrap', minWrapAgw: 1, supplyCap: 10000, minted: 0, remaining: 10000, art: { core: '#b45309', ring: '#f59e0b', glow: 'rgba(245,158,11,0.55)', label: 'Bronze 5D coin' } },
  { id: 'silver', name: 'Silver Wrap', minWrapAgw: 10, supplyCap: 5000, minted: 0, remaining: 5000, art: { core: '#64748b', ring: '#e2e8f0', glow: 'rgba(226,232,240,0.55)', label: 'Silver 5D coin' } },
  { id: 'gold', name: 'Gold Wrap', minWrapAgw: 100, supplyCap: 1000, minted: 0, remaining: 1000, art: { core: '#a16207', ring: '#facc15', glow: 'rgba(250,204,21,0.65)', label: 'Gold 5D coin' } },
  { id: 'genesis5d', name: '5D Genesis', minWrapAgw: 1000, supplyCap: 250, minted: 0, remaining: 250, art: { core: '#6d28d9', ring: '#22d3ee', glow: 'rgba(34,211,238,0.75)', label: '5D Genesis coin' } },
];

function CoinArt({ tier, mint, size = 92 }: { tier: NftTierStatus; mint?: NftMint; size?: number }) {
  const rings = mint?.traits.orbitRings ?? 3;
  const spin = mint?.traits.spinSeconds ?? 9;
  const hue = mint?.traits.hueShift ?? 0;
  return (
    <div
      aria-label={tier.art.label}
      style={{
        position: 'relative', width: size, height: size, margin: '0 auto',
        filter: `hue-rotate(${hue}deg) drop-shadow(0 0 14px ${tier.art.glow})`,
      }}
    >
      {Array.from({ length: rings }).map((_, i) => (
        <div
          key={i}
          style={{
            position: 'absolute', inset: `${i * 7}%`, borderRadius: '50%',
            border: `2px solid ${tier.art.ring}`, opacity: 0.85 - i * 0.18,
            transform: `rotateX(62deg) rotateZ(${i * 38}deg)`,
            animation: `agwNftSpin ${spin + i * 3}s linear infinite${i % 2 ? ' reverse' : ''}`,
          }}
        />
      ))}
      <div
        style={{
          position: 'absolute', inset: '16%', borderRadius: '50%',
          background: `radial-gradient(circle at 32% 28%, #ffffff 0%, ${tier.art.ring} 26%, ${tier.art.core} 62%, #020617 115%)`,
          border: `2px solid ${tier.art.ring}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: '#020617', fontWeight: 900, fontSize: Math.max(11, size / 6),
          textShadow: '0 1px 0 rgba(255,255,255,0.65)',
        }}
      >
        AGW
      </div>
    </div>
  );
}

export function WrappedNftPanel() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<NftStatus | null>(null);
  const [gallery, setGallery] = useState<NftMint[]>([]);
  const [wrapAmount, setWrapAmount] = useState('100');
  const [ownerLabel, setOwnerLabel] = useState('');
  const [walletAddress, setWalletAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [lastMint, setLastMint] = useState<NftMint | null>(null);

  const tiers = status?.tiers?.length ? status.tiers : FALLBACK_TIERS;
  const amount = Number(wrapAmount);
  const previewTier = useMemo(() => {
    if (!Number.isFinite(amount)) return null;
    let match: NftTierStatus | null = null;
    for (const tier of tiers) if (amount >= tier.minWrapAgw) match = tier;
    return match;
  }, [amount, tiers]);

  async function refresh() {
    try {
      const [s, g] = await Promise.all([
        fetch('/api/nfts/status').then((r) => r.json()).catch(() => null),
        fetch('/api/nfts/gallery').then((r) => r.json()).catch(() => null),
      ]);
      if (s?.ok) setStatus(s);
      if (g?.ok && Array.isArray(g.mints)) setGallery(g.mints);
    } catch {
      /* panel keeps fallback tiers */
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function mint() {
    setMessage('');
    setBusy(true);
    try {
      const r = await fetch('/api/nfts/mint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          wrapAmountAgw: amount,
          ownerLabel: ownerLabel.trim() || undefined,
          walletAddress: walletAddress.trim() || undefined,
        }),
      });
      const d = await r.json().catch(() => null);
      if (!d?.ok) {
        setMessage(d?.error || 'Demo mint failed. Nothing was minted and no payment was taken.');
        return;
      }
      setLastMint(d.nft);
      setMessage(d.note);
      await refresh();
    } catch {
      setMessage('Could not reach the server. Nothing was minted and no payment was taken.');
    } finally {
      setBusy(false);
    }
  }

  const panelStyle: CSSProperties = {
    position: 'fixed', right: 12, bottom: 56, zIndex: 60, width: 360, maxWidth: 'calc(100vw - 24px)',
    maxHeight: 'calc(100dvh - 136px)', overflowY: 'auto', background: 'rgba(2,6,23,0.94)', color: '#e2e8f0',
    border: '1px solid #7c3aed', borderRadius: 14, padding: 14, fontSize: 13,
    boxShadow: '0 18px 50px rgba(0,0,0,.55)', backdropFilter: 'blur(8px)',
  };
  const inputStyle: CSSProperties = {
    width: '100%', margin: '4px 0 8px', padding: '8px 10px', borderRadius: 8,
    border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0', boxSizing: 'border-box',
  };
  const btnStyle: CSSProperties = {
    padding: '9px 12px', borderRadius: 8, border: 'none', background: '#7c3aed',
    color: '#fff', cursor: busy ? 'wait' : 'pointer', fontWeight: 700, width: '100%',
  };
  const badge: CSSProperties = {
    display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 800,
    background: '#451a03', color: '#fbbf24', border: '1px solid #b45309', marginRight: 6,
  };

  return (
    <>
      <style>{`@keyframes agwNftSpin { from { transform: rotateX(62deg) rotateZ(0deg); } to { transform: rotateX(62deg) rotateZ(360deg); } }`}</style>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        style={{
          position: 'fixed', right: 12, bottom: 12, zIndex: 60, padding: '8px 12px',
          borderRadius: 999, border: '1px solid #7c3aed', background: 'rgba(2,6,23,0.9)',
          color: '#c4b5fd', cursor: 'pointer', fontSize: 12, fontWeight: 700,
        }}
      >
        Wrapped NFTs · Demo
      </button>
      {open && (
        <div style={panelStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ color: '#c4b5fd' }}>Alpha Genesis Wrapped NFTs</strong>
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} style={{ background: 'transparent', color: '#94a3b8', border: 'none', cursor: 'pointer' }}>✕</button>
          </div>
          <p style={{ margin: '8px 0' }}>
            <span style={badge}>DEMO</span>
            <span style={badge}>TESTNET SIMULATION</span>
          </p>
          <p style={{ color: '#fbbf24', margin: '0 0 10px' }}>
            Minting is simulated from demo AGW wrap activity — no blockchain transaction, no real
            money, no gas. No profit or resale value is promised.
          </p>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
            {tiers.map((tier) => (
              <div
                key={tier.id}
                style={{
                  border: `1px solid ${previewTier?.id === tier.id ? tier.art.ring : '#1e293b'}`,
                  borderRadius: 10, padding: 8, textAlign: 'center',
                  background: previewTier?.id === tier.id ? 'rgba(124,58,237,0.14)' : 'transparent',
                }}
              >
                <CoinArt tier={tier} size={72} />
                <strong>{tier.name}</strong>
                <div style={{ color: '#94a3b8' }}>Wrap ≥ {tier.minWrapAgw.toLocaleString()} AGW (demo)</div>
                <div style={{ color: '#94a3b8' }}>{tier.minted.toLocaleString()} / {tier.supplyCap.toLocaleString()} demo minted</div>
              </div>
            ))}
          </div>

          <label>
            Demo AGW wrap amount
            <input
              style={inputStyle}
              type="number"
              min={1}
              step="any"
              value={wrapAmount}
              onChange={(e) => setWrapAmount(e.target.value)}
            />
          </label>
          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            {[1, 10, 100, 1000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setWrapAmount(String(preset))}
                style={{ flex: 1, padding: '6px 4px', borderRadius: 8, border: '1px solid #334155', background: '#1e293b', color: '#e2e8f0', cursor: 'pointer', fontSize: 12 }}
              >
                {preset.toLocaleString()} AGW
              </button>
            ))}
          </div>
          <label>
            Display name for the gallery (optional)
            <input style={inputStyle} placeholder="Demo Collector" maxLength={40} value={ownerLabel} onChange={(e) => setOwnerLabel(e.target.value)} />
          </label>
          <label>
            Testnet wallet address (optional label only — never sign anything here)
            <input style={inputStyle} placeholder="0x… (optional)" value={walletAddress} onChange={(e) => setWalletAddress(e.target.value)} />
          </label>

          {previewTier ? (
            <div style={{ textAlign: 'center', margin: '6px 0 10px' }}>
              <CoinArt tier={previewTier} size={104} />
              <p style={{ margin: '6px 0 0' }}>
                Your demo wrap earns the <strong>{previewTier.name}</strong> 5D coin tier.
              </p>
            </div>
          ) : (
            <p style={{ color: '#fbbf24' }}>Wrap at least 1 AGW (demo) to earn the Bronze Wrap tier.</p>
          )}

          <button type="button" style={btnStyle} disabled={busy || !previewTier} onClick={mint}>
            {busy ? 'Minting demo NFT…' : `Mint ${previewTier ? previewTier.name : ''} demo NFT — free, testnet simulation`}
          </button>

          {message && <p style={{ color: '#fbbf24' }}>{message}</p>}
          {lastMint && (
            <p style={{ color: '#94a3b8', wordBreak: 'break-all' }}>
              {lastMint.tierName} #{lastMint.tokenId} · simulated tx fingerprint {lastMint.simulatedTxHash}
              <br />(a local fingerprint, not an on-chain transaction)
            </p>
          )}

          <div style={{ borderTop: '1px solid #1e293b', marginTop: 12, paddingTop: 10 }}>
            <strong>Royalty &amp; contract — honest status</strong>
            <p style={{ color: '#94a3b8' }}>
              Royalty config: {status?.royalty.pct ?? 5}% (EIP-2981) to {status?.royalty.receiverLabel || 'Travis / Alpha Genesis treasury'}.
              {' '}{status?.royalty.note || 'Configuration only — nothing is collected in this demo.'}
            </p>
            <p style={{ color: '#94a3b8' }}>
              Contract: {status?.contract.deployed
                ? `address configured (${status.contract.address}) — this panel still mints simulated demo NFTs only.`
                : `source in ${status?.contract.source || 'contracts/AlphaGenesisWrappedNFT.sol'}, NOT deployed yet (${status?.contract.plannedNetwork || 'Sepolia testnet first'}).`}
            </p>
            <p style={{ color: status?.durable ? '#6ee7b7' : '#fbbf24' }}>
              {status?.storageNote || 'Checking demo mint storage…'}
            </p>
          </div>

          <div style={{ borderTop: '1px solid #1e293b', marginTop: 12, paddingTop: 10 }}>
            <strong>Demo gallery</strong>
            <span style={{ color: '#94a3b8' }}> — simulated mints only, not on-chain tokens</span>
            {gallery.length === 0 ? (
              <p style={{ color: '#94a3b8' }}>No demo NFTs minted yet. Be the first — it costs nothing and proves the flow.</p>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                {gallery.map((mint) => {
                  const tier = tiers.find((t) => t.id === mint.tier) || FALLBACK_TIERS[0];
                  return (
                    <div key={mint.tokenId} style={{ border: '1px solid #1e293b', borderRadius: 10, padding: 8, textAlign: 'center' }}>
                      <CoinArt tier={tier} mint={mint} size={72} />
                      <strong>{mint.tierName} #{mint.tokenId}</strong>
                      <div style={{ color: '#94a3b8' }}>{mint.wrapAmountAgw.toLocaleString()} AGW demo wrap</div>
                      <div style={{ color: '#94a3b8' }}>by {mint.ownerLabel}</div>
                      <div style={{ color: '#64748b', fontSize: 11 }}>{new Date(mint.mintedAt).toLocaleString()}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
