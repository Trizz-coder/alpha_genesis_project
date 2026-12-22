export interface MarketTick {
  symbol: string;
  price: number;
  changePercent: number;
  volume: number;
  timestamp: number;
}

export type TickListener = (tick: MarketTick) => void;
export type StreamStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export type MarketSource = 'coingecko-live' | 'coinbase-live' | 'offline-reference';

export interface MarketAssetSnapshot {
  symbol: string;
  name: string;
  priceUsd: number;
  change24h: number;
  marketCapUsd: number;
  volume24hUsd: number;
  chain: string;
}

export interface MarketSnapshot {
  fetchedAt: number;
  source: MarketSource;
  assets: MarketAssetSnapshot[];
}

const COINGECKO_ASSETS: Array<{
  id: string;
  symbol: string;
  name: string;
  chain: string;
}> = [
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', chain: 'Bitcoin UTXO' },
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', chain: 'Ethereum EVM' },
  { id: 'solana', symbol: 'SOL', name: 'Solana', chain: 'Solana SVM' },
  { id: 'polkadot', symbol: 'DOT', name: 'Polkadot', chain: 'Substrate Relay' },
  { id: 'cosmos', symbol: 'ATOM', name: 'Cosmos', chain: 'Cosmos IBC' },
  { id: 'usd-coin', symbol: 'USDC', name: 'USD Coin', chain: 'Multi-Chain' },
];

const FALLBACK_ASSETS: MarketAssetSnapshot[] = [
  { symbol: 'BTC', name: 'Bitcoin', priceUsd: 94250, change24h: 0, marketCapUsd: 0, volume24hUsd: 0, chain: 'Bitcoin UTXO' },
  { symbol: 'ETH', name: 'Ethereum', priceUsd: 3340, change24h: 0, marketCapUsd: 0, volume24hUsd: 0, chain: 'Ethereum EVM' },
  { symbol: 'SOL', name: 'Solana', priceUsd: 218.5, change24h: 0, marketCapUsd: 0, volume24hUsd: 0, chain: 'Solana SVM' },
  { symbol: 'DOT', name: 'Polkadot', priceUsd: 8.65, change24h: 0, marketCapUsd: 0, volume24hUsd: 0, chain: 'Substrate Relay' },
  { symbol: 'ATOM', name: 'Cosmos', priceUsd: 8.12, change24h: 0, marketCapUsd: 0, volume24hUsd: 0, chain: 'Cosmos IBC' },
  { symbol: 'USDC', name: 'USD Coin', priceUsd: 1, change24h: 0, marketCapUsd: 0, volume24hUsd: 0, chain: 'Multi-Chain' },
];

const CACHE_TTL_MS = 60000;
const REQUEST_TIMEOUT_MS = 5000;

let cache: MarketSnapshot | null = null;
let inFlight: Promise<MarketSnapshot> | null = null;

interface CoinGeckoQuote {
  usd?: number;
  usd_market_cap?: number;
  usd_24h_vol?: number;
  usd_24h_change?: number;
}

function buildCoinGeckoUrl(): string {
  const ids = COINGECKO_ASSETS.map((a) => a.id).join(',');
  return (
    'https://api.coingecko.com/api/v3/simple/price' +
    `?ids=${ids}&vs_currencies=usd` +
    '&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true'
  );
}

function offlineSnapshot(): MarketSnapshot {
  return {
    fetchedAt: Date.now(),
    source: 'offline-reference',
    assets: FALLBACK_ASSETS,
  };
}

