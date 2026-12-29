import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Briefcase,
  Globe,
  Coins,
  CreditCard,
  ExternalLink,
  Eye,
  Hammer,
  KeyRound,
  LayoutDashboard,
  Plug,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';

/**
 * Quantum Oracle Suite — unified portal entry inside Alpha Genesis.
 *
 * One front door, two live services: Alpha Genesis and Quantum Oracle keep
 * their own backends/hosting. This section links to (and can embed) the
 * Oracle service; it does not merge, move, or delete either app, and it
 * never carries keys or secrets between them.
 */
export const QUANTUM_ORACLE_BASE_URL = 'https://ai-driven-development.onrender.com';

type OracleDestination = {
  id: string;
  label: string;
  description: string;
  url: string;
  icon: typeof Sparkles;
  badge?: string;
};

const ORACLE_DESTINATIONS: OracleDestination[] = [
  {
    id: 'hud',
    label: 'Oracle HUD',
    description: 'Quantum Oracle home: chat, status, owner sign-in and suite overview.',
    url: `${QUANTUM_ORACLE_BASE_URL}/`,
    icon: LayoutDashboard,
    badge: 'Start here',
  },
  {
    id: 'tools',
    label: 'Tools',
    description: 'Image, video, voice, notepad, PDF, clients/CRM and server/database tools.',
    url: `${QUANTUM_ORACLE_BASE_URL}/tools`,
    icon: Wrench,
  },
  {
    id: 'preview',
    label: 'Preview',
    description: 'Preview approved Oracle builds and creations in a sandboxed page.',
    url: `${QUANTUM_ORACLE_BASE_URL}/preview`,
    icon: Eye,
  },
  {
    id: 'business',
    label: 'Business',
    description: 'Business intake, offers, leads and official Canada.ca CRA/GST-HST links.',
    url: `${QUANTUM_ORACLE_BASE_URL}/business`,
    icon: Briefcase,
  },
  {
    id: 'subscriptions',
    label: 'Subscriptions',
    description: 'Builder/Studio subscription plans. Stripe may still be not-configured.',
    url: `${QUANTUM_ORACLE_BASE_URL}/business#subscriptions`,
    icon: CreditCard,
  },
  {
    id: 'monetize',
    label: 'Monetize',
    description: 'Creator app monetization setup (70/30 default split) on the Business page.',
    url: `${QUANTUM_ORACLE_BASE_URL}/business#monetize`,
    icon: Coins,
  },
  {
    id: 'builder',
    label: 'Builder',
    description: 'Owner-gated builder on the Oracle HUD: imagination into blueprints/creations.',
    url: `${QUANTUM_ORACLE_BASE_URL}/#builder`,
    icon: Hammer,
    badge: 'Owner-gated',
  },
  {
    id: 'connectors',
    label: 'Connectors',
    description: 'Connector registry on the Oracle HUD for apps, websites, APIs and webhooks.',
    url: `${QUANTUM_ORACLE_BASE_URL}/#connectors`,
    icon: Plug,
  },
  {
    id: 'api-keys',
    label: 'API Keys',
    description: 'Owner-only Oracle API key generator on the Oracle HUD. Keys are shown once there — never paste them here or in chat.',
    url: `${QUANTUM_ORACLE_BASE_URL}/#api-keys`,
    icon: KeyRound,
    badge: 'Owner-only',
  },
];

const panelClass =
  'glass-panel rounded-2xl border border-slate-200/70 bg-white/60 shadow-sm backdrop-blur-xl dark:border-slate-700/60 dark:bg-slate-900/50';

