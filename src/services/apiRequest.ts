// Browser-safe Alpha Genesis publishable key (Render: VITE_ALPHA_PUBLISHABLE_KEY).
// The matching ALPHA_SECRET_KEY must stay server-side and is never read here.
const rawPublishableKey =
  typeof import.meta !== 'undefined' && import.meta.env
    ? String(import.meta.env.VITE_ALPHA_PUBLISHABLE_KEY || '').trim()
    : '';
// Only send header-safe values; a malformed key must never break fetch.
export const ALPHA_PUBLISHABLE_KEY = /^[\x21-\x7e]{1,256}$/.test(rawPublishableKey)
  ? rawPublishableKey
  : '';

export const isAlphaPublishableKeyConfigured = ALPHA_PUBLISHABLE_KEY.length > 0;

let warnedInvalidApiBase = false;

/**
 * VITE_API_BASE_URL is OPTIONAL and only for a separately hosted
 * frontend. It must be a real http(s) URL. Anything else (e.g. a key or
 * hash pasted into that Render row by mistake) used to be glued onto
 * every API path, producing relative URLs like
 * "<junk>/api/auth/status" that the SPA fallback answered with 200
 * HTML — so the account panel, diagnostics, stocks and crypto all
 * retried "waking up" forever while direct /api/* checks were fine.
 * Invalid values are now ignored and the app uses same-origin /api.
 */
export function validApiBaseUrl(): string {
  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_API_BASE_URL || '').trim()
      : '';
  if (!rawBase) return '';
  try {
    const parsed = new URL(rawBase);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) return '';
    return rawBase.replace(/\/$/, '');
  } catch {
    if (!warnedInvalidApiBase) {
      warnedInvalidApiBase = true;
      console.warn(
        'VITE_API_BASE_URL is set but is not a valid http(s) URL — ignoring it and using same-origin /api. Delete or fix that row in Render Dashboard > alpha-genesis-env.',
      );
    }
    return '';
  }
}

export function resolveApiUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const normalizedPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${validApiBaseUrl()}${normalizedPath}`;
}

export function resolveWsUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const baseUrl = validApiBaseUrl();
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProto}//${parsed.host}${normalizedPath}`;
    } catch {
      // fall back to current origin
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${protocol}://${window.location.host}${normalizedPath}`;
}

export class ApiRequestError extends Error {
  status: number | null;
  /** True when this failure is safe to retry: Render cold-start/deploy
   * HTML or a gateway error answered instead of our Express JSON (the
   * request never reached the app), or the caller opted into retrying
   * ambiguous writes because the endpoint is idempotent. */
  wakeUp: boolean;
  /** True when a write may actually have reached the server (network
   * reset / client timeout) — retrying could double-apply it unless the
   * endpoint dedupes (AI chat does, via clientRequestId). */
  ambiguous: boolean;
  constructor(
    message: string,
    opts: { status?: number | null; wakeUp?: boolean; ambiguous?: boolean } = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = opts.status ?? null;
    this.wakeUp = Boolean(opts.wakeUp);
    this.ambiguous = Boolean(opts.ambiguous);
  }
}

export interface ApiRequestInit extends RequestInit {
  /** Override wake-up retry backoff (ms between attempts). */
  wakeUpDelaysMs?: number[];
  /** Per-attempt timeout. Free-model AI calls need a long one; health
   * pings a short one so a held wake-up connection retries sooner. */
  timeoutMs?: number;
  /** Retry writes even when they may have reached the server. Only for
   * idempotent endpoints (AI chat dedupes by clientRequestId). */
  retryAmbiguousWrites?: boolean;
  /** Called before each wake-up retry so the UI can show progress
   * instead of a silent spinner. */
  onWakeUpRetry?: (info: { attempt: number; delayMs: number; elapsedMs: number }) => void;
  /** Final error message if wake-up retries are exhausted. */
  wakeUpMessage?: string;
}

export const WAKE_UP_MESSAGE =
  'Server is waking up or redeploying — showing last data if available. Wait a few seconds and try again.';

function isInternalApiPath(path: string): boolean {
  if (/^https?:\/\//i.test(path)) {
    try {
      return new URL(path).origin === window.location.origin && new URL(path).pathname.startsWith('/api');
    } catch { return false; }
  }
  return path.startsWith('/api') || path.startsWith('api/');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function apiRequest<T>(path: string, init?: ApiRequestInit): Promise<T> {
  // THE one frontend API helper. Every /api/* fetch in the app must go
  // through here (fetchJson delegates to this) so Render cold-start /
  // deploy-switch HTML wake-up pages and 502/503/504 gateway responses are
  // retried with backoff instead of surfacing raw "Expected JSON ...
  // text/html" errors (stocks/crypto/news/diagnostics/chat alike).
  // Real JSON API errors (not configured, rate limit, validation, auth)
  // are never retried.
  //
  // Render's free instance sleeps after ~15 min idle and can take ~50s+
  // to wake, longer during a deploy switch — the old write backoff
  // (2+5+9s) gave up long before that, which is exactly how AI chat kept
  // failing with "did not return JSON yet". GETs now back off ~45s and
  // writes ~30s by default; AI chat first wake-pings /api/health with a
  // ~75s budget (see aiChatClient) so the POST itself rarely hits HTML.
  // HTML/gateway answers mean the request never reached Express, so
  // retrying even a POST cannot double-apply it. Network resets and
  // client timeouts on writes are ambiguous and are NOT retried unless
  // the caller opts in for an idempotent endpoint.
  const method = String(init?.method || 'GET').toUpperCase();
  const idempotent = method === 'GET' || method === 'HEAD';
  const delays =
    init?.wakeUpDelaysMs ??
    (idempotent ? [1500, 3000, 5000, 8000, 12000, 15000] : [2000, 5000, 9000, 14000]);
  const startedAt = Date.now();
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await apiRequestOnce<T>(path, init);
    } catch (err) {
      lastErr = err;
      const aborted = init?.signal?.aborted || (err instanceof Error && err.name === 'AbortError' && !(err instanceof ApiRequestError));
      const wakeUp = err instanceof ApiRequestError && err.wakeUp;
      if (aborted || !wakeUp || attempt === delays.length) break;
      init?.onWakeUpRetry?.({
        attempt: attempt + 1,
        delayMs: delays[attempt],
        elapsedMs: Date.now() - startedAt,
      });
      await sleep(delays[attempt]);
      if (init?.signal?.aborted) break;
    }
  }
  if (lastErr instanceof ApiRequestError && lastErr.wakeUp) {
    throw new ApiRequestError(init?.wakeUpMessage || WAKE_UP_MESSAGE, {
      status: lastErr.status,
      wakeUp: true,
      ambiguous: lastErr.ambiguous,
    });
  }
  throw lastErr;
}

