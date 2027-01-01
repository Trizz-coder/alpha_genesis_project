// Alpha-Genesis-CashOut-Converter.ts
//
// The money rails for Alpha Genesis: convert crypto to Canadian dollars and
// land them in the owner's bank account, and let people buy crypto in the app.
//
// HOW THE MONEY ACTUALLY MOVES (no shortcuts exist):
// - Cash out: wallet -> Kraken deposit address -> sell for CAD on Kraken ->
//   Kraken withdraws CAD to the linked bank account (Interac e-Transfer or
//   EFT). The app never touches the bank directly; Kraken does. Banks offer
//   no public e-Transfer API, so this is the real route.
// - Buy in the app: a licensed on-ramp partner (Banxa or Mercuryo) takes the
//   card / Interac payment, runs its own identity checks, and sends the
//   crypto straight to the buyer's Alpha Genesis wallet address. The app
//   never sells crypto itself — selling crypto to the public needs
//   money-services licensing the app does not have; the partner carries it.
// - AGW (basket) cannot be cashed out or bought yet: it has no market until
//   it is deployed on mainnet with real reserves and a trading pool.
// - AGBTC/AGETH are bound 1:1 to BTC/ETH (server/agwFeedBinding.ts): quotes
//   resolve strictly to the underlying Kraken feed, never basket NAV. They
//   are Sepolia testnet only with no real reserves today, so execution is
//   hard-gated server-side until AGW_MAINNET_RESERVES_LIVE=true and the
//   mainnet contract address env vars are set in Render by the owner.
//
// ARCHITECTURE — WHERE EACH PART RUNS:
// - Quotes (public Kraken prices) run anywhere, including the phone.
// - Kraken private calls (balances, orders, withdrawals) run ONLY on the
//   server (the Render backend). The API secret
//   lives in Render Dashboard > alpha-genesis-env Environment Group. It must never
//   be in the app bundle, never in chat, never in a screenshot.
// - The wallet send runs on the owner's device through
//   Alpha-Genesis-Wallet-Signing.ts. This module hands the device an exact
//   instruction (deposit address + amount) and the device signs it after
//   the owner confirms. The seed never leaves the device.
//
// SECURITY — READ THIS BEFORE CHANGING ANYTHING:
// - Use two Kraken API keys: a trading key with withdrawals OFF (bots), and
//   a separate cash-out key. API withdrawals can only go to withdrawal keys
//   pre-registered inside Kraken (the owner's own bank), so even a leaked
//   cash-out key cannot send money anywhere else. Keep 2FA on the Kraken
//   account and whitelist the server IP on the keys if it is static.
// - API withdrawal is OFF by default in this module: the flow sells, then
//   stops and gives the owner the exact Kraken-app taps to withdraw. Turn
//   on API withdrawal only when the owner explicitly enables it.
// - Every sell and withdrawal needs the owner's confirmation tap with the
//   quote on screen. Quotes expire after 60 seconds; re-quote before
//   executing. Never sell more than the available Kraken balance.
// - Bots never call this module. Cash-out is owner-initiated only, and the
//   live-trading gates (pack sections 2 and 12) still apply.
//
// VERIFIED LIVE 2026-12-01 against api.kraken.com:
// - CAD pairs: XXBTZCAD (BTC/CAD, min 0.00006), XETHZCAD (ETH/CAD, min
//   0.002), SOLCAD (SOL/CAD, min 0.05). DOT and ATOM have no CAD pair; they
//   route DOT/USD and ATOM/USD, then USD/CAD (ZUSDZCAD).
// - Kraken Pro Tier 1 fees (new account): 0.40% maker / 0.80% taker. A
//   market sell pays the taker fee. With API keys, this module reads the
//   account's real fees from TradeVolume instead of estimating.
// - CAD withdrawals: Interac e-Transfer $10 fee, $15 minimum, $10,000 per
//   withdrawal, about an hour to a day; EFT 0.35% fee, $50 minimum, 2-5
//   business days. With API keys, WithdrawInfo gives the live numbers.
//
// DEPENDENCIES: none. Node built-ins only (fetch, node:crypto).

import { createHash, createHmac } from 'node:crypto';
import {
  AGW_CASHOUT_LOCKED_LABEL,
  WRAPPED_BINDINGS,
  assertAgwCashOutUnlocked,
  getAgwCashOutGate,
  isWrappedCashOutAsset,
  resolveWrappedPriceCad,
  wrappedAmountToBaseUnits,
  type WrappedCashOutAsset,
} from './agwFeedBinding.ts';

export { AGW_CASHOUT_LOCKED_LABEL, getAgwCashOutGate, isWrappedCashOutAsset };
export type { WrappedCashOutAsset };

// ---------------------------------------------------------------------------
// Config and asset map
// ---------------------------------------------------------------------------

export type KrakenCashOutAsset = 'BTC' | 'ETH' | 'SOL' | 'DOT' | 'ATOM';
export type CashOutAsset = KrakenCashOutAsset | WrappedCashOutAsset;

export type AssetInfo = {
  symbol: KrakenCashOutAsset;
  name: string;
  krakenAsset: string; // asset code for Kraken private calls
  depositMethod: string; // preferred Kraken deposit method name
  cadPair?: string; // direct CAD pair key, if one exists
  usdPair?: string; // USD pair key, for the two-leg route
  orderMin: number; // verified 2026-12-01; refreshed from AssetPairs at runtime
  decimals: number; // base-unit decimals for wallet sends
};

export const ASSETS: Record<KrakenCashOutAsset, AssetInfo> = {
  BTC: { symbol: 'BTC', name: 'Bitcoin', krakenAsset: 'XBT', depositMethod: 'Bitcoin', cadPair: 'XXBTZCAD', orderMin: 0.00006, decimals: 8 },
  ETH: { symbol: 'ETH', name: 'Ethereum', krakenAsset: 'ETH', depositMethod: 'Ethereum', cadPair: 'XETHZCAD', orderMin: 0.002, decimals: 18 },
  SOL: { symbol: 'SOL', name: 'Solana', krakenAsset: 'SOL', depositMethod: 'Solana', cadPair: 'SOLCAD', orderMin: 0.05, decimals: 9 },
  DOT: { symbol: 'DOT', name: 'Polkadot', krakenAsset: 'DOT', depositMethod: 'Polkadot', usdPair: 'DOTUSD', orderMin: 3.9, decimals: 10 },
  ATOM: { symbol: 'ATOM', name: 'Cosmos', krakenAsset: 'ATOM', depositMethod: 'Cosmos', usdPair: 'ATOMUSD', orderMin: 3.5, decimals: 6 },
};