function HonestStatusNote() {
  return (
    <div
      className={`${panelClass} flex items-start gap-3 border-amber-400/50 px-4 py-3 text-xs leading-relaxed text-slate-700 dark:text-slate-200`}
      role="note"
    >
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
      <p>
        <strong className="font-semibold">Honest status:</strong> Quantum Oracle runs as its own
        separate live service/backend — this portal links and embeds it, nothing was merged or
        deleted. Oracle owner claim and its GitHub / Render / Stripe keys may still show
        not-configured until they are set in Oracle&apos;s own Render settings. Alpha Genesis
        paper/demo/testnet labels are unchanged: nothing here turns paper trading or demo pools
        into live money.
      </p>
    </div>
  );
}

/** Unified home hero: futuristic 5D deep-space scene, no panels/cards/boxes.
 * Same visual language as the Genesis Clearing Technologies page (/genesis)
 * until the custom domain is added. Headline, doors and buttons float
 * directly in the scene; sections flow as open space. */
function FiveDScene() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const COLORS = ['#7dd3fc', '#c4b5fd', '#6ee7b7', '#fde68a', '#ffffff'];
    let W = 0, H = 0, raf = 0, mx = 0, my = 0, tx = 0, ty = 0;
    let layers: { depth: number; pts: { x: number; y: number; r: number; c: string; p: number; s: number }[] }[] = [];
    const build = () => {
      const rect = canvas.parentElement?.getBoundingClientRect();
      W = canvas.width = Math.max(320, Math.floor(rect?.width || window.innerWidth));
      H = canvas.height = Math.max(480, Math.floor(rect?.height || window.innerHeight));
      const counts = W < 700 ? [26, 22, 16, 11, 7] : [70, 58, 44, 30, 18];
      layers = counts.map((n, li) => ({
        depth: (li + 1) / 5,
        pts: Array.from({ length: n }, (_, i) => ({
          x: Math.random() * W, y: Math.random() * H,
          r: 0.6 + li * 0.55 + Math.random() * 1.4,
          c: COLORS[(i + li) % COLORS.length],
          p: Math.random() * 6.28, s: 0.25 + Math.random() * 0.7,
        })),
      }));
    };
    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);
      mx += (tx - mx) * 0.045; my += (ty - my) * 0.045;
      layers.forEach((layer) => {
        const ox = mx * 46 * layer.depth, oy = my * 34 * layer.depth;
        layer.pts.forEach((pt) => {
          const y = pt.y + oy + (reduced ? 0 : Math.sin(t * 0.0004 * pt.s + pt.p) * 7 * layer.depth);
          const tw = reduced ? 0.85 : 0.55 + 0.45 * Math.sin(t * 0.001 * pt.s + pt.p);
          // glowing light trail behind deeper particles
          if (layer.depth > 0.55 && !reduced) {
            ctx.globalAlpha = tw * 0.28; ctx.strokeStyle = pt.c; ctx.lineWidth = pt.r * 0.7;
            ctx.beginPath(); ctx.moveTo(pt.x + ox - 26 * layer.depth, y + 10 * layer.depth);
            ctx.lineTo(pt.x + ox, y); ctx.stroke();
          }
          ctx.globalAlpha = tw * (0.35 + layer.depth * 0.65);
          ctx.fillStyle = pt.c; ctx.beginPath();
          ctx.arc(pt.x + ox, y, pt.r, 0, 6.283); ctx.fill();
        });
      });
      ctx.globalAlpha = 1;
      if (!reduced) raf = requestAnimationFrame(draw);
    };
    const onResize = () => { build(); if (reduced) draw(0); };
    const onPointer = (e: PointerEvent) => { tx = e.clientX / window.innerWidth - 0.5; ty = e.clientY / window.innerHeight - 0.5; };
    const onVis = () => { if (document.hidden) cancelAnimationFrame(raf); else if (!reduced) raf = requestAnimationFrame(draw); };
    build(); draw(0);
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 h-full w-full" />;
}