async function apiRequestOnce<T>(path: string, init?: ApiRequestInit): Promise<T> {
  const url = resolveApiUrl(path);
  const internal = isInternalApiPath(path);
  const headers = new Headers(init?.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (!headers.has('Content-Type') && init?.body !== undefined && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  // Publishable key + session cookie only for our own API, never external.
  if (internal && ALPHA_PUBLISHABLE_KEY && !headers.has('X-Alpha-Publishable-Key')) {
    headers.set('X-Alpha-Publishable-Key', ALPHA_PUBLISHABLE_KEY);
  }

  const method = String(init?.method || 'GET').toUpperCase();
  const idempotent = method === 'GET' || method === 'HEAD';
  // Ambiguous write failures retry only when the endpoint is idempotent.
  const retryAmbiguous = idempotent || Boolean(init?.retryAmbiguousWrites);

  // Per-attempt timeout, linked to any caller signal. Without it a held
  // wake-up connection can hang a single attempt indefinitely.
  const ctrl = new AbortController();
  let timedOut = false;
  // Default per-attempt timeout: without one, a connection held by
  // Render's wake-up/deploy page hangs indefinitely and the retry loop
  // never runs — UI shows waking/unreachable + 0/0 while a fresh direct
  // API request succeeds. Callers with slow endpoints (AI) override.
  const effectiveTimeoutMs = init?.timeoutMs ?? (idempotent ? 20_000 : 30_000);
  const timer =
    effectiveTimeoutMs > 0
      ? setTimeout(() => { timedOut = true; ctrl.abort(); }, effectiveTimeoutMs)
      : null;
  const onCallerAbort = () => ctrl.abort();
  if (init?.signal) {
    if (init.signal.aborted) ctrl.abort();
    else init.signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  let res: Response;
  try {
    const { wakeUpDelaysMs: _d, timeoutMs: _t, retryAmbiguousWrites: _r, onWakeUpRetry: _o, wakeUpMessage: _m, ...fetchInit } = init || {};
    res = await fetch(url, {
      ...fetchInit,
      headers,
      signal: ctrl.signal,
      credentials: init?.credentials ?? (internal ? 'same-origin' : 'omit'),
      cache: init?.cache ?? (internal ? 'no-store' : undefined),
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiRequestError(
        `Request to ${path} timed out after ${Math.round(effectiveTimeoutMs / 1000)}s.`,
        { wakeUp: internal && retryAmbiguous, ambiguous: !idempotent },
      );
    }
    if (err instanceof Error && err.name === 'AbortError') throw err;
    // Connection reset/refused while the free Render instance wakes. For
    // writes this is ambiguous (may have reached the server), so it only
    // retries for idempotent endpoints.
    throw new ApiRequestError(`Network error reaching ${path}`, {
      wakeUp: internal && retryAmbiguous,
      ambiguous: !idempotent,
    });
  } finally {
    if (timer) clearTimeout(timer);
    init?.signal?.removeEventListener('abort', onCallerAbort);
  }

  const rawText = await res.text();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const looksHtml = contentType.includes('text/html') || /^\s*<(?:!doctype|html)/i.test(rawText);
  let parsed: unknown = null;
  let parsedOk = false;
  try { parsed = JSON.parse(rawText); parsedOk = true; } catch { /* non-JSON */ }

  if (!res.ok) {
    if (looksHtml || (!parsedOk && [502, 503, 504].includes(res.status))) {
      throw new ApiRequestError(`Wake-up/gateway response (${res.status}) for ${path}`, {
        status: res.status, wakeUp: true,
      });
    }
    let apiError: string | null = null;
    if (parsedOk && parsed && typeof parsed === 'object') {
      const o = parsed as { error?: unknown; message?: unknown };
      if (typeof o.error === 'string' && o.error.trim()) apiError = o.error.trim();
      else if (o.error && typeof o.error === 'object' && typeof (o.error as {message?:unknown}).message === 'string') apiError = (o.error as {message:string}).message;
      else if (typeof o.message === 'string' && o.message.trim()) apiError = o.message.trim();
    }
    throw new ApiRequestError(
      apiError ? `Request to ${path} failed (${res.status}): ${apiError}` : `Request to ${path} failed (${res.status})`,
      { status: res.status },
    );
  }

  if (looksHtml || !parsedOk) {
    // 200 + HTML is the SPA/wake-up page answering an API call: retryable.
    throw new ApiRequestError(`Non-JSON response for ${path}`, { status: res.status, wakeUp: true });
  }
  return parsed as T;
}
