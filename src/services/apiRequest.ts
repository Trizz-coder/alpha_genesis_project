// Browser-safe Alpha Genesis publishable key (Render: VITE_ALPHA_PUBLISHABLE_KEY).
// The matching ALPHA_SECRET_KEY must stay server-side and is never read here.
export const ALPHA_PUBLISHABLE_KEY =
  typeof import.meta !== 'undefined' && import.meta.env
    ? String(import.meta.env.VITE_ALPHA_PUBLISHABLE_KEY || '').trim()
    : '';

export const isAlphaPublishableKeyConfigured = ALPHA_PUBLISHABLE_KEY.length > 0;

export function resolveApiUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_API_BASE_URL || ''
      : '';
  const baseUrl = String(rawBase).replace(/\/$/, '');
  const normalizedPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${baseUrl}${normalizedPath}`;
}

export function resolveWsUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env
      ? import.meta.env.VITE_API_BASE_URL || ''
      : '';
  const baseUrl = String(rawBase).trim().replace(/\/$/, '');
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

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const url = resolveApiUrl(path);
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type') && init?.body !== undefined && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (ALPHA_PUBLISHABLE_KEY && !headers.has('X-Alpha-Publishable-Key')) {
    headers.set('X-Alpha-Publishable-Key', ALPHA_PUBLISHABLE_KEY);
  }

  const res = await fetch(url, {
    ...init,
    headers,
  });

  const rawText = await res.text();
  const contentType = res.headers.get('content-type') || '';

  if (!res.ok) {
    let apiError: string | null = null;
    try {
      const parsed = JSON.parse(rawText) as { error?: unknown; message?: unknown };
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        apiError = parsed.error.trim();
      } else if (
        parsed?.error &&
        typeof parsed.error === 'object' &&
        typeof (parsed.error as { message?: unknown }).message === 'string' &&
        (parsed.error as { message: string }).message.trim()
      ) {
        apiError = (parsed.error as { message: string }).message.trim();
      } else if (typeof parsed?.message === 'string' && parsed.message.trim()) {
        apiError = parsed.message.trim();
      }
    } catch {
      // Non-JSON error body (e.g., HTML error/fallback page)
    }
    throw new Error(
      apiError
        ? `Request to ${path} failed (${res.status}): ${apiError}`
        : `Request to ${path} failed (${res.status}): ${rawText.slice(0, 120)}`
    );
  }

  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(`Expected JSON from ${path}, received ${contentType || 'non-JSON'}`);
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new Error(`Expected valid JSON from ${path}, got: ${rawText.slice(0, 80)}`);
  }
}