export const FX_PAIR = 'ZUSDZCAD'; // USD/CAD, the second leg for DOT and ATOM

export type WithdrawMethod = 'interac' | 'eft';

export const WITHDRAW_TERMS: Record<WithdrawMethod, { label: string; feeCad: (amountCad: number) => number; minCad: number; maxCad?: number; eta: string }> = {
  interac: { label: 'Interac e-Transfer', feeCad: () => 10, minCad: 15, maxCad: 10000, eta: 'about an hour to a day' },
  eft: { label: 'EFT bank transfer', feeCad: (amountCad) => amountCad * 0.0035, minCad: 50, eta: '2-5 business days' },
};

// Tier 1 estimates, used only until the account's real fees are read.
export const ESTIMATED_TAKER_FEE = 0.008; // 0.80%
export const ESTIMATED_FX_FEE = 0.002; // 0.20% on FX pairs

export type KrakenKeys = {
  apiKey: string;
  apiSecret: string; // base64, from Secrets — server-side only
};

const KRAKEN_BASE = 'https://api.kraken.com';
const PUBLIC_FETCH_TIMEOUT_MS = 8000;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Converts a decimal string to integer base units without float drift. */
export function toBaseUnits(amount: string, decimals: number): bigint {
  const clean = amount.trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error(`"${amount}" is not a valid amount.`);
  const [whole, frac = ''] = clean.split('.');
  if (frac.length > decimals) throw new Error(`"${amount}" has more than ${decimals} decimal places.`);
  return BigInt(whole + frac.padEnd(decimals, '0'));
}

