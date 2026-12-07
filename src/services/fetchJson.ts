import { resolveApiUrl } from './apiRequest.ts';

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const targetUrl = resolveApiUrl(url);
  const res = await fetch(targetUrl, init);
  const text = await res.text();
  const contentType = res.headers.get('content-type') || '';

  if (!res.ok) {
    let apiError: string | null = null;
    try {
      const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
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
      apiError ? `API ${res.status}: ${apiError}` : `API ${res.status}: ${text.slice(0, 120)}`
    );
  }

  if (contentType && !contentType.toLowerCase().includes('application/json')) {
    throw new Error(`Expected JSON from ${url}, received ${contentType}: ${text.slice(0, 80)}`);
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Expected JSON from ${url}, got: ${text.slice(0, 80)}`);
  }
}
