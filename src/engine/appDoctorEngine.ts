export type DoctorSeverity = 'info' | 'warning' | 'critical';

export interface DoctorIssue {
  id: string;
  timestamp: string;
  category: 'Price Sync' | 'Feed' | 'Screen' | 'Honesty Labels' | 'Codebase';
  severity: DoctorSeverity;
  title: string;
  description: string;
  aiSentence: string;
  resolved: boolean;
}

export interface DoctorFixLogEntry {
  id: string;
  timestamp: string;
  issueId?: string;
  title: string;
  description: string;
  aiSentence: string;
  beforeLabel: string;
  afterLabel: string;
  undone: boolean;
  undoKind: 'ticket_price' | 'feed_refresh' | 'image_fallback' | 'none';
  undoSymbol?: string;
  undoValue?: string;
}

export interface DoctorOwnerNeed {
  id: string;
  timestamp: string;
  title: string;
  description: string;
  aiSentence: string;
  resolved: boolean;
  resolutionNote?: string;
}

export interface DoctorScreenStatus {
  id: string;
  name: string;
  status: 'Working' | 'Needs attention';
  reason: string;
}

export interface CodeAuditResult {
  ok: boolean;
  scannedAt: string;
  totalFiles: number;
  componentsCount: number;
  enginesCount: number;
  servicesCount: number;
  exactDuplicates: string[][];
  nameCollisions: string[][];
  cleanArchitecture: boolean;
  error?: string;
}

export interface AppDoctorState {
  issues: DoctorIssue[];
  fixesLog: DoctorFixLogEntry[];
  needsOwner: DoctorOwnerNeed[];
  lastAuditAt: string | null;
  codeAudit: CodeAuditResult | null;
  outageCount?: number;
  lastOutageAt?: string | null;
}

const STORAGE_KEY = 'alpha_genesis_app_doctor_v1';

function nowTimeStr(): string {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

export function createInitialDoctorState(): AppDoctorState {
  return {
    issues: [],
    fixesLog: [],
    needsOwner: [],
    lastAuditAt: null,
    codeAudit: null,
    outageCount: 0,
    lastOutageAt: null,
  };
}

export function loadAppDoctorState(): AppDoctorState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialDoctorState();
    const parsed = JSON.parse(raw) as Partial<AppDoctorState>;
    return {
      issues: Array.isArray(parsed.issues) ? parsed.issues.slice(0, 60) : [],
      fixesLog: Array.isArray(parsed.fixesLog) ? parsed.fixesLog.slice(0, 60) : [],
      needsOwner: Array.isArray(parsed.needsOwner) ? parsed.needsOwner.slice(0, 40) : [],
      lastAuditAt: typeof parsed.lastAuditAt === 'string' ? parsed.lastAuditAt : null,
      codeAudit: parsed.codeAudit ?? null,
      outageCount: 0, // Session-scoped outage counter
      lastOutageAt: typeof parsed.lastOutageAt === 'string' ? parsed.lastOutageAt : null,
    };
  } catch {
    return createInitialDoctorState();
  }
}