export async function fetchMarketSnapshot(
  forceRefresh = false
): Promise<MarketSnapshot> {
  const now = Date.now();

  if (!forceRefresh && cache && now - cache.fetchedAt < CACHE_TTL_MS) {
    return cache;
  }
  if (!forceRefresh && inFlight) {
    return inFlight;
  }

  inFlight = (async (): Promise<MarketSnapshot> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const resp = await fetch(buildCoinGeckoUrl(), {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) {
        throw new Error(`CoinGecko responded ${resp.status}`);
      }

      const json = (await resp.json()) as Record<string, CoinGeckoQuote>;
      const assets: MarketAssetSnapshot[] = [];

      for (const meta of COINGECKO_ASSETS) {
        const quote = json[meta.id];
        const priceUsd = quote?.usd;
        if (typeof priceUsd !== 'number' || !Number.isFinite(priceUsd)) {
          continue;
        }
        assets.push({
          symbol: meta.symbol,
          name: meta.name,
          priceUsd,
          change24h:
            typeof quote?.usd_24h_change === 'number' ? quote.usd_24h_change : 0,
          marketCapUsd:
            typeof quote?.usd_market_cap === 'number' ? quote.usd_market_cap : 0,
          volume24hUsd:
            typeof quote?.usd_24h_vol === 'number' ? quote.usd_24h_vol : 0,
          chain: meta.chain,
        });
      }

      if (assets.length === 0) {
        throw new Error('CoinGecko returned no usable prices');
      }

      const snapshot: MarketSnapshot = {
        fetchedAt: Date.now(),
        source: 'coingecko-live',
        assets,
      };
      cache = snapshot;
      return snapshot;
    } catch {
      return offlineSnapshot();
    } finally {
      clearTimeout(timer);
      inFlight = null;
    }
  })();

  return inFlight;
}

export function findPrice(
  snapshot: MarketSnapshot,
  symbol: string
): number | undefined {
  return snapshot.assets.find((a) => a.symbol === symbol.toUpperCase())?.priceUsd;
}

export function isLive(snapshot: MarketSnapshot): boolean {
  return snapshot.source !== 'offline-reference';
}

const BACKOFF_SCHEDULE_MS = [2000, 5000, 10000];

export class MarketDataStream {
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<TickListener>>();
  private statusListeners = new Set<(status: StreamStatus) => void>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private manuallyClosed = false;
  private reconnectAttempt = 0;

  constructor(
    private readonly wsUrl: string,
    private readonly apiKey: string
  ) {}

  onStatusChange(listener: (status: StreamStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatus(status: StreamStatus): void {
    this.statusListeners.forEach((cb) => cb(status));
  }

  getReconnectAttempt(): number {
    return this.reconnectAttempt;
  }

  connect(): void {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.manuallyClosed = false;
    this.emitStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
    try {
      this.ws = new WebSocket(
        `${this.wsUrl}?token=${encodeURIComponent(this.apiKey)}`
      );
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.emitStatus('open');
      for (const symbol of this.listeners.keys()) {
        this.sendSubscription('subscribe', symbol);
      }
    };
    this.ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data));
        if (payload?.symbol && typeof payload?.price === 'number') {
          const tick: MarketTick = {
            symbol: String(payload.symbol).toUpperCase(),
            price: payload.price,
            changePercent: Number(payload.changePercent ?? 0),
            volume: Number(payload.volume ?? 0),
            timestamp: Number(payload.timestamp ?? Date.now()),
          };
          this.listeners.get(tick.symbol)?.forEach((cb) => cb(tick));
        }
      } catch {
        // Ignore non-tick heartbeat frames
      }
    };
    this.ws.onclose = () => {
      this.ws = null;
      if (this.manuallyClosed) {
        this.emitStatus('closed');
      } else {
        this.scheduleReconnect();
      }
    };
    this.ws.onerror = () => {
      // Handled via onclose backoff reconnect cycle
    };
  }

  private scheduleReconnect(): void {
    if (this.manuallyClosed) return;
    const idx = Math.min(this.reconnectAttempt, BACKOFF_SCHEDULE_MS.length - 1);
    const delayMs = BACKOFF_SCHEDULE_MS[idx];
    this.reconnectAttempt += 1;
    this.emitStatus('reconnecting');
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manuallyClosed) {
        this.connect();
      }
    }, delayMs);
  }

  forceReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
    this.manuallyClosed = false;
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.connect();
  }

  subscribe(symbol: string, callback: TickListener): () => void {
    const upper = symbol.toUpperCase();
    if (!this.listeners.has(upper)) {
      this.listeners.set(upper, new Set());
      this.sendSubscription('subscribe', upper);
    }
    this.listeners.get(upper)!.add(callback);

    return () => {
      const set = this.listeners.get(upper);
      if (!set) return;
      set.delete(callback);
      if (set.size === 0) {
        this.listeners.delete(upper);
        this.sendSubscription('unsubscribe', upper);
      }
    };
  }

  private sendSubscription(
    action: 'subscribe' | 'unsubscribe',
    symbol: string
  ): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: action, symbol }));
    }
  }

  disconnect(): void {
    this.manuallyClosed = true;
    this.reconnectAttempt = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.emitStatus('closed');
  }
}
