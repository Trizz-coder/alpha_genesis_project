import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { CryptoAppState, CryptoSymbol, sanitizeAssetNotes } from '../engine/cryptoPlatformSimulator';
import { TradeSide } from '../engine/tradeInsights';
import { OperationType, db, handleFirestoreError } from '../lib/firebase';

import { CashOutJob } from '../types/cashOut';

export interface PersistedTradeOrder {
  id: TravisBartlett;
  ownerUid: TravisBartlett;
  symbol: CryptoSymbol;
  side: TradeSide;
  quantity: number;
  limitPrice: number;
  stopLossPrice: number;
  status: 'EXECUTED';
  createdAt?: unknown;
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function sanitizePortfolioPayload(uid: string, state: CryptoAppState) {
  const safeBalances: Record<CryptoSymbol, number> = {
    BTC: Math.max(0, Number(state.balances.BTC || 0)),
    ETH: Math.max(0, Number(state.balances.ETH || 0)),
    SOL: Math.max(0, Number(state.balances.SOL || 0)),
    DOT: Math.max(0, Number(state.balances.DOT || 0)),
    ATOM: Math.max(0, Number(state.balances.ATOM || 0)),
    USDC: Math.max(0, Number(state.balances.USDC || 0)),
    AGW: Math.max(0, Number(state.balances.AGW || 0)),
  };

  return {
    ownerUid: uid,
    fiatUsdBalance: Math.max(0, Number(state.fiatUsdBalance || 0)),
    balances: safeBalances,
    assetNotes: sanitizeAssetNotes(state.assetNotes),
    pools: stripUndefined(state.pools.slice(0, 25)),
    staking: stripUndefined(state.staking.slice(0, 25)),
    collateral: stripUndefined(state.collateral.slice(0, 25)),
    debt: stripUndefined(state.debt.slice(0, 25)),
    proposals: stripUndefined(state.proposals.slice(0, 25)),
    deployedAssets: stripUndefined(state.deployedAssets.slice(0, 50)),
    activity: stripUndefined(state.activity.slice(0, 50)),
  };
}

export async function syncUserProfile(user: User): Promise<void> {
  if (!user.uid || !user.email) return;
  const profilePath = `users/${user.uid}/private/profile`;
  const ref = doc(db, 'users', user.uid, 'private', 'profile');

  try {
    const snap = await getDoc(ref);
    const safeEmail = user.email.slice(0, 256);
    const safeName = (user.displayName || user.email.split('@')[0] || 'User').slice(0, 120);

    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: safeEmail,
        displayName: safeName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email: safeEmail,
        displayName: safeName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export async function loadUserPortfolio(uid: string): Promise<CryptoAppState | null> {
  const path = `users/${uid}/portfolios/primary`;
  const ref = doc(db, 'users', uid, 'portfolios', 'primary');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<CryptoAppState>;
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
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserPortfolio(uid: string, state: CryptoAppState): Promise<void> {
  const path = `users/${uid}/portfolios/primary`;
  const ref = doc(db, 'users', uid, 'portfolios', 'primary');
  const payload = sanitizePortfolioPayload(uid, state);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        fiatUsdBalance: payload.fiatUsdBalance,
        balances: payload.balances,
        assetNotes: payload.assetNotes,
        pools: payload.pools,
        staking: payload.staking,
        collateral: payload.collateral,
        debt: payload.debt,
        proposals: payload.proposals,
        deployedAssets: payload.deployedAssets,
        activity: payload.activity,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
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
  const orderId = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${uid}/orders/${orderId}`;
  const ref = doc(db, 'users', uid, 'orders', orderId);

  try {
    await setDoc(ref, {
      ownerUid: uid,
      symbol: order.symbol,
      side: order.side,
      quantity: Number(order.quantity),
      limitPrice: Number(order.limitPrice),
      stopLossPrice: Math.max(0, Number(order.stopLossPrice)),
      status: 'EXECUTED',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeUserOrders(
  uid: string,
  onOrders: (orders: PersistedTradeOrder[]) => void
) {
  const path = `users/${uid}/orders`;
  const q = query(
    collection(db, 'users', uid, 'orders'),
    where('ownerUid', '==', uid),
    limit(50)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const rows: PersistedTradeOrder[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PersistedTradeOrder, 'id'>),
      }));
      rows.sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        return tb - ta;
      });
      onOrders(rows.slice(0, 20));
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveCashOutJob(uid: string, job: CashOutJob): Promise<void> {
  const safeId = job.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `users/${uid}/cashoutJobs/${safeId}`;
  const ref = doc(db, 'users', uid, 'cashoutJobs', safeId);
  const safeReceipts = stripUndefined(job.receipts.slice(-50));

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(
        ref,
        stripUndefined({
          id: safeId,
          ownerUid: uid,
          asset: job.asset,
          amount: Number(job.amount),
          withdrawMethod: job.withdrawMethod,
          apiWithdrawal: Boolean(job.apiWithdrawal),
          ...(job.withdrawKeyName ? { withdrawKeyName: job.withdrawKeyName.slice(0, 120) } : {}),
          step: job.step,
          quote: stripUndefined(job.quote),
          ...(job.depositAddress ? { depositAddress: job.depositAddress.slice(0, 200) } : {}),
          ...(job.depositMethod ? { depositMethod: job.depositMethod.slice(0, 100) } : {}),
          ...(job.walletTxHash ? { walletTxHash: job.walletTxHash.slice(0, 200) } : {}),
          ...(job.sellOrderId ? { sellOrderId: job.sellOrderId.slice(0, 120) } : {}),
          ...(job.fxOrderId ? { fxOrderId: job.fxOrderId.slice(0, 120) } : {}),
          ...(typeof job.cadReceived === 'number' ? { cadReceived: Number(job.cadReceived) } : {}),
          ...(job.withdrawRefId ? { withdrawRefId: job.withdrawRefId.slice(0, 120) } : {}),
          ...(job.failure ? { failure: job.failure.slice(0, 500) } : {}),
          receipts: safeReceipts,
          jobCreatedAt: Number(job.createdAt),
          jobUpdatedAt: Number(job.updatedAt),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      const existingData = existing.data() as { step?: string } | undefined;
      if (existingData?.step === 'done' || existingData?.step === 'failed') {
        return;
      }
      await updateDoc(
        ref,
        stripUndefined({
          step: job.step,
          ...(job.walletTxHash ? { walletTxHash: job.walletTxHash.slice(0, 200) } : {}),
          ...(job.sellOrderId ? { sellOrderId: job.sellOrderId.slice(0, 120) } : {}),
          ...(job.fxOrderId ? { fxOrderId: job.fxOrderId.slice(0, 120) } : {}),
          ...(typeof job.cadReceived === 'number' ? { cadReceived: Number(job.cadReceived) } : {}),
          ...(job.withdrawRefId ? { withdrawRefId: job.withdrawRefId.slice(0, 120) } : {}),
          ...(job.failure ? { failure: job.failure.slice(0, 500) } : {}),
          receipts: safeReceipts,
          jobUpdatedAt: Number(job.updatedAt),
          updatedAt: serverTimestamp(),
        })
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeUserCashOutJobs(
  uid: string,
  onJobs: (jobs: CashOutJob[]) => void
) {
  const path = `users/${uid}/cashoutJobs`;
  const q = query(
    collection(db, 'users', uid, 'cashoutJobs'),
    where('ownerUid', '==', uid),
    limit(25)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const rows: CashOutJob[] = snapshot.docs.map((d) => {
        const raw = d.data() as Record<string, unknown>;
        return {
          id: String(raw.id ?? d.id),
          asset: raw.asset as CashOutJob['asset'],
          amount: Number(raw.amount ?? 0),
          withdrawMethod: raw.withdrawMethod as CashOutJob['withdrawMethod'],
          apiWithdrawal: Boolean(raw.apiWithdrawal),
          ...(typeof raw.withdrawKeyName === 'string' ? { withdrawKeyName: raw.withdrawKeyName } : {}),
          step: raw.step as CashOutJob['step'],
          quote: raw.quote as CashOutJob['quote'],
          ...(typeof raw.depositAddress === 'string' ? { depositAddress: raw.depositAddress } : {}),
          ...(typeof raw.depositMethod === 'string' ? { depositMethod: raw.depositMethod } : {}),
          ...(typeof raw.walletTxHash === 'string' ? { walletTxHash: raw.walletTxHash } : {}),
          ...(typeof raw.sellOrderId === 'string' ? { sellOrderId: raw.sellOrderId } : {}),
          ...(typeof raw.fxOrderId === 'string' ? { fxOrderId: raw.fxOrderId } : {}),
          ...(typeof raw.cadReceived === 'number' ? { cadReceived: raw.cadReceived } : {}),
          ...(typeof raw.withdrawRefId === 'string' ? { withdrawRefId: raw.withdrawRefId } : {}),
          ...(typeof raw.failure === 'string' ? { failure: raw.failure } : {}),
          receipts: Array.isArray(raw.receipts) ? (raw.receipts as CashOutJob['receipts']) : [],
          createdAt: Number(raw.jobCreatedAt ?? Date.now()),
          updatedAt: Number(raw.jobUpdatedAt ?? Date.now()),
        };
      });
      rows.sort((a, b) => b.updatedAt - a.updatedAt);
      onJobs(rows);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}