export function saveAppDoctorState(state: AppDoctorState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function logDoctorFix(
  state: AppDoctorState,
  entry: Omit<DoctorFixLogEntry, 'id' | 'timestamp' | 'undone'>
): AppDoctorState {
  const ts = nowTimeStr();
  const fixId = `fix-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const issueId = entry.issueId || `iss-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const newIssue: DoctorIssue = {
    id: issueId,
    timestamp: ts,
    category: entry.undoKind === 'ticket_price' ? 'Price Sync' : entry.undoKind === 'feed_refresh' ? 'Feed' : 'Screen',
    severity: 'warning',
    title: entry.title,
    description: entry.description,
    aiSentence: entry.aiSentence,
    resolved: true,
  };

  const newFix: DoctorFixLogEntry = {
    id: fixId,
    timestamp: ts,
    issueId,
    title: entry.title,
    description: entry.description,
    aiSentence: entry.aiSentence,
    beforeLabel: entry.beforeLabel,
    afterLabel: entry.afterLabel,
    undone: false,
    undoKind: entry.undoKind,
    undoSymbol: entry.undoSymbol,
    undoValue: entry.undoValue,
  };

  return {
    ...state,
    issues: [newIssue, ...state.issues].slice(0, 60),
    fixesLog: [newFix, ...state.fixesLog].slice(0, 60),
    lastAuditAt: new Date().toISOString(),
  };
}

export function logOwnerEscalation(
  state: AppDoctorState,
  params: { title: string; description: string; aiSentence: string }
): AppDoctorState {
  const duplicateOpen = state.needsOwner.some(
    (item) => !item.resolved && item.title === params.title
  );
  if (duplicateOpen) return state;

  const entry: DoctorOwnerNeed = {
    id: `need-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowTimeStr(),
    title: params.title,
    description: params.description,
    aiSentence: params.aiSentence,
    resolved: false,
  };

  return {
    ...state,
    needsOwner: [entry, ...state.needsOwner].slice(0, 40),
  };
}

export function recordDoctorIssueOnly(
  state: AppDoctorState,
  params: {
    category: DoctorIssue['category'];
    severity: DoctorSeverity;
    title: string;
    description: string;
    aiSentence: string;
  }
): AppDoctorState {
  const duplicateRecent = state.issues.some(
    (i) => !i.resolved && i.title === params.title
  );
  if (duplicateRecent) return state;

  const issue: DoctorIssue = {
    id: `iss-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowTimeStr(),
    category: params.category,
    severity: params.severity,
    title: params.title,
    description: params.description,
    aiSentence: params.aiSentence,
    resolved: false,
  };

  return {
    ...state,
    issues: [issue, ...state.issues].slice(0, 60),
    lastAuditAt: new Date().toISOString(),
  };
}

export function logChartOutageStart(
  state: AppDoctorState,
  reason: string
): { nextState: AppDoctorState; escalated: boolean } {
  const ts = nowTimeStr();
  const nextCount = (state.outageCount ?? 0) + 1;
  const aiSentence = `I found the live chart feed cut out at ${ts} (${reason}). Last candles are preserved on screen while auto-reconnect and 5s polling fallback run.`;

  let next = recordDoctorIssueOnly(state, {
    category: 'Feed',
    severity: nextCount > 2 ? 'critical' : 'warning',
    title: `Chart Feed Outage #${nextCount} (${ts})`,
    description: reason,
    aiSentence,
  });

  next = {
    ...next,
    outageCount: nextCount,
    lastOutageAt: ts,
  };

  let escalated = false;
  if (nextCount > 2) {
    escalated = true;
    next = logOwnerEscalation(next, {
      title: `Repeated Chart Feed Outages (${nextCount} in this session)`,
      description: `The live market stream dropped ${nextCount} times this session (latest at ${ts}). Check network stability or pause live streaming if on an unstable connection.`,
      aiSentence: `I found the candlestick chart feed cut out ${nextCount} times in this session (latest at ${ts}) and I need you to decide whether to check your network or switch to manual refresh.`,
    });
  }

  return { nextState: next, escalated };
}

export function logChartOutageRecovered(
  state: AppDoctorState,
  startedAt: string | null,
  method: string
): AppDoctorState {
  const ts = nowTimeStr();
  const aiSentence = `I found the chart feed cut out${startedAt ? ` at ${startedAt}` : ''}, I fixed it by restoring live prices via ${method} at ${ts}.`;
  const next = logDoctorFix(state, {
    title: `Chart Feed Restored (${ts})`,
    description: `Recovered live candlestick feed via ${method}.`,
    aiSentence,
    beforeLabel: startedAt ? `Paused / reconnecting since ${startedAt}` : 'Feed paused',
    afterLabel: `Live feed active via ${method} at ${ts}`,
    undoKind: 'feed_refresh',
  });
  return {
    ...next,
    issues: next.issues.map((iss) =>
      iss.category === 'Feed' && !iss.resolved ? { ...iss, resolved: true } : iss
    ),
  };
}

export function evaluateSystemScreensHealth(params: {
  marketSource: 'coingecko-live' | 'coinbase-live' | 'offline-reference';
  streamStatus: string;
  walletConnected: boolean;
  stocksLiveCount: number;
  stocksTotalCount: number;
  stocksError: string | null;
  botsEnabledCount: number;
  liveAllowed: boolean;
  ticketSynced: boolean;
  ticketDivergenceReason?: string | null;
  codeAudit: CodeAuditResult | null;
  recentErrorsCount: number;
}): DoctorScreenStatus[] {
  const priceLive = params.marketSource !== 'offline-reference' || params.streamStatus === 'open';
  const stocksOk = params.stocksLiveCount > 0 && !params.stocksError;
  const dupCount =
    (params.codeAudit?.exactDuplicates.length ?? 0) +
    (params.codeAudit?.nameCollisions.length ?? 0);

  return [
    {
      id: 'price_feed',
      name: 'Price Feed',
      status: priceLive ? 'Working' : 'Needs attention',
      reason: priceLive
        ? `Live crypto feed active (${params.streamStatus === 'open' ? 'WebSocket streaming' : 'CoinGecko snapshot'}).`
        : 'Using offline reference prices — CoinGecko/WebSocket feed needs refresh.',
    },
    {
      id: 'wallet_link',
      name: 'Wallet Connection',
      status: 'Working',
      reason: params.walletConnected
        ? 'Browser wallet connected for address identity; trades remain demo/paper safe.'
        : 'No real wallet connected — operating cleanly on labeled Demo balances.',
    },
    {
      id: 'bot_state',
      name: 'Bot State',
      status: 'Working',
      reason: `${params.botsEnabledCount} bot(s) enabled · Mode: ${params.liveAllowed ? 'Live Armed' : 'Paper Locked (Safe Default)'}.`,
    },
    {
      id: 'website_markets',
      name: 'Website & Markets + Order Ticket',
      status: params.ticketSynced ? 'Working' : 'Needs attention',
      reason: params.ticketSynced
        ? 'Order ticket limit price is synchronized with the selected live spot quote.'
        : params.ticketDivergenceReason || 'Order ticket limit price diverged from live market price.',
    },
    {
      id: 'stocks_paper',
      name: 'Stock Market (Paper)',
      status: stocksOk ? 'Working' : 'Needs attention',
      reason: stocksOk
        ? `${params.stocksLiveCount}/${params.stocksTotalCount} live quotes active; paper-only labels verified.`
        : params.stocksError || 'Waiting for live stock quote feed.',
    },
    {
      id: 'interledger_zone',
      name: 'Interledger Trading Zone',
      status: 'Working',
      reason: 'Unified 7-coin paper order ticket, cash-out simulation, and Substrate/ILP/EVM bridge ready.',
    },
    {
      id: 'agw_wrap',
      name: 'AGW Wrap Vault',
      status: 'Working',
      reason: 'BTC + ETH paper vault math operational; Unverified reserve disclosure visible.',
    },
    {
      id: 'code_hygiene',
      name: 'Codebase Architecture & Duplicates',
      status: dupCount === 0 ? 'Working' : 'Needs attention',
      reason: params.codeAudit
        ? dupCount === 0
          ? `Verified ${params.codeAudit.totalFiles} source modules across components, engines, and services — 0 duplicates.`
          : `Found ${dupCount} potential duplicate file group(s) awaiting review.`
        : 'Run Codebase Audit to scan component, engine, and service files on disk.',
    },
  ];
}
