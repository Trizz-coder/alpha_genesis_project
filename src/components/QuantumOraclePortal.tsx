import { useState } from 'react';
import {
  ArrowLeft,
  Briefcase,
  Building2,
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

/** Unified home hero: one home screen, three doors — Alpha Genesis,
 * Quantum Oracle, and Northwave. Shown at the top of Alpha Genesis home. */
export function QuantumOracleHomeCard({
  onOpen,
  onOpenAlpha,
}: {
  onOpen: () => void;
  onOpenAlpha: () => void;
}) {
  const doorClass =
    'flex flex-col rounded-2xl border border-slate-200/70 bg-white/55 px-5 py-5 backdrop-blur-xl transition-shadow hover:shadow-md dark:border-slate-700/60 dark:bg-slate-900/45';
  return (
    <section className={`${panelClass} mb-6 px-5 py-6 sm:px-7`} aria-label="Unified home — Alpha Genesis, Quantum Oracle and Northwave">
      <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-sky-600 dark:text-sky-300">
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        Unified Portal · Owner Travis Bartlett
      </div>
      <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50 sm:text-3xl">
        One home. Three doors.
      </h2>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        Alpha Genesis, Quantum Oracle and Northwave together in one app/website. Each door opens
        its live app or section; Alpha Genesis and Quantum Oracle keep their own live services
        and backends — nothing was merged away or deleted.{' '}
        <a href="/genesis" className="font-semibold text-sky-700 hover:underline dark:text-sky-300">
          Visit the Genesis Clearing Technologies 5D page
        </a>
        .
      </p>

      <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Door 1 — Alpha Genesis */}
        <article className={doorClass}>
          <span className="inline-flex w-fit rounded-xl bg-sky-600/10 p-3 text-sky-600 dark:bg-sky-400/10 dark:text-sky-300">
            <Globe className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-lg font-bold text-slate-900 dark:text-slate-50">Alpha Genesis</h3>
          <p className="mt-1 flex-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Markets, multi-chain wallet, stocks &amp; bots (paper), AGW wrap and the
            Interledger Trading Zone — right here in this app, with honest paper/demo labels.
          </p>
          <button
            type="button"
            onClick={onOpenAlpha}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-sky-500"
          >
            Open Alpha Genesis
          </button>
          <p className="mt-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
            All existing Alpha sections stay in the menu.
          </p>
        </article>

        {/* Door 2 — Quantum Oracle */}
        <article className={doorClass}>
          <span className="inline-flex w-fit rounded-xl bg-violet-600/10 p-3 text-violet-600 dark:bg-violet-400/10 dark:text-violet-300">
            <Sparkles className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-lg font-bold text-slate-900 dark:text-slate-50">Quantum Oracle</h3>
          <p className="mt-1 flex-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            The Oracle Suite: builder, connectors, tools, preview, API keys and business —
            embedded inside Alpha, or open the full Oracle site.
          </p>
          <button
            type="button"
            onClick={onOpen}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-violet-500"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            Open Quantum Oracle Suite
          </button>
          <a
            href={`${QUANTUM_ORACLE_BASE_URL}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-violet-700 hover:underline dark:text-violet-300"
          >
            Open full Oracle
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </article>

        {/* Door 3 — Northwave */}
        <article className={doorClass}>
          <span className="inline-flex w-fit rounded-xl bg-emerald-600/10 p-3 text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300">
            <Building2 className="h-6 w-6" aria-hidden="true" />
          </span>
          <h3 className="mt-3 text-lg font-bold text-slate-900 dark:text-slate-50">Northwave</h3>
          <p className="mt-1 flex-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Travis Bartlett&apos;s company door: business intake, subscriptions and creator
            monetization. Honest label — the Northwave business hub currently lives in Quantum
            Oracle&apos;s Business section; there is no separate Northwave app yet.
          </p>
          <a
            href={`${QUANTUM_ORACLE_BASE_URL}/business`}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-emerald-500"
          >
            Open Northwave Business Hub
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
          <button
            type="button"
            onClick={onOpen}
            className="mt-2 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-300"
          >
            Or open it inside Alpha (Oracle Suite → Business)
          </button>
        </article>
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
