import { apiRequest, type ApiRequestInit } from './apiRequest.ts';

/**
 * Back-compat alias: ALL frontend API fetches (stocks, crypto, news,
 * diagnostics, wallet, bots...) go through the one retrying apiRequest
 * helper, so Render wake-up HTML is retried with backoff everywhere
 * instead of surfacing raw "Expected JSON ... text/html" errors.
 * Do not add a raw fetch() here again.
 */
export async function fetchJson<T>(url: string, init?: ApiRequestInit): Promise<T> {
  return apiRequest<T>(url, init);
}
