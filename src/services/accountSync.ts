import { CryptoAppState, CryptoSymbol, sanitizeAssetNotes } from '../engine/cryptoPlatformSimulator';
import { TradeSide } from '../engine/tradeInsights';
import type { AlphaUser } from '../lib/alphaAuth';
import { CashOutJob } from '../types/cashOut';

// Per-account local persistence. Accounts themselves live in PostgreSQL on
// Render; portfolio/order/job sync is local to this browser for now (no
// Firebase/Firestore). Labels in UI must not claim cloud sync for this data.

export interface PersistedTradeOrder {
  id: string;
  ownerUid: string;
  symbol: CryptoSymbol;
  side: TradeSide;
  quantity: number;
  limitPrice: number;
  stopLossPrice: number;
  status: 'EXECUTED';
  createdAt?: unknown;
}

function key(uid: string, kind: string): string {
  return `alpha_genesis_account_${kind}_${uid}`;
}

function readJson<T>(storageKey: string): T | null {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(storageKey: string, value: unknown): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export async function syncUserProfile(_user: AlphaUser): Promise<void> {
  // Profile is stored server-side in PostgreSQL at register/login time.
}

export async function loadUserPortfolio(uid: string): Promise<CryptoAppState | null> {
  const data = readJson<Partial<CryptoAppState>>(key(uid, 'portfolio'));
  if (!data || !data.balances || !Array.isArray(data.pools)) return null;
  return {
    fiatUsdBalance: Number(data.fiatUsdBalance ?? 25000),
    balances: data.balances as Record<CryptoSymbol, number>,
    assetNotes: sanitizeAssetNotes(data.assetNotes),
    pools: data.pools,
    staking: Array.isArray(data.staking) ? data.staking : [],
    collateral: Array.isArray(data.collateral) ? data.collateral : [],
    debt: Array.isArray(data.debt) ? data.debt : [],
    proposals: Array.isArray(data.proposals) ? data.proposals : [],
    deployedAssets: Array.isArray(data.deployedAssets) ? data.deployedAssets : [],
    activity: Array.isArray(data.activity) ? data.activity : [],
  };
}

export async function saveUserPortfolio(uid: string, state: CryptoAppState): Promise<void> {
  writeJson(key(uid, 'portfolio'), state);
}

export async function recordExecutedOrder(
  uid: string,
  order: {
    symbol: CryptoSymbol;
    side: TradeSide;
    quantity: number;
    limitPrice: number;
    stopLossPrice: number;
  }
): Promise<void> {
  const rows = readJson<PersistedTradeOrder[]>(key(uid, 'orders')) || [];
  rows.unshift({
    id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    ownerUid: uid,
    symbol: order.symbol,
    side: order.side,
    quantity: Number(order.quantity),
    limitPrice: Number(order.limitPrice),
    stopLossPrice: Math.max(0, Number(order.stopLossPrice)),
    status: 'EXECUTED',
    createdAt: Date.now(),
  });
  writeJson(key(uid, 'orders'), rows.slice(0, 50));
}

export function subscribeUserOrders(
  uid: string,
  onOrders: (orders: PersistedTradeOrder[]) => void
): () => void {
  onOrders((readJson<PersistedTradeOrder[]>(key(uid, 'orders')) || []).slice(0, 20));
  return () => {};
}

export async function saveCashOutJob(uid: string, job: CashOutJob): Promise<void> {
  const rows = readJson<CashOutJob[]>(key(uid, 'cashoutJobs')) || [];
  const filtered = rows.filter((j) => j.id !== job.id);
  writeJson(key(uid, 'cashoutJobs'), [job, ...filtered].slice(0, 25));
}

export function subscribeUserCashOutJobs(
  uid: string,
  onJobs: (jobs: CashOutJob[]) => void
): () => void {
  onJobs(readJson<CashOutJob[]>(key(uid, 'cashoutJobs')) || []);
  return () => {};
}
