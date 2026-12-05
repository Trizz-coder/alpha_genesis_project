// AlphaGenesis-IBKR-Client.ts
//
// Server-side Interactive Brokers (IBKR) Client Portal Web API client
// using OAuth 1.0a (RSA-SHA256 + Diffie-Hellman Live Session Token + HMAC-SHA256).
//
// SECURITY RULES:
// - Server-side ONLY. Never import this module into browser/client bundles.
// - Secrets come from server environment / server-side secret storage only.
// - Never log or return private keys, access tokens, or secrets.
// - Paper-first: orders refused unless account ID starts with "DU", or
//   IBKR_ALLOW_LIVE === "true" and account ID starts with "U".
// - US listings only: Canadian-market exchanges (TSE/TSX etc.) are refused.

import {
  createHmac,
  createSign,
  generateKeyPairSync,
  getDiffieHellman,
  privateDecrypt,
  randomBytes,
  constants as cryptoConstants,
} from 'node:crypto';

const IBKR_BASE_URL = 'https://api.ibkr.com/v1/api';
const REQUEST_TIMEOUT_MS = 12_000;
const MIN_REQUEST_INTERVAL_MS = 110; // Strict <= 10 req/s throttle (9.09 req/s max)

const CANADIAN_EXCHANGES = new Set([
  'TSE',
  'TSX',
  'TSXV',
  'VENTURE',
  'ALPHA',
  'OMEGA',
  'CSE',
  'PURE',
  'NEO',
  'AEQUITAS',
  'CANADA',
  'CDNX',
]);

export interface IbkrOAuthKit {
  signaturePrivateKeyPem: string;
  publicSignaturePem: string;
  encryptionPrivateKeyPem: string;
  publicEncryptionPem: string;
  dhPrimeHex: string;
  dhParamPem: string;
}

export interface IbkrClientConfig {
  consumerKey: string;
  accessToken: string;
  accessTokenSecret: string;
  signaturePrivateKeyPem: string;
  encryptionPrivateKeyPem: string;
  dhPrimeHex: string;
  accountId: string;
  allowLive: boolean;
  baseUrl?: string;
}

export interface IbkrEnvOverrides {
  consumerKey?: string;
  accessToken?: string;
  accessTokenSecret?: string;
  signaturePrivateKey?: string;
  encryptionPrivateKey?: string;
  dhPrimeHex?: string;
  accountId?: string;
  allowLive?: string;
}

export interface IbkrAccount {
  id: string;
  accountId: string;
  accountTitle?: string;
  type?: string;
  currency?: string;
  tradingType?: string;
}

export interface IbkrContractSearchResult {
  conid: number;
  symbol: string;
  companyName?: string;
  exchange?: string;
  listingExchange?: string;
  secType?: string;
  currency?: string;
  raw?: unknown;
}

export interface IbkrMarketSnapshot {
  conid: number;
  symbol?: string;
  lastPrice: number | null;
  bidPrice: number | null;
  askPrice: number | null;
  volume?: number | null;
  updatedAt?: string;
  delayed?: boolean;
  raw?: Record<string, unknown>;
}

export type IbkrOrderSide = 'BUY' | 'SELL';
export type IbkrOrderType = 'MKT' | 'LMT';

export interface IbkrOrderInput {
  accountId?: string;
  conid: number;
  symbol: string;
  exchange?: string;
  side: IbkrOrderSide;
  quantity: number;
  orderType: IbkrOrderType;
  limitPrice?: number;
  tif?: 'DAY' | 'GTC';
}

export interface IbkrOrderPreview {
  ok: boolean;
  accountId: string;
  paperTrade: boolean;
  symbol: string;
  exchange: string;
  conid: number;
  side: IbkrOrderSide;
  quantity: number;
  orderType: IbkrOrderType;
  limitPrice?: number;
  estimatedCost: number | null;
  commission: number | null;
  currency: string;
  warningText: string;
  raw?: unknown;
}

export interface IbkrOrderReceipt {
  ok: boolean;
  orderId: string;
  orderStatus: string;
  accountId: string;
  paperTrade: boolean;
  symbol: string;
  exchange: string;
  conid: number;
  side: IbkrOrderSide;
  quantity: number;
  orderType: IbkrOrderType;
  limitPrice?: number;
  submittedAt: string;
  message: string;
  raw?: unknown;
}