const homeStyles = `
@keyframes agFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-14px)}}
@keyframes agSpin{to{transform:rotateX(68deg) rotateZ(360deg)}}
.ag-orb{animation:agFloat 7s ease-in-out infinite}
.ag-orb::before,.ag-orb::after{content:"";position:absolute;inset:-26px;border-radius:50%;border:1px solid rgba(125,211,252,.55);transform:rotateX(68deg);animation:agSpin 16s linear infinite}
.ag-orb::after{inset:-44px;border-color:rgba(196,181,253,.4);animation-duration:26s;animation-direction:reverse}
@media (prefers-reduced-motion:reduce){.ag-orb,.ag-orb::before,.ag-orb::after{animation:none}}
`;

export function QuantumOracleHomeCard({
  onOpen,
  onOpenAlpha,
  onOpenGrowth,
}: {
  onOpen: () => void;
  onOpenAlpha: () => void;
  onOpenGrowth: () => void;
}) {
  const btn =
    'inline-flex items-center justify-center gap-2 rounded-full px-6 py-3.5 text-base font-extrabold text-[#04101f] shadow-[0_0_34px_rgba(125,211,252,.55)] transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300';
  const btnAlt =
    'inline-flex items-center justify-center gap-2 rounded-full border border-sky-300/70 px-6 py-3.5 text-base font-bold text-sky-100 shadow-[0_0_24px_rgba(56,189,248,.35)] transition hover:bg-sky-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300';
  const row =
    'flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 border-t border-sky-200/25 px-1 py-7 text-left last:border-b';
  const go =
    'whitespace-nowrap font-extrabold text-sky-300 [text-shadow:0_0_16px_rgba(56,189,248,.7)] hover:text-white hover:underline';
  return (
    <section
      className="relative mb-6 overflow-hidden rounded-none bg-[#02040d] px-5 py-10 text-center text-slate-100 sm:px-8"
      aria-label="Unified home — Alpha Genesis, Quantum Oracle and Northwave"
    >
      <style>{homeStyles}</style>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-[20%]"
        style={{
          background:
            'radial-gradient(38% 30% at 22% 28%,rgba(56,189,248,.20),transparent 70%),radial-gradient(34% 28% at 78% 22%,rgba(167,139,250,.18),transparent 70%),radial-gradient(40% 34% at 62% 82%,rgba(52,211,153,.12),transparent 70%),radial-gradient(26% 22% at 40% 64%,rgba(251,191,36,.10),transparent 70%)',
        }}
      />
      <FiveDScene />
      <div className="relative z-10 mx-auto max-w-4xl">
        <nav aria-label="Connected worlds" className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-[13px] uppercase tracking-[.14em]">
          <button type="button" onClick={onOpenAlpha} className="text-sky-200 [text-shadow:0_0_14px_rgba(56,189,248,.65)] hover:text-white hover:underline">Alpha Genesis</button>
          <button type="button" onClick={onOpen} className="text-sky-200 [text-shadow:0_0_14px_rgba(56,189,248,.65)] hover:text-white hover:underline">Quantum Oracle</button>
          <a href={`${QUANTUM_ORACLE_BASE_URL}/business`} target="_blank" rel="noopener noreferrer" className="text-sky-200 [text-shadow:0_0_14px_rgba(56,189,248,.65)] hover:text-white hover:underline">Northwave</a>
          <button type="button" onClick={onOpenGrowth} className="text-sky-200 [text-shadow:0_0_14px_rgba(56,189,248,.65)] hover:text-white hover:underline">AI Brain · Premium</button>
          <a href="/genesis" className="text-sky-200 [text-shadow:0_0_14px_rgba(56,189,248,.65)] hover:text-white hover:underline">Genesis Page</a>
        </nav>

        <div className="flex min-h-[72vh] flex-col items-center justify-center py-14">
          <div className="text-xs uppercase tracking-[.34em] text-sky-300 [text-shadow:0_0_18px_rgba(56,189,248,.8)]">
            One doorway · Every world connected · Owner Travis Bartlett
          </div>
          <h2 className="mt-5 bg-gradient-to-r from-white via-sky-300 to-violet-300 bg-clip-text text-5xl font-black leading-[.98] tracking-tight text-transparent drop-shadow-[0_0_26px_rgba(56,189,248,.35)] sm:text-7xl">
            Genesis Clearing
            <br />
            Technologies
          </h2>
          <p className="mt-3 text-base tracking-[.08em] text-sky-100 [text-shadow:0_2px_18px_#000] sm:text-xl">
            genesisclearingtechnologies.net · Alpha Genesis · Quantum Oracle · Northwave
          </p>
          <div
            aria-hidden="true"
            className="ag-orb relative mx-auto my-10 h-32 w-32 rounded-full sm:h-[150px] sm:w-[150px]"
            style={{
              background:
                'radial-gradient(circle at 34% 30%,#fff 0 4%,#7dd3fc 16%,#2563eb 42%,#1e1b4b 72%,transparent 74%)',
              boxShadow: '0 0 70px rgba(56,189,248,.75),0 0 150px rgba(167,139,250,.45)',
            }}
          />
          <p className="mx-auto max-w-2xl text-lg leading-relaxed text-slate-200 [text-shadow:0_2px_16px_#000] sm:text-[22px]">
            Step into the 5D future Travis Bartlett is building — Alpha Genesis markets and AI,
            the Quantum Oracle builder suite, and Northwave business, all connected from this one
            page. No panels. No boxes. Just open space and light.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3.5">
            <button type="button" onClick={onOpenAlpha} className={`${btn} bg-gradient-to-r from-sky-300 to-violet-400`}>
              <Globe className="h-5 w-5" aria-hidden="true" /> Enter Alpha Genesis
            </button>
            <button type="button" onClick={onOpen} className={btnAlt}>
              <Sparkles className="h-5 w-5" aria-hidden="true" /> Open Quantum Oracle
            </button>
            <a href="#selections" className={btnAlt}>
              Best Advertising Selections
            </a>
          </div>
        </div>

        <div className="pb-6">
          <h3 className="text-4xl font-black [text-shadow:0_0_30px_rgba(167,139,250,.55)] sm:text-5xl">Everything, connected</h3>
          <p className="mx-auto mt-3 max-w-2xl leading-relaxed text-slate-300 [text-shadow:0_2px_14px_#000]">
            Every door is live. Alpha Genesis and Quantum Oracle keep their own services and
            backends — this page is the shared front door, nothing merged away or deleted.
          </p>
          <div className="mx-auto mt-10 max-w-3xl">
            <div className={row}>
              <h4 className="text-2xl font-extrabold sm:text-3xl">Alpha Genesis</h4>
              <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">Markets, multi-chain wallet, stocks &amp; bots, AGW wrap and the Interledger Trading Zone. Paper/demo trading, honest labels.</p>
              <button type="button" onClick={onOpenAlpha} className={go}>Enter →</button>
            </div>
            <div className={row}>
              <h4 className="text-2xl font-extrabold sm:text-3xl">AI Brain &amp; Premium</h4>
              <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">Talk with Alpha&apos;s AI Brain, join the waitlist, climb the paper leaderboard. Alpha Pro $19 CAD/mo · Operator $49 CAD/mo — premium tool access, not a trading deposit.</p>
              <button type="button" onClick={onOpenGrowth} className={go}>Talk &amp; join →</button>
            </div>
            <div className={row}>
              <h4 className="text-2xl font-extrabold sm:text-3xl">Quantum Oracle</h4>
              <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">The builder suite inside Alpha: blueprint ideas, preview creations, connect tools, mint API keys.</p>
              <button type="button" onClick={onOpen} className={go}>Build →</button>
            </div>
            <div className={row}>
              <h4 className="text-2xl font-extrabold sm:text-3xl">Northwave</h4>
              <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">Travis Bartlett&apos;s company door: business intake, subscriptions and creator monetization in the Oracle Business hub.</p>
              <a href={`${QUANTUM_ORACLE_BASE_URL}/business`} target="_blank" rel="noopener noreferrer" className={go}>Open business →</a>
            </div>
            <div className={row}>
              <h4 className="text-2xl font-extrabold sm:text-3xl">Waitlist &amp; Leaderboard</h4>
              <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">Reserve your spot, refer friends, and compete on paper trading only — no real money at risk.</p>
              <button type="button" onClick={onOpenGrowth} className={go}>Join free →</button>
            </div>
            <div className={row}>
              <h4 className="text-2xl font-extrabold sm:text-3xl">Genesis Clearing Technologies</h4>
              <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">The 5D advertising page for genesisclearingtechnologies.net, ready for the custom domain.</p>
              <a href="/genesis" className={go}>Visit →</a>
            </div>
          </div>

          <div id="selections" className="scroll-mt-24 pb-2 pt-16">
            <h3 className="text-4xl font-black [text-shadow:0_0_30px_rgba(167,139,250,.55)] sm:text-5xl">Best advertising selections</h3>
            <p className="mx-auto mt-3 max-w-2xl leading-relaxed text-slate-300 [text-shadow:0_2px_14px_#000]">The picks worth putting in front of the world first.</p>
            <div className="mx-auto mt-10 max-w-3xl">
              <div className={row}>
                <h4 className="text-2xl font-extrabold sm:text-3xl">Alpha Pro</h4>
                <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">More Alpha Genesis tool access, premium limits and AI Brain power. Premium payment — not a trading deposit.</p>
                <span className="text-2xl font-black text-amber-200 [text-shadow:0_0_22px_rgba(251,191,36,.55)] sm:text-3xl">$19 CAD/mo</span>
                <button type="button" onClick={onOpenGrowth} className={go}>Get Alpha Pro →</button>
              </div>
              <div className={row}>
                <h4 className="text-2xl font-extrabold sm:text-3xl">Operator</h4>
                <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">The full operator tier for power users running the whole Alpha Genesis toolkit.</p>
                <span className="text-2xl font-black text-amber-200 [text-shadow:0_0_22px_rgba(251,191,36,.55)] sm:text-3xl">$49 CAD/mo</span>
                <button type="button" onClick={onOpenGrowth} className={go}>Get Operator →</button>
              </div>
              <div className={row}>
                <h4 className="text-2xl font-extrabold sm:text-3xl">Oracle Builder</h4>
                <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">Describe it, blueprint it, preview it. Games, websites, software and inventions start in Quantum Oracle.</p>
                <button type="button" onClick={onOpen} className={go}>Start building →</button>
              </div>
              <div className={row}>
                <h4 className="text-2xl font-extrabold sm:text-3xl">Northwave Services</h4>
                <p className="min-w-[240px] flex-1 leading-relaxed text-slate-300 [text-shadow:0_2px_12px_#000]">Business intake and creator monetization through the Northwave hub in Quantum Oracle.</p>
                <a href={`${QUANTUM_ORACLE_BASE_URL}/business`} target="_blank" rel="noopener noreferrer" className={go}>Work with Northwave →</a>
              </div>
            </div>
          </div>
          <p className="mx-auto mt-12 max-w-2xl leading-relaxed text-amber-200 [text-shadow:0_2px_14px_#000]">
            Honest labels, always: paper/demo trading stays paper/demo. AGW is demo/testnet with
            no real market yet. Premium pays for tool access, not a trading deposit. No profit
            promises — ever.
          </p>
          <p className="mt-10 text-sm leading-loose text-slate-400">
            Genesis Clearing Technologies · Owner Travis Bartlett · Northwave Automation
          </p>
        </div>
      </div>
    </section>
  );
}

