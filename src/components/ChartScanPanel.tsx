import { useEffect, useRef, useState, type CSSProperties } from 'react';

// AI Chart Scan — Travis's own chart-screenshot game plan tool (Dec 27, 2026).
// Workflow: open a chart in the app, tap "Screenshot chart in app" (or upload /
// drag-and-drop / paste a screenshot from anywhere), then "Scan chart". The
// image goes to POST /api/ai/chart-scan, which sends it to the AI Brain vision
// providers server-side (keys never reach the browser) and returns a
// structured game plan. Honest labels: AI reading of a screenshot only, not
// financial advice, no profit promises, paper/demo context, Gate 3 unchanged.

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_DIMENSION = 1600;

const btn: CSSProperties = {
  padding: '7px 10px', borderRadius: 999, cursor: 'pointer', fontSize: 12, fontWeight: 700,
  border: '1px solid rgba(56,189,248,.6)', background: 'rgba(2,6,23,.85)', color: '#38bdf8',
};

/** Downscale an image data URL so uploads stay under the server cap. */
function shrinkDataUrl(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
      if (scale === 1 && dataUrl.length < MAX_IMAGE_BYTES) { resolve(dataUrl); return; }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(dataUrl); return; }
      ctx.fillStyle = '#020617';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Capture the largest visible chart (SVG from Recharts, or a canvas) in the
 * main app area as a PNG data URL. The scan panel itself is excluded.
 */