/**
 * IBKR consumer keys are strictly 9 uppercase ASCII letters (A-Z).
 */
export function isValidConsumerKey(value: string): boolean {
  if (typeof value !== 'string') return false;
  return /^[A-Z]{9}$/.test(value.trim());
}

function encodeDerLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let rem = len;
  while (rem > 0) {
    bytes.unshift(rem & 0xff);
    rem >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function encodeDerInteger(unsignedBigEndian: Buffer): Buffer {
  let buf = unsignedBigEndian;
  while (buf.length > 1 && buf[0] === 0) {
    buf = buf.subarray(1);
  }
  if (buf.length === 0) {
    buf = Buffer.from([0]);
  }
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
  return Buffer.concat([Buffer.from([0x02]), encodeDerLength(buf.length), buf]);
}

function encodeDhParamPem(primeBuffer: Buffer, generator = 2): string {
  const primeInt = encodeDerInteger(primeBuffer);
  const genBuf = Buffer.from([generator]);
  const genInt = encodeDerInteger(genBuf);
  const seqBody = Buffer.concat([primeInt, genInt]);
  const der = Buffer.concat([Buffer.from([0x30]), encodeDerLength(seqBody.length), seqBody]);
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  return `-----BEGIN DH PARAMETERS-----\n${lines.join('\n')}\n-----END DH PARAMETERS-----\n`;
}

/**
 * Generates an IBKR OAuth 1.0a key kit:
 * - 2048-bit RSA signature keypair (private PEM + public PEM)
 * - 2048-bit RSA encryption keypair (private PEM + public PEM)
 * - 2048-bit MODP Group 14 Diffie-Hellman prime (hex + PKCS#3 dhparam.pem)
 */
export function generateIbkrOAuthKit(): IbkrOAuthKit {
  const sigPair = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const encPair = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const dh = getDiffieHellman('modp14');
  const primeBuf = dh.getPrime();
  const dhPrimeHex = primeBuf.toString('hex');
  const dhParamPem = encodeDhParamPem(primeBuf, 2);

  return {
    signaturePrivateKeyPem: sigPair.privateKey,
    publicSignaturePem: sigPair.publicKey,
    encryptionPrivateKeyPem: encPair.privateKey,
    publicEncryptionPem: encPair.publicKey,
    dhPrimeHex,
    dhParamPem,
  };
}

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

export function assertOrderAllowed(params: {
  accountId: string;
  allowLive: boolean;
  exchange?: string;
  symbol?: string;
}): { isPaper: boolean } {
  const acct = (params.accountId || '').trim();
  if (!acct) {
    throw new Error('Missing IBKR secret: IBKR_ACCOUNT_ID');
  }

  const isPaper = acct.startsWith('DU');
  const isLiveAllowed = params.allowLive === true && acct.startsWith('U');
  if (!isPaper && !isLiveAllowed) {
    throw new Error(
      `Refused: Account "${acct}" is not permitted. Orders require a paper account starting with "DU", or a live account starting with "U" when IBKR_ALLOW_LIVE="true".`
    );
  }

  const cleanExchange = (params.exchange || '').trim().toUpperCase();
  const cleanSymbol = (params.symbol || '').trim().toUpperCase();

  if (
    CANADIAN_EXCHANGES.has(cleanExchange) ||
    cleanExchange.includes('TSX') ||
    cleanExchange.includes('TSE') ||
    cleanExchange.includes('TORONTO') ||
    cleanExchange.includes('CANADA') ||
    /\.(TO|V|CN|NE)$/.test(cleanSymbol)
  ) {
    throw new Error(
      `Refused: Canadian-market exchange ("${cleanExchange || cleanSymbol}") is not allowed. Only US listings (e.g., NASDAQ, NYSE) are permitted.`
    );
  }

  return { isPaper };
}

function rfc3986Encode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => {
    return '%' + c.charCodeAt(0).toString(16).toUpperCase();
  });
}