export function QuantumOraclePortal({ onBackHome }: { onBackHome: () => void }) {
  const [embedded, setEmbedded] = useState<OracleDestination>(ORACLE_DESTINATIONS[0]);
  const [frameLoaded, setFrameLoaded] = useState(false);

  const embedDestination = (destination: OracleDestination) => {
    setFrameLoaded(false);
    setEmbedded(destination);
    document
      .getElementById('quantum-oracle-embed')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-6">
      {/* Unified portal header */}
      <section className={`${panelClass} px-5 py-6 sm:px-7`} aria-label="Quantum Oracle Suite">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-sky-600 dark:text-sky-300">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          Unified Portal · Owner Travis Bartlett
        </div>
        <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50 sm:text-3xl">
          Quantum Oracle Suite
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          Alpha Genesis and Quantum Oracle, together in one app/website. Alpha Genesis keeps its
          markets, wallet, paper trading and chain tools; Quantum Oracle adds the builder,
          connectors, tools, preview and business suite. Both live services and backends stay
          exactly where they are — this section is the shared front door, not a destructive merge.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href={`${QUANTUM_ORACLE_BASE_URL}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky-500"
          >
            Open full Oracle
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white/70 px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors hover:bg-white dark:border-slate-600 dark:bg-slate-800/70 dark:text-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Alpha Genesis home
          </button>
        </div>
      </section>

      <HonestStatusNote />

      {/* Destination cards */}
      <section aria-label="Quantum Oracle destinations">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ORACLE_DESTINATIONS.map((destination) => {
            const Icon = destination.icon;
            const isEmbedded = embedded.id === destination.id;
            return (
              <article key={destination.id} className={`${panelClass} flex flex-col px-5 py-5`}>
                <div className="flex items-start justify-between gap-3">
                  <span className="inline-flex rounded-xl bg-sky-600/10 p-2.5 text-sky-600 dark:bg-sky-400/10 dark:text-sky-300">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {destination.badge && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                      {destination.badge}
                    </span>
                  )}
                </div>
                <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-50">
                  {destination.label}
                </h3>
                <p className="mt-1 flex-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  {destination.description}
                </p>
                <p className="mt-2 break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {destination.url.replace('https://', '')}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => embedDestination(destination)}
                    aria-pressed={isEmbedded}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                      isEmbedded
                        ? 'bg-sky-600 text-white'
                        : 'border border-sky-600/40 bg-sky-600/10 text-sky-700 hover:bg-sky-600/20 dark:text-sky-200'
                    }`}
                  >
                    {isEmbedded ? 'Showing below' : 'Open inside Alpha'}
                  </button>
                  <a
                    href={destination.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white/70 px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-white dark:border-slate-600 dark:bg-slate-800/70 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    Open full page
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Embedded Oracle entry with a clear full-page fallback */}
      <section
        id="quantum-oracle-embed"
        className={`${panelClass} scroll-mt-24 overflow-hidden`}
        aria-label={`Embedded Quantum Oracle: ${embedded.label}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-4 dark:border-slate-700/60">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-50">
              {embedded.label} — inside Alpha Genesis
            </h3>
            <p className="break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {embedded.url}
            </p>
          </div>
          <a
            href={embedded.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky-500"
          >
            Open full Oracle
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
        <p className="px-5 py-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {frameLoaded
            ? 'If anything inside the frame does not load, sign in, or work on your phone, tap “Open full Oracle” above — the full Oracle site always works on its own.'
            : 'Loading Quantum Oracle inside Alpha Genesis… If this frame stays blank or your browser blocks embedding, tap “Open full Oracle” above — that always works.'}
        </p>
        <iframe
          key={embedded.url}
          src={embedded.url}
          title={`Quantum Oracle — ${embedded.label}`}
          loading="lazy"
          onLoad={() => setFrameLoaded(true)}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
          allow="clipboard-write; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          className="h-[70vh] min-h-[480px] w-full border-0 bg-white"
        />
      </section>
    </div>
  );
}