/** Rounds a volume DOWN to the pair's lot decimals (never sell more than held). */
export function roundDownVolume(volume: number, lotDecimals: number): string {
  const factor = 10 ** lotDecimals;
  return (Math.floor(volume * factor) / factor).toFixed(lotDecimals);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatPlainDecimal(amount: number, maxDecimals: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '0';
  const raw = amount.toFixed(maxDecimals);
  return raw.includes('.') ? raw.replace(/\.?0+$/, '') : raw;
}

async function fetchPublicJson(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUBLIC_FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Public market data (no keys needed)
// ---------------------------------------------------------------------------

export type Ticker = { pair: string; bid: number; ask: number; last: number };

export async function getTicker(pair: string): Promise<Ticker> {
  const res = await fetchPublicJson(`${KRAKEN_BASE}/0/public/Ticker?pair=${encodeURIComponent(pair)}`);
  if (!res.ok) throw new Error(`Kraken price lookup failed (HTTP ${res.status}).`);
  const data = (await res.json()) as { error?: string[]; result?: Record<string, { b: string[]; a: string[]; c: string[] }> };
  if (data.error && data.error.length > 0) throw new Error(`Kraken price lookup failed: ${data.error.join(', ')}`);
  const entry = data.result?.[pair];
  if (!entry) throw new Error(`Kraken has no price for ${pair}.`);
  return { pair, bid: Number(entry.b[0]), ask: Number(entry.a[0]), last: Number(entry.c[0]) };
}

export type PairInfo = { pair: string; orderMin: number; lotDecimals: number; status: string };

let pairInfoCache: { fetchedAt: number; map: Record<string, PairInfo> } | null = null;
const PAIR_INFO_TTL_MS = 60 * 60 * 1000;

/** Live pair rules (minimums, lot decimals) from Kraken, cached per process (1h TTL). */
export async function getPairInfo(pair: string): Promise<PairInfo> {
  if (!pairInfoCache || Date.now() - pairInfoCache.fetchedAt > PAIR_INFO_TTL_MS) {
    const res = await fetchPublicJson(`${KRAKEN_BASE}/0/public/AssetPairs`);
    if (!res.ok) throw new Error(`Kraken pair lookup failed (HTTP ${res.status}).`);
    const data = (await res.json()) as {
      error?: string[];
      result?: Record<string, { ordermin?: string; lot_decimals?: number; status?: string }>;
    };
    if (data.error && data.error.length > 0) throw new Error(`Kraken pair lookup failed: ${data.error.join(', ')}`);
    const nextMap: Record<string, PairInfo> = {};
    for (const [key, value] of Object.entries(data.result ?? {})) {
      nextMap[key] = {
        pair: key,
        orderMin: Number(value.ordermin ?? 0),
        lotDecimals: value.lot_decimals ?? 8,
        status: value.status ?? 'unknown',
      };
    }
    pairInfoCache = { fetchedAt: Date.now(), map: nextMap };
  }
  const info = pairInfoCache.map[pair];
  if (!info) throw new Error(`Kraken does not list the pair ${pair}.`);
  return info;
}

// ---------------------------------------------------------------------------
// The converter — live quotes, crypto to CAD and CAD to crypto
// ---------------------------------------------------------------------------

export type CashOutQuote = {
  asset: CashOutAsset;
  amount: number; // crypto amount being cashed out
  priceCad: number; // effective CAD price per coin (bid; two-leg for DOT/ATOM)
  grossCad: number;
  tradeFeeCad: number;
  fxFeeCad: number;
  withdrawFeeCad: number;
  netCad: number; // what lands in the bank
  withdrawMethod: WithdrawMethod;
  eta: string;
  feesAreEstimates: boolean;
  quotedAt: number; // ms epoch; quotes expire after 60s
  route: string; // plain-words route, e.g. "BTC -> CAD on Kraken"
  // Wrapped (AGBTC/AGETH) quotes only: 1:1 feed binding + gate state.
  feedBinding?: string; // e.g. "AGBTC = BTC 1:1 (XXBTZCAD bid)"
  locked?: boolean; // true while mainnet reserves gate is off
  lockedReason?: string;
};

/**
 * Quotes a cash-out at live Kraken prices. Sells are quoted at the bid (the
 * price a market sell actually gets). Without API keys the fees are Tier 1
 * estimates and are labelled as such; with keys, pass realFees from
 * KrakenClient.getTradeFees().
 */
export async function quoteCashOut(args: {
  asset: CashOutAsset | 'AGW';
  amount: number;
  withdrawMethod: WithdrawMethod;
  realFees?: { takerFee: number; fxFee: number };
}): Promise<CashOutQuote> {
  if (args.asset === 'AGW') {
    throw new Error('AGW cannot be cashed out yet: it has no real market until it is deployed on mainnet with real reserves and a trading pool.');
  }
  if (isWrappedCashOutAsset(args.asset)) {
    return quoteWrappedCashOut({ ...args, asset: args.asset });
  }
  const info = ASSETS[args.asset];
  if (!info) throw new Error(`Unsupported asset for cash-out: ${String(args.asset)}.`);
  if (!Number.isFinite(args.amount) || !(args.amount > 0)) throw new Error('Enter an amount greater than zero.');

  const pairKey = info.cadPair ?? info.usdPair!;
  const pair = await getPairInfo(pairKey);
  const orderMin = pair.orderMin > 0 ? pair.orderMin : info.orderMin;
  if (pair.status !== 'online') throw new Error(`Kraken has paused trading on ${pairKey}. Try again later.`);
  if (args.amount < orderMin) {
    throw new Error(`Kraken's minimum sale for ${info.symbol} is ${orderMin} ${info.symbol}. This amount is below it.`);
  }

  const takerFee = args.realFees?.takerFee ?? ESTIMATED_TAKER_FEE;
  const fxFeeRate = args.realFees?.fxFee ?? ESTIMATED_FX_FEE;

  let grossCad: number;
  let priceCad: number;
  let tradeFeeCad: number;
  let fxFeeCad = 0;
  let route: string;

  if (info.cadPair) {
    const ticker = await getTicker(info.cadPair);
    priceCad = ticker.bid;
    grossCad = args.amount * priceCad;
    tradeFeeCad = grossCad * takerFee;
    route = `${info.symbol} -> CAD on Kraken`;
  } else {
    const [usdTicker, fxTicker] = await Promise.all([getTicker(info.usdPair!), getTicker(FX_PAIR)]);
    const grossUsd = args.amount * usdTicker.bid;
    const usdFee = grossUsd * takerFee;
    const netUsd = grossUsd - usdFee;
    grossCad = netUsd * fxTicker.bid;
    fxFeeCad = grossCad * fxFeeRate;
    tradeFeeCad = usdFee * fxTicker.bid;
    priceCad = (grossCad - fxFeeCad) / args.amount;
    route = `${info.symbol} -> USD -> CAD on Kraken`;
  }

  const afterTradeFees = grossCad - tradeFeeCad - fxFeeCad;
  const terms = WITHDRAW_TERMS[args.withdrawMethod];
  const withdrawFeeCad = terms.feeCad(afterTradeFees);
  const netCad = afterTradeFees - withdrawFeeCad;

  if (netCad < terms.minCad) {
    throw new Error(
      `After fees this cash-out lands at $${round2(netCad)} CAD, below the ${terms.label} minimum of $${terms.minCad}. Cash out a larger amount, or use the other withdrawal method.`
    );
  }
  if (terms.maxCad && netCad > terms.maxCad) {
    throw new Error(
      `${terms.label} withdrawals cap at $${terms.maxCad} each. Split this cash-out into two, or use EFT for the full amount.`
    );
  }

  return {
    asset: args.asset,
    amount: args.amount,
    priceCad: round2(priceCad),
    grossCad: round2(grossCad),
    tradeFeeCad: round2(tradeFeeCad),
    fxFeeCad: round2(fxFeeCad),
    withdrawFeeCad: round2(withdrawFeeCad),
    netCad: round2(netCad),
    withdrawMethod: args.withdrawMethod,
    eta: terms.eta,
    feesAreEstimates: !args.realFees,
    quotedAt: Date.now(),
    route,
  };
}

/**
 * Quotes an AGBTC/AGETH cash-out at the 1:1 bound underlying price (Kraken
 * BTC/CAD or ETH/CAD bid — the same feed the underlying cash-out uses).
 * Display-only while the reserves gate is off: the quote carries the honest
 * locked label and startCashOut refuses execution server-side.
 */
async function quoteWrappedCashOut(args: {
  asset: WrappedCashOutAsset;
  amount: number;
  withdrawMethod: WithdrawMethod;
  realFees?: { takerFee: number; fxFee: number };
}): Promise<CashOutQuote> {
  const binding = WRAPPED_BINDINGS[args.asset];
  if (!Number.isFinite(args.amount) || !(args.amount > 0)) throw new Error('Enter an amount greater than zero.');
  // Precision: reject amounts finer than the token's decimals (8 / 18).
  wrappedAmountToBaseUnits(args.asset, formatPlainDecimal(args.amount, binding.decimals));
  if (args.amount < binding.orderMin) {
    throw new Error(
      `Kraken's minimum sale for ${binding.underlying} is ${binding.orderMin} ${binding.underlying}; ${args.asset} is bound 1:1, so the same minimum applies.`
    );
  }
  const pair = await getPairInfo(binding.krakenPair);
  if (pair.status !== 'online') throw new Error(`Kraken has paused trading on ${binding.krakenPair}. Try again later.`);
  const ticker = await getTicker(binding.krakenPair);
  const priceCad = resolveWrappedPriceCad(args.asset, { [binding.underlying]: ticker.bid });
  const takerFee = args.realFees?.takerFee ?? ESTIMATED_TAKER_FEE;
  const grossCad = args.amount * priceCad;
  const tradeFeeCad = grossCad * takerFee;
  const afterTradeFees = grossCad - tradeFeeCad;
  const terms = WITHDRAW_TERMS[args.withdrawMethod];
  const withdrawFeeCad = terms.feeCad(afterTradeFees);
  const netCad = afterTradeFees - withdrawFeeCad;
  if (netCad < terms.minCad) {
    throw new Error(
      `After fees this cash-out lands at $${round2(netCad)} CAD, below the ${terms.label} minimum of $${terms.minCad}. Cash out a larger amount, or use the other withdrawal method.`
    );
  }
  if (terms.maxCad && netCad > terms.maxCad) {
    throw new Error(
      `${terms.label} withdrawals cap at $${terms.maxCad} each. Split this cash-out into two, or use EFT for the full amount.`
    );
  }
  const gate = getAgwCashOutGate();
  const locked = !gate.unlocked[args.asset];
  return {
    asset: args.asset,
    amount: args.amount,
    priceCad: round2(priceCad),
    grossCad: round2(grossCad),
    tradeFeeCad: round2(tradeFeeCad),
    fxFeeCad: 0,
    withdrawFeeCad: round2(withdrawFeeCad),
    netCad: round2(netCad),
    withdrawMethod: args.withdrawMethod,
    eta: terms.eta,
    feesAreEstimates: !args.realFees,
    quotedAt: Date.now(),
    route: locked
      ? `${args.asset} -> ${binding.underlying} (1:1) -> CAD on Kraken · ${AGW_CASHOUT_LOCKED_LABEL}`
      : `${args.asset} -> ${binding.underlying} (1:1) -> CAD on Kraken`,
    feedBinding: `${args.asset} = ${binding.underlying} 1:1 (${binding.krakenPair} bid)`,
    locked,
    ...(locked ? { lockedReason: AGW_CASHOUT_LOCKED_LABEL } : {}),
  };
}

/** Quotes buying crypto with CAD on Kraken (the owner's own funding route). */
export async function quoteKrakenBuy(args: {
  asset: CashOutAsset | 'AGW';
  cadAmount: number;
  realFees?: { takerFee: number; fxFee: number };
}): Promise<{ asset: KrakenCashOutAsset; cadAmount: number; priceCad: number; feeCad: number; cryptoReceived: number; feesAreEstimates: boolean; quotedAt: number }> {
  if (args.asset === 'AGW') {
    throw new Error('AGW is not buyable yet: it goes on sale only after it is deployed on mainnet with real BTC/ETH locked in the vault and a trading pool exists.');
  }
  if (isWrappedCashOutAsset(args.asset)) {
    throw new Error(`${args.asset} is not buyable yet: ${AGW_CASHOUT_LOCKED_LABEL}.`);
  }
  const info = ASSETS[args.asset];
  if (!info) throw new Error(`Unsupported asset for buy quote: ${String(args.asset)}.`);
  if (!Number.isFinite(args.cadAmount) || !(args.cadAmount > 0)) throw new Error('Enter an amount greater than zero.');
  const takerFee = args.realFees?.takerFee ?? ESTIMATED_TAKER_FEE;
  const fxFeeRate = args.realFees?.fxFee ?? ESTIMATED_FX_FEE;

  let priceCad: number;
  let feeCad: number;
  if (info.cadPair) {
    const ticker = await getTicker(info.cadPair);
    priceCad = ticker.ask; // buys pay the ask
    feeCad = args.cadAmount * takerFee;
  } else {
    const [usdTicker, fxTicker] = await Promise.all([getTicker(info.usdPair!), getTicker(FX_PAIR)]);
    priceCad = usdTicker.ask * fxTicker.ask;
    feeCad = args.cadAmount * (fxFeeRate + takerFee);
  }
  const cryptoReceived = (args.cadAmount - feeCad) / priceCad;
  return {
    asset: args.asset,
    cadAmount: round2(args.cadAmount),
    priceCad: round2(priceCad),
    feeCad: round2(feeCad),
    cryptoReceived,
    feesAreEstimates: !args.realFees,
    quotedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Kraken private client — SERVER-SIDE ONLY. Never import this in the app
// bundle: the API secret must stay on the server.
// ---------------------------------------------------------------------------

/**
 * Kraken's request signature:
 * API-Sign = base64( HMAC-SHA512( base64decode(secret),
 *              path + SHA256(nonce + postdata) ) )
 */
export function signKrakenRequest(args: {
  path: string;
  nonce: string;
  postData: string;
  apiSecret: string;
}): string {
  const sha = createHash('sha256').update(args.nonce + args.postData).digest();
  const message = Buffer.concat([Buffer.from(args.path, 'utf8'), sha]);
  return createHmac('sha512', Buffer.from(args.apiSecret, 'base64')).update(message).digest('base64');
}

let nonceCounter = 0;
function nextNonce(): string {
  // Millisecond timestamp scaled up, plus a counter, so nonces always increase.
  return String(Date.now() * 1000 + (nonceCounter++ % 1000));
}

export class KrakenClient {
  private readonly keys: KrakenKeys;
  private readonly fetchFn: typeof fetch;

  constructor(keys: KrakenKeys, fetchFn: typeof fetch = fetch) {
    if (!keys.apiKey || !keys.apiSecret) {
      throw new Error('Kraken API keys are not configured. Add them in Render Dashboard > alpha-genesis-env Environment Group (server-side) first.');
    }
    this.keys = keys;
    this.fetchFn = fetchFn;
  }

  /** One signed private call. Kraken errors surface as plain-language throws. */
  async privateCall<T>(path: string, params: Record<string, string | number | boolean> = {}): Promise<T> {
    const nonce = nextNonce();
    const body = new URLSearchParams({ nonce, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
    const postData = body.toString();
    const signature = signKrakenRequest({ path, nonce, postData, apiSecret: this.keys.apiSecret });
    const res = await this.fetchFn(`${KRAKEN_BASE}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'API-Key': this.keys.apiKey,
        'API-Sign': signature,
      },
      body: postData,
    });
    if (!res.ok) throw new Error(`Kraken request failed (HTTP ${res.status}) on ${path}.`);
    const data = (await res.json()) as { error?: string[]; result?: T };
    if (data.error && data.error.length > 0) {
      throw new Error(`Kraken refused the request: ${data.error.join(', ')}`);
    }
    return data.result as T;
  }

  /** All balances, keyed by Kraken asset code (e.g. XXBT, XETH, ZCAD). */
  async getBalances(): Promise<Record<string, string>> {
    return this.privateCall<Record<string, string>>('/0/private/Balance');
  }

  /** The account's real taker fees (fractions, e.g. 0.008 = 0.80%). */
  async getTradeFees(): Promise<{ takerFee: number; fxFee: number }> {
    const result = await this.privateCall<{ fees?: Record<string, { fee?: string }>; fees_maker?: Record<string, { fee?: string }> }>(
      '/0/private/TradeVolume',
      { pair: 'XXBTZCAD,ZUSDZCAD' }
    );
    const pct = (pair: string, fallback: number) => {
      const raw = result.fees?.[pair]?.fee;
      const value = raw !== undefined ? Number(raw) / 100 : NaN;
      return Number.isFinite(value) && value >= 0 ? value : fallback;
    };
    return { takerFee: pct('XXBTZCAD', ESTIMATED_TAKER_FEE), fxFee: pct('ZUSDZCAD', ESTIMATED_FX_FEE) };
  }

  /** A fresh Kraken deposit address for the asset. */
  async getDepositAddress(asset: KrakenCashOutAsset): Promise<{ address: string; method: string }> {
    const info = ASSETS[asset];
    const methods = await this.privateCall<Array<{ method: string; limit?: string | boolean; fee?: string }>>(
      '/0/private/DepositMethods',
      { asset: info.krakenAsset }
    );
    const chosen = methods.find((m) => m.method === info.depositMethod) ?? methods[0];
    if (!chosen) throw new Error(`Kraken offers no deposit method for ${info.symbol} right now.`);
    const addresses = await this.privateCall<Array<{ address: string; expiretm?: string; new?: boolean }>>(
      '/0/private/DepositAddresses',
      { asset: info.krakenAsset, method: chosen.method, new: true }
    );
    const address = addresses[0]?.address;
    if (!address) throw new Error(`Kraken did not return a deposit address for ${info.symbol}.`);
    return { address, method: chosen.method };
  }

  /** Recent deposits for the asset, newest first. */
  async getDepositStatus(asset: KrakenCashOutAsset, method: string): Promise<Array<{ txid?: string; amount: string; status: string; confirmations?: number }>> {
    const info = ASSETS[asset];
    return this.privateCall('/0/private/DepositStatus', { asset: info.krakenAsset, method });
  }

  /** Market sell. Returns the order id. Volume is rounded down to lot decimals. */
  async placeMarketSell(pair: string, volume: number): Promise<string> {
    const pairInfo = await getPairInfo(pair);
    const rounded = roundDownVolume(volume, pairInfo.lotDecimals);
    if (Number(rounded) <= 0) throw new Error('The sell amount rounds to zero at this pair\'s precision.');
    const result = await this.privateCall<{ txid?: string[] }>('/0/private/AddOrder', {
      pair,
      type: 'sell',
      ordertype: 'market',
      volume: rounded,
    });
    const txid = result.txid?.[0];
    if (!txid) throw new Error('Kraken did not return an order id for the sell.');
    return txid;
  }

  /** Order state: status, filled volume, cost, fee. */
  async getOrder(txid: string): Promise<{ status: string; volExec: number; cost: number; fee: number; price: number }> {
    const result = await this.privateCall<Record<string, { status: string; vol_exec: string; cost: string; fee: string; price: string }>>(
      '/0/private/QueryOrders',
      { txid }
    );
    const order = result[txid];
    if (!order) throw new Error(`Kraken has no order ${txid}.`);
    return {
      status: order.status,
      volExec: Number(order.vol_exec),
      cost: Number(order.cost),
      fee: Number(order.fee),
      price: Number(order.price),
    };
  }

  /** Live fee + limits for a CAD withdrawal to a pre-registered key. */
  async getWithdrawInfo(keyName: string, amountCad: number): Promise<{ fee: number; limit: number }> {
    const result = await this.privateCall<{ fee?: string; limit?: string }>('/0/private/WithdrawInfo', {
      asset: 'CAD',
      key: keyName,
      amount: amountCad.toFixed(2),
    });
    return { fee: Number(result.fee ?? NaN), limit: Number(result.limit ?? NaN) };
  }

  /**
   * Withdraws CAD to a pre-registered Kraken withdrawal key (the owner's
   * bank). Needs a key with withdrawal permission. Returns the refid.
   */
  async withdrawCad(keyName: string, amountCad: number): Promise<string> {
    const result = await this.privateCall<{ refid?: string }>('/0/private/Withdraw', {
      asset: 'CAD',
      key: keyName,
      amount: amountCad.toFixed(2),
    });
    if (!result.refid) throw new Error('Kraken did not return a withdrawal reference.');
    return result.refid;
  }

  /** Recent CAD withdrawals, newest first. */
  async getWithdrawStatus(): Promise<Array<{ refid?: string; amount: string; status: string }>> {
    return this.privateCall('/0/private/WithdrawStatus', { asset: 'CAD' });
  }
}

// ---------------------------------------------------------------------------
// Cash-out orchestration — wallet -> Kraken -> bank, one resumable job.
// The job object is plain data: the server stores it (Firestore) and passes
// it back into advanceCashOut() to move it forward. Every step appends a
// receipt. advanceCashOut() is idempotent: calling it twice never sells or
// withdraws twice.
// ---------------------------------------------------------------------------

export type CashOutStep =
  | 'awaiting_wallet_send' // deposit address ready; device must send
  | 'deposit_pending' // sent; waiting for Kraken to credit it
  | 'selling' // deposit credited; sell order placed or being placed
  | 'fx_pending' // DOT/ATOM only: USD sold, converting USD -> CAD
  | 'awaiting_withdraw' // CAD ready; withdraw by API or manual taps
  | 'withdraw_pending' // withdrawal submitted; waiting for the bank
  | 'done'
  | 'failed';

export type CashOutReceipt = {
  step: string;
  at: number;
  detail: string;
  txHash?: string;
  orderId?: string;
  refId?: string;
  amountCad?: number;
};

export type CashOutJob = {
  id: string;
  asset: CashOutAsset;
  amount: number; // crypto amount
  withdrawMethod: WithdrawMethod;
  apiWithdrawal: boolean; // owner-enabled; default false (manual taps)
  withdrawKeyName?: string; // pre-registered Kraken withdrawal key (his bank)
  step: CashOutStep;
  quote: CashOutQuote;
  depositAddress?: string;
  depositMethod?: string;
  walletTxHash?: string;
  sellOrderId?: string;
  fxOrderId?: string;
  cadReceived?: number; // actual CAD after the sell(s), before withdrawal fee
  withdrawRefId?: string;
  receipts: CashOutReceipt[];
  failure?: string;
  createdAt: number;
  updatedAt: number;
};

function receipt(job: CashOutJob, step: string, detail: string, extra: Partial<CashOutReceipt> = {}): void {
  job.receipts.push({ step, at: Date.now(), detail, ...extra });
  job.updatedAt = Date.now();
}

/**
 * Starts a cash-out: live quote (with real fees) + a fresh Kraken deposit
 * address. The returned job's next step is the wallet send on the device.
 */
export async function startCashOut(
  client: KrakenClient,
  args: { asset: CashOutAsset; amount: number; withdrawMethod: WithdrawMethod; apiWithdrawal?: boolean; withdrawKeyName?: string }
): Promise<CashOutJob> {
  // Wrapped execution gate: refuses 403 while mainnet reserves are not live.
  // Checked here (server-side) on every start, so no client can bypass it.
  const wrappedContract = isWrappedCashOutAsset(args.asset)
    ? assertAgwCashOutUnlocked(args.asset)
    : null;
  const fees = await client.getTradeFees();
  const quote = await quoteCashOut({ asset: args.asset, amount: args.amount, withdrawMethod: args.withdrawMethod, realFees: fees });
  const { address, method } = wrappedContract
    ? {
        address: wrappedContract,
        method: `${args.asset} mainnet contract (return for 1:1 redemption)`,
      }
    : await client.getDepositAddress(args.asset as KrakenCashOutAsset);
  const job: CashOutJob = {
    id: `cashout-${Date.now()}`,
    asset: args.asset,
    amount: args.amount,
    withdrawMethod: args.withdrawMethod,
    apiWithdrawal: args.apiWithdrawal ?? false,
    withdrawKeyName: args.withdrawKeyName,
    step: 'awaiting_wallet_send',
    quote,
    depositAddress: address,
    depositMethod: method,
    receipts: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  receipt(job, 'quoted', `Quote: ${args.amount} ${args.asset} -> $${quote.netCad} CAD net (${quote.route}, ${WITHDRAW_TERMS[args.withdrawMethod].label}, ${quote.eta}).`, { amountCad: quote.netCad });
  receipt(
    job,
    'deposit_address',
    wrappedContract
      ? `${method} ready: ${address}. Send ${args.amount} ${args.asset} there; the 1:1 ${WRAPPED_BINDINGS[args.asset as WrappedCashOutAsset].underlying} reserve is then sold on Kraken.`
      : `Kraken ${method} deposit address ready: ${address}`
  );
  return job;
}

/**
 * The exact instruction for the device: which signing-module function to
 * call, with what. The app shows the confirmation screen, then calls it.
 * Amounts are converted to base units without float drift.
 */
export function walletSendInstruction(job: CashOutJob): {
  signingFunction: string;
  toAddress: string;
  amount: string;
  plainWords: string;
} {
  if (!job.depositAddress) throw new Error('This cash-out has no deposit address yet. Start it again.');
  const decimals = isWrappedCashOutAsset(job.asset)
    ? WRAPPED_BINDINGS[job.asset].decimals
    : ASSETS[job.asset].decimals;
  const amountStr = formatPlainDecimal(job.amount, decimals);
  switch (job.asset) {
    case 'BTC':
      return {
        signingFunction: 'sendBitcoin',
        toAddress: job.depositAddress,
        amount: `${toBaseUnits(amountStr, 8).toString()} sats`,
        plainWords: `Send ${amountStr} BTC from the Alpha Genesis wallet to Kraken. This is a real Bitcoin send; Kraken credits it after network confirmations (about an hour).`,
      };
    case 'ETH':
      return {
        signingFunction: 'sendEth',
        toAddress: job.depositAddress,
        amount: `${amountStr} ETH`,
        plainWords: `Send ${amountStr} ETH from the Alpha Genesis wallet to Kraken. This is a real Ethereum send; Kraken credits it in a few minutes.`,
      };
    case 'SOL':
      return {
        signingFunction: 'sendSol',
        toAddress: job.depositAddress,
        amount: `${amountStr} SOL`,
        plainWords: `Send ${amountStr} SOL from the Alpha Genesis wallet to Kraken. This is a real Solana send; Kraken credits it in a few minutes.`,
      };
    case 'DOT':
      return {
        signingFunction: 'sendDot',
        toAddress: job.depositAddress,
        amount: `${toBaseUnits(amountStr, 10).toString()} planck`,
        plainWords: `Send ${amountStr} DOT from the Alpha Genesis wallet to Kraken. This is a real Polkadot send.`,
      };
    case 'ATOM':
      return {
        signingFunction: 'sendCosmos',
        toAddress: job.depositAddress,
        amount: `${toBaseUnits(amountStr, 6).toString()} uatom`,
        plainWords: `Send ${amountStr} ATOM from the Alpha Genesis wallet to Kraken. This is a real Cosmos send. Kraken deposits need the memo/address exactly as shown — copy the deposit address, do not type it.`,
      };
    case 'AGBTC':
    case 'AGETH': {
      // Only reachable after the reserves gate unlocked (startCashOut checks).
      const binding = WRAPPED_BINDINGS[job.asset];
      return {
        signingFunction: 'sendWrappedToken',
        toAddress: job.depositAddress,
        amount: `${wrappedAmountToBaseUnits(job.asset, amountStr).toString()} base units (${amountStr} ${job.asset})`,
        plainWords: `Return ${amountStr} ${job.asset} to the mainnet contract for 1:1 redemption. The ${binding.underlying} reserve is then sold on Kraken and CAD withdraws to your bank.`,
      };
    }
  }
}

/** Records the device's wallet send and moves the job to deposit-watching. */
export function confirmWalletSend(job: CashOutJob, txHash: string): CashOutJob {
  if (job.step !== 'awaiting_wallet_send') throw new Error(`This cash-out is at step "${job.step}", not waiting for a wallet send.`);
  job.walletTxHash = txHash;
  job.step = 'deposit_pending';
  receipt(job, 'wallet_send', `Sent ${job.amount} ${job.asset} from the wallet to Kraken.`, { txHash });
  return job;
}

const DEPOSIT_ETA: Record<CashOutAsset, string> = {
  AGBTC: 'Wrapped return is recorded from your confirmed transaction hash; the BTC reserve then sells on Kraken.',
  AGETH: 'Wrapped return is recorded from your confirmed transaction hash; the ETH reserve then sells on Kraken.',
  BTC: 'Bitcoin deposits credit after network confirmations, about an hour.',
  ETH: 'Ethereum deposits usually credit in a few minutes.',
  SOL: 'Solana deposits usually credit in a few minutes.',
  DOT: 'Polkadot deposits usually credit in a few minutes.',
  ATOM: 'Cosmos deposits usually credit in a few minutes.',
};

/**
 * Moves the job forward as far as it can go right now: checks the deposit,
 * sells when credited, converts USD->CAD for DOT/ATOM, and withdraws (API)
 * or hands over manual taps. Safe to call on a timer (e.g. every 2 minutes)
 * until the job is done or failed.
 */
export async function advanceCashOut(client: KrakenClient, job: CashOutJob): Promise<CashOutJob> {
  try {
    // Gate re-checked on every advance: a wrapped job can never execute
    // while mainnet reserves are not live, even if a job payload is forged.
    if (isWrappedCashOutAsset(job.asset)) assertAgwCashOutUnlocked(job.asset);
    if (job.step === 'deposit_pending' && isWrappedCashOutAsset(job.asset)) {
      receipt(
        job,
        'wrapped_return_recorded',
        `Owner-confirmed ${job.asset} return recorded${job.walletTxHash ? ` (tx ${job.walletTxHash})` : ''}. Selling the 1:1 ${WRAPPED_BINDINGS[job.asset].underlying} reserve on Kraken next.`,
        { txHash: job.walletTxHash }
      );
      job.step = 'selling';
    }
    if (job.step === 'deposit_pending') {
      const deposits = await client.getDepositStatus(job.asset as KrakenCashOutAsset, job.depositMethod ?? ASSETS[job.asset as KrakenCashOutAsset].depositMethod);
      // Prefer an exact blockchain-txid match; fall back to amount.
      const byTxid = job.walletTxHash
        ? deposits.find((d) => d.txid && d.txid.toLowerCase() === job.walletTxHash!.toLowerCase())
        : undefined;
      const match = byTxid ?? deposits.find((d) => Number(d.amount) >= job.amount * 0.999);
      if (match && match.status === 'Failure') {
        throw new Error(`Kraken marked this ${job.asset} deposit as failed. Check the deposit in Kraken — failed deposits are usually returned to the sending wallet. Do not send again until you see where the coins are.`);
      }
      const credited = match && match.status === 'Success' ? match : undefined;
      if (!credited) {
        receipt(job, 'deposit_waiting', `Waiting for Kraken to credit the ${job.asset} deposit. ${DEPOSIT_ETA[job.asset]}`);
        return job;
      }
      receipt(job, 'deposit_credited', `Kraken credited ${credited.amount} ${job.asset}.`, { txHash: credited.txid });
      job.step = 'selling';
    }

    if (job.step === 'selling') {
      const info = isWrappedCashOutAsset(job.asset)
        ? ASSETS[WRAPPED_BINDINGS[job.asset].underlying]
        : ASSETS[job.asset];
      if (!job.sellOrderId) {
        const balances = await client.getBalances();
        const held = Number(balances[info.krakenAsset] ?? balances[`X${info.krakenAsset}`] ?? 0);
        const sellVolume = Math.min(job.amount, held);
        if (sellVolume <= 0) throw new Error(`Kraken shows no ${job.asset} balance to sell. The deposit may still be settling.`);
        const pair = info.cadPair ?? info.usdPair!;
        job.sellOrderId = await client.placeMarketSell(pair, sellVolume);
        receipt(job, 'sell_placed', `Market sell placed: ${sellVolume} ${job.asset} on ${pair}.`, { orderId: job.sellOrderId });
      }
      const order = await client.getOrder(job.sellOrderId);
      if (order.status !== 'closed') {
        receipt(job, 'sell_waiting', `Sell order is ${order.status}; waiting for it to fill.`, { orderId: job.sellOrderId });
        return job;
      }
      if (info.cadPair) {
        job.cadReceived = round2(order.cost - order.fee);
        receipt(job, 'sold', `Sold ${order.volExec} ${job.asset} for $${job.cadReceived} CAD after Kraken's fee.`, { orderId: job.sellOrderId, amountCad: job.cadReceived });
        job.step = 'awaiting_withdraw';
      } else {
        const usdReceived = order.cost - order.fee;
        receipt(job, 'sold_usd', `Sold ${order.volExec} ${job.asset} for $${round2(usdReceived)} USD after Kraken's fee. Converting USD to CAD next.`, { orderId: job.sellOrderId });
        job.step = 'fx_pending';
        job.cadReceived = usdReceived; // temporarily holds USD until the FX leg closes
      }
    }

    if (job.step === 'fx_pending') {
      if (!job.fxOrderId) {
        const usdAmount = job.cadReceived ?? 0;
        if (usdAmount <= 0) throw new Error('No USD balance recorded for the USD->CAD conversion.');
        job.fxOrderId = await client.placeMarketSell(FX_PAIR, usdAmount);
        receipt(job, 'fx_placed', `Converting $${round2(usdAmount)} USD to CAD on ${FX_PAIR}.`, { orderId: job.fxOrderId });
      }
      const fxOrder = await client.getOrder(job.fxOrderId);
      if (fxOrder.status !== 'closed') {
        receipt(job, 'fx_waiting', `USD->CAD conversion is ${fxOrder.status}; waiting for it to fill.`, { orderId: job.fxOrderId });
        return job;
      }
      job.cadReceived = round2(fxOrder.cost - fxOrder.fee);
      receipt(job, 'fx_done', `Converted to $${job.cadReceived} CAD after fees.`, { orderId: job.fxOrderId, amountCad: job.cadReceived });
      job.step = 'awaiting_withdraw';
    }

    if (job.step === 'awaiting_withdraw') {
      const cad = job.cadReceived ?? 0;
      const terms = WITHDRAW_TERMS[job.withdrawMethod];
      if (cad <= 0) throw new Error('No CAD balance recorded to withdraw.');
      if (!job.apiWithdrawal) {
        receipt(
          job,
          'manual_withdraw',
          `Ready to withdraw $${cad} CAD. In the Kraken app: Funding -> Withdraw -> CAD -> ${terms.label} -> enter $${cad} -> confirm. ${terms.label} lands ${terms.eta}. This job finishes when the withdrawal shows in Kraken.`,
          { amountCad: cad }
        );
        job.step = 'withdraw_pending';
        return job;
      }
      if (!job.withdrawKeyName) throw new Error('API withdrawal is on but no Kraken withdrawal key name is set. Register the bank key in Kraken first.');
      const info = await client.getWithdrawInfo(job.withdrawKeyName, cad);
      const fee = Number.isFinite(info.fee) ? info.fee : terms.feeCad(cad);
      const net = round2(cad - fee);
      if (net < terms.minCad) throw new Error(`After the $${round2(fee)} withdrawal fee, $${net} CAD is below the ${terms.label} minimum of $${terms.minCad}.`);
      job.withdrawRefId = await client.withdrawCad(job.withdrawKeyName, cad);
      receipt(job, 'withdraw_submitted', `Withdrew $${cad} CAD by ${terms.label} (fee $${round2(fee)}); $${net} CAD lands ${terms.eta}.`, { refId: job.withdrawRefId, amountCad: net });
      job.step = 'withdraw_pending';
    }

    if (job.step === 'withdraw_pending') {
      const withdrawals = await client.getWithdrawStatus();
      const mine = job.withdrawRefId
        ? withdrawals.find((w) => w.refid === job.withdrawRefId)
        : withdrawals.find((w) => Number(w.amount) >= (job.cadReceived ?? 0) * 0.9);
      if (mine && (mine.status === 'Success' || mine.status === 'success')) {
        receipt(job, 'done', 'The money has landed. Cash-out complete.', { refId: mine.refid, amountCad: Number(mine.amount) });
        job.step = 'done';
      } else {
        receipt(job, 'withdraw_waiting', `Withdrawal is ${mine?.status ?? 'being processed'}; ${WITHDRAW_TERMS[job.withdrawMethod].label} lands ${WITHDRAW_TERMS[job.withdrawMethod].eta}.`);
      }
    }
    return job;
  } catch (err) {
    job.step = 'failed';
    job.failure = err instanceof Error ? err.message : String(err);
    receipt(job, 'failed', `Cash-out stopped: ${job.failure} No further steps will run automatically. Check Kraken before retrying so nothing is sold or withdrawn twice.`);
    return job;
  }
}

// ---------------------------------------------------------------------------
// Buying crypto in the app — licensed on-ramp partners.
// The partner takes the payment and runs identity checks; the crypto lands
// in the buyer's Alpha Genesis wallet. Until a partner account exists, the
// Buy screen says so plainly instead of pretending.
// ---------------------------------------------------------------------------

export type OnRampConfig = {
  banxaSubdomain?: string; // from the Banxa partner account
  mercuryoWidgetId?: string; // from the Mercuryo partner account
};

export type BuyOption = {
  provider: 'Banxa' | 'Mercuryo';
  url: string;
  note: string;
};

const BANXA_COINS: Record<KrakenCashOutAsset, string> = { BTC: 'BTC', ETH: 'ETH', SOL: 'SOL', DOT: 'DOT', ATOM: 'ATOM' };
const MERCURYO_COINS: Record<KrakenCashOutAsset, string> = { BTC: 'BTC', ETH: 'ETH', SOL: 'SOL', DOT: 'DOT', ATOM: 'ATOM' };

/**
 * Normalizes a Banxa merchant subdomain so values like "mybrand",
 * "mybrand.banxa.com", or "https://mybrand.banxa.com/" safely resolve
 * to a validated subdomain label without host injection.
 */
export function normalizeBanxaSubdomain(raw?: string): string | undefined {
  if (!raw) return undefined;
  let s = raw.trim().toLowerCase();
  if (!s) return undefined;
  s = s.replace(/^https?:\/\//, '').split('/')[0] ?? '';
  s = s.replace(/\.banxa\.com$/, '');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) return undefined;
  return s;
}

/** Validates a Mercuryo widget ID before embedding in the Mercuryo checkout URL. */
export function normalizeMercuryoWidgetId(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(s)) return undefined;
  return s;
}

/** Banxa hosted checkout URL (Canada: Interac e-Transfer and cards). */
export function buildBanxaBuyUrl(args: {
  subdomain: string;
  walletAddress: string;
  asset: KrakenCashOutAsset;
  cadAmount?: number;
}): string {
  const safeSubdomain = normalizeBanxaSubdomain(args.subdomain);
  if (!safeSubdomain) {
    throw new Error('Invalid BANXA_SUBDOMAIN configured in server secrets.');
  }
  const params = new URLSearchParams({
    coinType: BANXA_COINS[args.asset],
    walletAddress: args.walletAddress,
    fiatType: 'CAD',
    orderType: 'BUY',
  });
  if (args.cadAmount !== undefined) params.set('fiatAmount', args.cadAmount.toFixed(2));
  return `https://${safeSubdomain}.banxa.com/?${params.toString()}`;
}

/** Mercuryo widget URL (serves Canada; cards and bank options). */
export function buildMercuryoBuyUrl(args: {
  widgetId: string;
  walletAddress: string;
  asset: KrakenCashOutAsset;
  cadAmount?: number;
}): string {
  const safeWidgetId = normalizeMercuryoWidgetId(args.widgetId);
  if (!safeWidgetId) {
    throw new Error('Invalid MERCURYO_WIDGET_ID configured in server secrets.');
  }
  const params = new URLSearchParams({
    widget_id: safeWidgetId,
    type: 'buy',
    currency: MERCURYO_COINS[args.asset],
    address: args.walletAddress,
    fiat_currency: 'CAD',
  });
  if (args.cadAmount !== undefined) params.set('fiat_amount', args.cadAmount.toFixed(2));
  return `https://exchange.mercuryo.io/?${params.toString()}`;
}

/**
 * Buy options for the app's Buy screen. walletAddress must be the buyer's
 * own Alpha Genesis wallet address for that chain (from the signing
 * module's getSigningAddresses). AGW is not buyable until it is live on
 * mainnet with reserves and a pool.
 */
export function getBuyOptions(
  config: OnRampConfig,
  args: { asset: CashOutAsset | 'AGW'; walletAddress: string; cadAmount?: number }
): { configured: boolean; options: BuyOption[]; message: string } {
  if (args.asset === 'AGW') {
    return {
      configured: false,
      options: [],
      message: 'AGW is not buyable yet: it goes on sale only after it is deployed on mainnet with real BTC/ETH locked in the vault and a trading pool exists.',
    };
  }
  if (isWrappedCashOutAsset(args.asset)) {
    return {
      configured: false,
      options: [],
      message: `${args.asset} is not buyable yet: ${AGW_CASHOUT_LOCKED_LABEL}.`,
    };
  }
  if (!args.walletAddress) throw new Error('A wallet address is required so the purchased crypto lands in the right wallet.');
  const safeBanxa = normalizeBanxaSubdomain(config.banxaSubdomain);
  const safeMercuryo = normalizeMercuryoWidgetId(config.mercuryoWidgetId);
  const options: BuyOption[] = [];
  if (safeBanxa) {
    options.push({
      provider: 'Banxa',
      url: buildBanxaBuyUrl({ subdomain: safeBanxa, walletAddress: args.walletAddress, asset: args.asset, cadAmount: args.cadAmount }),
      note: 'Pay by Interac e-Transfer or card. Banxa verifies identity and sends the crypto to this wallet.',
    });
  }
  if (safeMercuryo) {
    options.push({
      provider: 'Mercuryo',
      url: buildMercuryoBuyUrl({ widgetId: safeMercuryo, walletAddress: args.walletAddress, asset: args.asset, cadAmount: args.cadAmount }),
      note: 'Pay by card. Mercuryo verifies identity and sends the crypto to this wallet.',
    });
  }
  if (options.length === 0) {
    return {
      configured: false,
      options,
      message: 'Buying in the app needs a payment partner account first (Banxa or Mercuryo — free to apply). Until then, buy on Kraken and withdraw to this wallet address.',
    };
  }
  return { configured: true, options, message: 'Choose a payment partner. The crypto lands in this wallet after payment clears.' };
}