async function captureVisibleChart(): Promise<string> {
  const candidates = Array.from(
    document.querySelectorAll<SVGSVGElement | HTMLCanvasElement>('main svg, main canvas'),
  ).filter((el) => !el.closest('[data-chart-scan]'));
  let best: SVGSVGElement | HTMLCanvasElement | null = null;
  let bestArea = 0;
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (rect.width >= 200 && rect.height >= 100 && area > bestArea) {
      best = el;
      bestArea = area;
    }
  }
  if (!best) {
    throw new Error('No chart found on this screen. Open Markets (or another chart screen) first, then screenshot.');
  }
  const rect = best.getBoundingClientRect();
  const scale = Math.min(2, MAX_DIMENSION / Math.max(rect.width, rect.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(rect.width * scale));
  canvas.height = Math.max(1, Math.round(rect.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Screenshot is not supported in this browser.');
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (best instanceof HTMLCanvasElement) {
    ctx.drawImage(best, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  }
  const clone = best.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(Math.round(rect.width)));
  clone.setAttribute('height', String(Math.round(rect.height)));
  const svgText = new XMLSerializer().serializeToString(clone);
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not render the chart screenshot.'));
      img.src = url;
    });
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ChartScanPanel() {
  const [open, setOpen] = useState(false);
  const [image, setImage] = useState('');
  const [imageName, setImageName] = useState('');
  const [note, setNote] = useState('');
  const [plan, setPlan] = useState('');
  const [provider, setProvider] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function acceptFile(file: File | null | undefined) {
    if (!file) return;
    setError(''); setPlan(''); setProvider('');
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      setError('That file is not a PNG, JPG or WebP image. Screenshot the chart and try again.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES * 2) {
      setError('That image is too large. Crop it to the chart and try again.');
      return;
    }
    try {
      const dataUrl = await shrinkDataUrl(await readFileAsDataUrl(file));
      setImage(dataUrl);
      setImageName(file.name || 'pasted-screenshot');
    } catch {
      setError('Could not read that image. Try uploading it again.');
    }
  }

  // Paste-from-clipboard while the panel is open (Ctrl+V / long-press paste).
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files || []).find((f) => f.type.startsWith('image/'));
      if (file) { e.preventDefault(); void acceptFile(file); }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [open]);

  async function screenshotChart() {
    setError(''); setPlan(''); setProvider('');
    try {
      const dataUrl = await captureVisibleChart();
      setImage(await shrinkDataUrl(dataUrl));
      setImageName('alpha-genesis-chart.png');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Screenshot failed.');
    }
  }

  function downloadScreenshot() {
    if (!image) return;
    const a = document.createElement('a');
    a.href = image;
    a.download = imageName || 'alpha-genesis-chart.png';
    a.click();
  }

  async function scanChart() {
    if (!image || busy) return;
    setBusy(true); setError(''); setPlan(''); setProvider('');
    try {
      const r = await fetch('/api/ai/chart-scan', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageDataUrl: image, note: note.trim().slice(0, 500) }),
      });
      const d = await r.json().catch(() => null);
      if (d?.ok && d.plan) {
        setPlan(String(d.plan));
        setProvider([d.provider, d.model].filter(Boolean).join(' · '));
      } else {
        setError(d?.error || `Chart scan failed (HTTP ${r.status}). No plan was generated — try again in a minute.`);
      }
    } catch {
      setError('Chart scan could not reach the server. Check your connection and try again — no plan was generated.');
    }
    setBusy(false);
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} style={{ ...btn, position: 'fixed', right: 12, bottom: 144, zIndex: 60 }}>
        AI Chart Scan · Game Plan
      </button>
    );
  }
  return (
    <div
      data-chart-scan
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); void acceptFile(e.dataTransfer.files?.[0]); }}
      style={{
        position: 'fixed', right: 12, bottom: 188, zIndex: 60, width: 380, maxWidth: 'calc(100vw - 24px)',
        maxHeight: 'calc(100dvh - 268px)', overflowY: 'auto', borderRadius: 16, padding: 14,
        border: `1px solid ${dragOver ? 'rgba(56,189,248,.95)' : 'rgba(56,189,248,.5)'}`,
        background: 'rgba(2,6,23,.96)', color: '#e2e8f0',
        boxShadow: '0 18px 50px rgba(0,0,0,.55)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ color: '#38bdf8' }}>AI Chart Scan · Game Plan</strong>
        <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 16 }}>✕</button>
      </div>
      <p style={{ fontSize: 12, color: '#94a3b8' }}>
        Screenshot a chart, let the AI Brain scan it, get a full game plan. AI reading of a
        screenshot only — not financial advice, no profit promises. Paper/demo first; live
        trading stays locked OFF behind Gate 3.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0' }}>
        <button style={btn} onClick={() => void screenshotChart()}>Screenshot chart in app</button>
        <button style={btn} onClick={() => fileRef.current?.click()}>Upload image</button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          style={{ display: 'none' }}
          onChange={(e) => { void acceptFile(e.target.files?.[0]); e.target.value = ''; }}
        />
      </div>
      <p style={{ fontSize: 11, color: '#94a3b8', margin: '2px 0 8px' }}>
        Or drag &amp; drop a screenshot here, or paste one (Ctrl+V). Open the chart screen first,
        then screenshot — the button grabs the chart behind this panel.
      </p>

      {image && (
        <div>
          <img
            src={image}
            alt="Chart screenshot to scan"
            style={{ width: '100%', borderRadius: 10, border: '1px solid rgba(56,189,248,.35)' }}
          />
          <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: '#94a3b8', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {imageName}
            </span>
            <button style={{ ...btn, padding: '5px 9px', fontSize: 11 }} onClick={downloadScreenshot}>Download</button>
            <button
              style={{ ...btn, padding: '5px 9px', fontSize: 11 }}
              onClick={() => { setImage(''); setImageName(''); setPlan(''); setProvider(''); }}
            >
              Remove
            </button>
          </div>
        </div>
      )}

      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Optional: ticker / timeframe / what you are watching"
        maxLength={500}
        style={{
          width: '100%', boxSizing: 'border-box', marginTop: 10, padding: '8px 10px', borderRadius: 10,
          border: '1px solid rgba(56,189,248,.35)', background: 'rgba(15,23,42,.9)', color: '#e2e8f0', fontSize: 12,
        }}
      />
      <button
        style={{ ...btn, width: '100%', marginTop: 8, padding: '10px 12px', fontSize: 13, opacity: image && !busy ? 1 : 0.55 }}
        disabled={!image || busy}
        onClick={() => void scanChart()}
      >
        {busy ? 'Scanning chart…' : 'Scan chart — give me the game plan'}
      </button>

      {error && (
        <div style={{ border: '1px solid rgba(248,113,113,.5)', borderRadius: 10, padding: 10, marginTop: 10, fontSize: 13, lineHeight: 1.55 }}>
          {error}
        </div>
      )}
      {plan && (
        <div style={{ border: '1px solid rgba(56,189,248,.35)', borderRadius: 10, padding: 10, marginTop: 10, fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
          <strong style={{ color: '#38bdf8' }}>Game plan</strong>
          {provider && <span style={{ color: '#94a3b8', fontSize: 11 }}> · {provider}</span>}
          {'\n'}{plan}
          <div style={{ color: '#fbbf24', fontSize: 11, marginTop: 8 }}>
            AI analysis of a screenshot only — not financial advice. No trade was placed.
            Paper/demo context; Gate 3 live trading stays OFF.
          </div>
        </div>
      )}
    </div>
  );
}
