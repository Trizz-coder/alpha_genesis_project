export interface MarketTick {
  symbol: string;
  price: number;
  changePercent: number;
  volume: number;
  timestamp: number;
}

export type TickListener = (tick: MarketTick) => void;
export type StreamStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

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
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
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
      this.ws = new WebSocket(`${this.wsUrl}?token=${encodeURIComponent(this.apiKey)}`);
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
        // Normalize incoming provider tick format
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

  private sendSubscription(action: 'subscribe' | 'unsubscribe', symbol: string): void {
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
  +`}` 