function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  if (modulus <= 1n) return 0n;
  let result = 1n;
  let b = base % modulus;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    e >>= 1n;
    b = (b * b) % modulus;
  }
  return result;
}

function bigIntToPositiveTwosComplement(n: bigint): Buffer {
  let hex = n.toString(16);
  if (hex.length % 2 !== 0) hex = '0' + hex;
  const raw = Buffer.from(hex, 'hex');
  if (raw.length === 0) return Buffer.from([0x00]);
  if (raw[0] & 0x80) {
    return Buffer.concat([Buffer.from([0x00]), raw]);
  }
  return raw;
}

function parseIbkrPrice(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    // IBKR prefixes delayed or closing values with 'C', 'H', etc. e.g. "C136.42"
    const cleaned = raw.replace(/^[^0-9.-]+/, '').replace(/,/g, '').trim();
    if (!cleaned) return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

export function ibkrClientFromEnv(overrides: IbkrEnvOverrides = {}): AlphaGenesisIbkrClient {
  const consumerKey = (overrides.consumerKey ?? process.env.IBKR_CONSUMER_KEY ?? '').trim();
  const accessToken = (overrides.accessToken ?? process.env.IBKR_ACCESS_TOKEN ?? '').trim();
  const accessTokenSecret = (overrides.accessTokenSecret ?? process.env.IBKR_ACCESS_TOKEN_SECRET ?? '').trim();
  const signaturePrivateKeyPem = normalizePem(
    overrides.signaturePrivateKey ?? process.env.IBKR_SIGNATURE_PRIVATE_KEY ?? ''
  );
  const encryptionPrivateKeyPem = normalizePem(
    overrides.encryptionPrivateKey ?? process.env.IBKR_ENCRYPTION_PRIVATE_KEY ?? ''
  );
  const dhPrimeHex = (overrides.dhPrimeHex ?? process.env.IBKR_DH_PRIME_HEX ?? '').trim();
  const accountId = (overrides.accountId ?? process.env.IBKR_ACCOUNT_ID ?? '').trim();
  const allowLiveRaw = (overrides.allowLive ?? process.env.IBKR_ALLOW_LIVE ?? 'false').trim();

  if (!consumerKey) throw new Error('Missing IBKR secret: IBKR_CONSUMER_KEY');
  if (!isValidConsumerKey(consumerKey)) {
    throw new Error('Invalid IBKR_CONSUMER_KEY: must be exactly 9 uppercase letters A-Z.');
  }
  if (!signaturePrivateKeyPem) throw new Error('Missing IBKR secret: IBKR_SIGNATURE_PRIVATE_KEY');
  if (!encryptionPrivateKeyPem) throw new Error('Missing IBKR secret: IBKR_ENCRYPTION_PRIVATE_KEY');
  if (!dhPrimeHex) throw new Error('Missing IBKR secret: IBKR_DH_PRIME_HEX');
  if (!accessToken) throw new Error('Missing IBKR secret: IBKR_ACCESS_TOKEN');
  if (!accessTokenSecret) throw new Error('Missing IBKR secret: IBKR_ACCESS_TOKEN_SECRET');

  return new AlphaGenesisIbkrClient({
    consumerKey,
    accessToken,
    accessTokenSecret,
    signaturePrivateKeyPem,
    encryptionPrivateKeyPem,
    dhPrimeHex,
    accountId,
    allowLive: allowLiveRaw === 'true',
  });
}

export class AlphaGenesisIbkrClient {
  private readonly cfg: IbkrClientConfig;
  private readonly baseUrl: string;
  private liveSessionToken: string | null = null;
  private liveSessionExpiresMs = 0;
  private brokerageSessionReady = false;
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;

  constructor(config: IbkrClientConfig) {
    this.cfg = config;
    this.baseUrl = (config.baseUrl || IBKR_BASE_URL).replace(/\/+$/, '');
  }

  getAccountSafetyState() {
    const accountId = this.cfg.accountId;
    const isPaperAccount = accountId.startsWith('DU');
    return {
      accountId,
      isPaperAccount,
      allowLive: this.cfg.allowLive,
    };
  }

  private async enqueueThrottled<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const elapsed = Date.now() - this.lastRequestAt;
      if (elapsed < MIN_REQUEST_INTERVAL_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_REQUEST_INTERVAL_MS - elapsed));
      }
      this.lastRequestAt = Date.now();
      return fn();
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private decryptPrependHex(): string {
    const ciphertext = Buffer.from(this.cfg.accessTokenSecret, 'base64');
    const decrypted = privateDecrypt(
      {
        key: this.cfg.encryptionPrivateKeyPem,
        padding: cryptoConstants.RSA_PKCS1_PADDING,
      },
      ciphertext
    );
    return decrypted.toString('hex');
  }

  private async obtainLiveSessionToken(): Promise<string> {
    if (this.liveSessionToken && Date.now() < this.liveSessionExpiresMs - 60_000) {
      return this.liveSessionToken;
    }

    const prependHex = this.decryptPrependHex();
    const dhPrime = BigInt('0x' + this.cfg.dhPrimeHex.replace(/^0x/i, ''));
    const dhRandom = BigInt('0x' + randomBytes(32).toString('hex'));
    const dhChallenge = modPow(2n, dhRandom, dhPrime).toString(16);

    const url = `${this.baseUrl}/oauth/live_session_token`;
    const oauthParams: Record<string, string> = {
      diffie_hellman_challenge: dhChallenge,
      oauth_consumer_key: this.cfg.consumerKey,
      oauth_nonce: randomBytes(16).toString('hex'),
      oauth_signature_method: 'RSA-SHA256',
      oauth_timestamp: String(Math.floor(Date.now() / 1000)),
      oauth_token: this.cfg.accessToken,
    };

    const sortedParamStr = Object.entries(oauthParams)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
      .join('&');

    const baseString = `${prependHex}POST&${rfc3986Encode(url)}&${rfc3986Encode(sortedParamStr)}`;
    const signer = createSign('RSA-SHA256');
    signer.update(baseString, 'utf8');
    const signature = signer.sign(this.cfg.signaturePrivateKeyPem, 'base64');

    const authHeaderParams = {
      ...oauthParams,
      oauth_signature: signature,
    };
    const authHeader =
      'OAuth realm="limited_poa", ' +
      Object.entries(authHeaderParams)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}="${rfc3986Encode(v)}"`)
        .join(', ');

    const data = await this.enqueueThrottled(async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      try {
        const resp = await fetch(url, {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            Authorization: authHeader,
            Accept: 'application/json',
            'User-Agent': 'AlphaGenesis/1.0',
          },
        });
        const text = await resp.text();
        if (!resp.ok) {
          throw new Error(`IBKR OAuth LST error (HTTP ${resp.status}): ${text || resp.statusText}`);
        }
        return JSON.parse(text) as {
          diffie_hellman_response?: string;
          live_session_token_signature?: string;
          live_session_token_expiration?: number;
          error?: string;
        };
      } finally {
        clearTimeout(timer);
      }
    });

    if (!data.diffie_hellman_response || !data.live_session_token_signature) {
      throw new Error(data.error || 'IBKR OAuth LST response missing diffie_hellman_response.');
    }

    const dhResponse = BigInt('0x' + data.diffie_hellman_response.replace(/^0x/i, ''));
    const sharedSecret = modPow(dhResponse, dhRandom, dhPrime);
    const sharedSecretBytes = bigIntToPositiveTwosComplement(sharedSecret);
    const lstBytes = createHmac('sha1', sharedSecretBytes)
      .update(Buffer.from(prependHex, 'hex'))
      .digest();

    const computedSig = createHmac('sha1', lstBytes)
      .update(this.cfg.consumerKey, 'utf8')
      .digest('hex');

    if (computedSig.toLowerCase() !== data.live_session_token_signature.toLowerCase()) {
      throw new Error('IBKR live_session_token signature verification failed.');
    }

    this.liveSessionToken = lstBytes.toString('base64');
    this.liveSessionExpiresMs =
      typeof data.live_session_token_expiration === 'number' && data.live_session_token_expiration > Date.now()
        ? data.live_session_token_expiration
        : Date.now() + 23 * 60 * 60 * 1000;

    return this.liveSessionToken;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    query?: Record<string, string | number | undefined>,
    body?: unknown
  ): Promise<T> {
    const lst = await this.obtainLiveSessionToken();
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const baseTargetUrl = `${this.baseUrl}${cleanPath}`;

    const queryEntries: Array<[string, string]> = [];
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) {
          queryEntries.push([k, String(v)]);
        }
      }
    }

    const oauthParams: Record<string, string> = {
      oauth_consumer_key: this.cfg.consumerKey,
      oauth_nonce: randomBytes(16).toString('hex'),
      oauth_signature_method: 'HMAC-SHA256',
      oauth_timestamp: String(Math.floor(Date.now() / 1000)),
      oauth_token: this.cfg.accessToken,
    };

    const allSigParams: Array<[string, string]> = [
      ...Object.entries(oauthParams),
      ...queryEntries,
    ].sort(([a], [b]) => a.localeCompare(b));

    const paramString = allSigParams
      .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
      .join('&');

    const baseString = `${method}&${rfc3986Encode(baseTargetUrl)}&${rfc3986Encode(paramString)}`;
    const signature = createHmac('sha256', Buffer.from(lst, 'base64'))
      .update(baseString, 'utf8')
      .digest('base64');

    const authHeader =
      'OAuth realm="limited_poa", ' +
      Object.entries({ ...oauthParams, oauth_signature: signature })
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}="${rfc3986Encode(v)}"`)
        .join(', ');

    const queryString =
      queryEntries.length > 0
        ? '?' + queryEntries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
        : '';
    const fullUrl = `${baseTargetUrl}${queryString}`;

    return this.enqueueThrottled(async () => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      try {
        const resp = await fetch(fullUrl, {
          method,
          signal: ctrl.signal,
          headers: {
            Authorization: authHeader,
            Accept: 'application/json',
            'User-Agent': 'AlphaGenesis/1.0',
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const text = await resp.text();
        if (!resp.ok) {
          let detail = text || resp.statusText;
          try {
            const parsed = JSON.parse(text) as { error?: string; message?: string };
            detail = parsed.error || parsed.message || detail;
          } catch {
            // keep text
          }
          throw new Error(`IBKR API HTTP ${resp.status}: ${detail}`);
        }
        return (text ? JSON.parse(text) : {}) as T;
      } finally {
        clearTimeout(timer);
      }
    });
  }

  async initBrokerageSession(): Promise<void> {
    if (this.brokerageSessionReady) return;
    await this.request('POST', '/iserver/auth/ssodh/init', undefined, {
      publish: true,
      compete: true,
    });
    this.brokerageSessionReady = true;
  }

  async getAccounts(): Promise<IbkrAccount[]> {
    const raw = await this.request<unknown>('GET', '/portfolio/accounts');
    if (Array.isArray(raw)) {
      return raw.map((item) => {
        const rec = (item || {}) as Record<string, unknown>;
        const acctId = String(rec.accountId || rec.id || '');
        return {
          id: String(rec.id || acctId),
          accountId: acctId,
          accountTitle: typeof rec.accountTitle === 'string' ? rec.accountTitle : undefined,
          type: typeof rec.type === 'string' ? rec.type : undefined,
          currency: typeof rec.currency === 'string' ? rec.currency : undefined,
          tradingType: typeof rec.tradingType === 'string' ? rec.tradingType : undefined,
        };
      });
    }
    return [];
  }

  async searchContract(symbol: string): Promise<IbkrContractSearchResult[]> {
    const clean = symbol.trim().toUpperCase();
    if (!/^[A-Z0-9.-]{1,12}$/.test(clean)) {
      throw new Error(`Invalid stock ticker "${symbol}".`);
    }
    await this.initBrokerageSession();
    const raw = await this.request<Array<Record<string, unknown>>>('GET', '/iserver/secdef/search', {
      symbol: clean,
      name: 'true',
      secType: 'STK',
    });

    if (!Array.isArray(raw)) return [];

    const mapped: IbkrContractSearchResult[] = [];
    for (const item of raw) {
      const conid = Number(item.conid);
      if (!Number.isFinite(conid) || conid <= 0) continue;
      const description = typeof item.description === 'string' ? item.description : '';
      const header = typeof item.companyHeader === 'string' ? item.companyHeader : '';
      const exchangeFromDesc = description.split(' - ')[0]?.trim() || '';
      const exchangeGuess =
        (typeof item.exchange === 'string' && item.exchange) ||
        (typeof item.listingExchange === 'string' && item.listingExchange) ||
        exchangeFromDesc ||
        (header.includes('NASDAQ') ? 'NASDAQ' : header.includes('NYSE') ? 'NYSE' : '');

      const sections = Array.isArray(item.sections) ? (item.sections as Array<Record<string, unknown>>) : [];
      const stkSection = sections.find((s) => s.secType === 'STK');
      const sectionEx = typeof stkSection?.exchange === 'string' ? stkSection.exchange : '';

      const exchange = (exchangeGuess || sectionEx || 'US').toUpperCase();
      if (CANADIAN_EXCHANGES.has(exchange) || exchange.includes('TSX') || exchange.includes('TSE')) {
        continue; // Skip Canadian listings; assertOrderAllowed also blocks explicitly
      }

      mapped.push({
        conid,
        symbol: String(item.symbol || clean).toUpperCase(),
        companyName: typeof item.companyName === 'string' ? item.companyName : description,
        exchange,
        listingExchange: exchange,
        secType: 'STK',
        currency: 'USD',
        raw: item,
      });
    }

    return mapped;
  }

  async marketDataSnapshot(conids: number[], fields: string[] = ['31', '84', '86', '88']): Promise<IbkrMarketSnapshot[]> {
    if (!Array.isArray(conids) || conids.length === 0) {
      throw new Error('At least one IBKR contract ID (conid) is required.');
    }
    await this.initBrokerageSession();
    const query = {
      conids: conids.join(','),
      fields: fields.join(','),
    };

    // IBKR Client Portal often returns fields on the second call after priming the snapshot stream.
    let raw = await this.request<Array<Record<string, unknown>>>('GET', '/iserver/marketdata/snapshot', query);
    const hasPrice = Array.isArray(raw) && raw.some((row) => parseIbkrPrice(row['31']) !== null || parseIbkrPrice(row['84']) !== null);
    if (!hasPrice) {
      raw = await this.request<Array<Record<string, unknown>>>('GET', '/iserver/marketdata/snapshot', query);
    }

    if (!Array.isArray(raw)) return [];
    return raw.map((row) => {
      const lastRaw = row['31'];
      const delayed = typeof lastRaw === 'string' && /^[A-Za-z]/.test(lastRaw.trim());
      return {
        conid: Number(row.conid),
        symbol: typeof row['55'] === 'string' ? row['55'] : undefined,
        lastPrice: parseIbkrPrice(lastRaw),
        bidPrice: parseIbkrPrice(row['84']),
        askPrice: parseIbkrPrice(row['86']),
        volume: parseIbkrPrice(row['88']),
        updatedAt: typeof row._updated === 'number' ? new Date(row._updated).toISOString() : new Date().toISOString(),
        delayed,
        raw: row,
      };
    });
  }

  async previewOrder(input: IbkrOrderInput): Promise<IbkrOrderPreview> {
    const accountId = (input.accountId || this.cfg.accountId || '').trim();
    const { isPaper } = assertOrderAllowed({
      accountId,
      allowLive: this.cfg.allowLive,
      exchange: input.exchange,
      symbol: input.symbol,
    });

    if (!Number.isFinite(input.conid) || input.conid <= 0) {
      throw new Error('Valid IBKR contract ID (conid) is required.');
    }
    if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
      throw new Error('Order quantity must be greater than zero.');
    }
    if (input.orderType === 'LMT' && (!Number.isFinite(input.limitPrice) || (input.limitPrice ?? 0) <= 0)) {
      throw new Error('Limit price must be greater than zero for LMT orders.');
    }

    await this.initBrokerageSession();
    const payload = {
      orders: [
        {
          acctId: accountId,
          conid: input.conid,
          secType: `${input.conid}:STK`,
          cOID: `AG-${Date.now()}`,
          orderType: input.orderType,
          side: input.side,
          quantity: input.quantity,
          tif: input.tif || 'DAY',
          ...(input.orderType === 'LMT' ? { price: input.limitPrice } : {}),
        },
      ],
    };

    const raw = await this.request<Record<string, unknown>>(
      'POST',
      `/iserver/account/${encodeURIComponent(accountId)}/orders/whatif`,
      undefined,
      payload
    );

    const amtObj = (raw.amount || {}) as Record<string, unknown>;
    const estimatedCost = parseIbkrPrice(amtObj.amount);
    const commission = parseIbkrPrice(amtObj.commission);
    const currency = typeof amtObj.currency === 'string' ? amtObj.currency : 'USD';

    return {
      ok: true,
      accountId,
      paperTrade: isPaper,
      symbol: input.symbol.toUpperCase(),
      exchange: (input.exchange || 'NASDAQ').toUpperCase(),
      conid: input.conid,
      side: input.side,
      quantity: input.quantity,
      orderType: input.orderType,
      limitPrice: input.limitPrice,
      estimatedCost,
      commission,
      currency,
      warningText: isPaper ? 'Paper trade — no real money' : 'LIVE ORDER — REAL MONEY',
      raw,
    };
  }

  async placeOrder(input: IbkrOrderInput): Promise<IbkrOrderReceipt> {
    const accountId = (input.accountId || this.cfg.accountId || '').trim();
    const { isPaper } = assertOrderAllowed({
      accountId,
      allowLive: this.cfg.allowLive,
      exchange: input.exchange,
      symbol: input.symbol,
    });

    if (!Number.isFinite(input.conid) || input.conid <= 0) {
      throw new Error('Valid IBKR contract ID (conid) is required.');
    }
    if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
      throw new Error('Order quantity must be greater than zero.');
    }
    if (input.orderType === 'LMT' && (!Number.isFinite(input.limitPrice) || (input.limitPrice ?? 0) <= 0)) {
      throw new Error('Limit price must be greater than zero for LMT orders.');
    }

    await this.initBrokerageSession();
    const payload = {
      orders: [
        {
          acctId: accountId,
          conid: input.conid,
          secType: `${input.conid}:STK`,
          cOID: `AG-${Date.now()}`,
          orderType: input.orderType,
          side: input.side,
          quantity: input.quantity,
          tif: input.tif || 'DAY',
          ...(input.orderType === 'LMT' ? { price: input.limitPrice } : {}),
        },
      ],
    };

    let response = await this.request<Array<Record<string, unknown>>>(
      'POST',
      `/iserver/account/${encodeURIComponent(accountId)}/orders`,
      undefined,
      payload
    );

    // IBKR returns confirmation prompts with `id` and `message` up to 3 hops after user on-screen confirm
    let safetyHops = 0;
    while (Array.isArray(response) && response[0]?.id && !response[0]?.order_id && safetyHops < 3) {
      safetyHops += 1;
      const replyId = String(response[0].id);
      response = await this.request<Array<Record<string, unknown>>>(
        'POST',
        `/iserver/reply/${encodeURIComponent(replyId)}`,
        undefined,
        { confirmed: true }
      );
    }

    const first = Array.isArray(response) ? response[0] || {} : {};
    const orderId = String(first.order_id || first.orderId || '');
    if (!orderId) {
      const msg =
        (Array.isArray(first.message) ? first.message.join(' ') : typeof first.message === 'string' ? first.message : '') ||
        (typeof first.error === 'string' ? first.error : '') ||
        'IBKR did not return an order ID.';
      throw new Error(msg);
    }

    return {
      ok: true,
      orderId,
      orderStatus: String(first.order_status || first.status || 'Submitted'),
      accountId,
      paperTrade: isPaper,
      symbol: input.symbol.toUpperCase(),
      exchange: (input.exchange || 'NASDAQ').toUpperCase(),
      conid: input.conid,
      side: input.side,
      quantity: input.quantity,
      orderType: input.orderType,
      limitPrice: input.limitPrice,
      submittedAt: new Date().toISOString(),
      message: `${isPaper ? 'Paper' : 'Live'} IBKR ${input.side} ${input.quantity} ${input.symbol.toUpperCase()} accepted (Order ID ${orderId}).`,
      raw: response,
    };
  }
}
