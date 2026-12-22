// Alpha Genesis accounts (PostgreSQL on Render). No Firebase / Google sign-in.
import { apiRequest, ApiRequestError, type ApiRequestInit } from '../services/apiRequest';
export interface AlphaUser {
  uid: string;
  email: string;
  displayName: string | null;
  role: 'owner' | 'user';
  createdAt?: string;
  /** Bearer token kept in memory only, for owner-gated API calls. */
  getIdToken: () => Promise<string>;
}

let memoryToken: string | null = null;

function withToken(user: Omit<AlphaUser, 'getIdToken'>, token?: string | null): AlphaUser {
  if (token) memoryToken = token;
  return {
    ...user,
    getIdToken: async () => memoryToken || '',
  };
}

export type AuthProgress = (status: string) => void;

const WAKE_DELAYS_MS = [1500, 3000, 5000, 8000, 12000, 15000, 15000, 15000];
const WRITE_WAKE_DELAYS_MS = [3000, 6000, 10000, 15000];

/**
 * Wake the free Render instance BEFORE an auth POST, same as AI chat.
 * Sending register/login straight into a cold-start/deploy window is
 * what produced "Server is waking up…" next to a false "Accounts
 * database not configured" warning while /api/auth/status was actually
 * configured:true. A GET /api/health wake-ping (~75s budget, idempotent)
 * absorbs the wake-up; only then is the POST sent.
 */
export async function wakeServerForAuth(onProgress?: AuthProgress): Promise<void> {
  onProgress?.('Checking the account server…');
  await apiRequest('/api/health', {
    wakeUpDelaysMs: WAKE_DELAYS_MS,
    timeoutMs: 20_000,
    onWakeUpRetry: ({ attempt, elapsedMs }) => {
      onProgress?.(
        `Waking the server up… (free hosting sleeps when idle, retry ${attempt}, ${Math.round(elapsedMs / 1000)}s)`,
      );
    },
    wakeUpMessage:
      'The server is still waking up or redeploying and did not answer yet. Wait a few seconds and try again — nothing was submitted.',
  });
}

function cleanApiError(err: unknown): unknown {
  // apiRequest prefixes real JSON errors with "Request to /api/... failed
  // (409): " — the panel should show the server's plain words only.
  if (err instanceof ApiRequestError && err.status) {
    const match = err.message.match(/^Request to \S+ failed \(\d+\): (.+)$/s);
    if (match) {
      return new ApiRequestError(match[1], {
        status: err.status,
        wakeUp: err.wakeUp,
        ambiguous: err.ambiguous,
      });
    }
  }
  return err;
}

async function authFetch(path: string, init?: ApiRequestInit): Promise<any> {
  let data: any;
  try {
    data = await apiRequest(path, { credentials: 'same-origin', ...init });
  } catch (err) {
    throw cleanApiError(err);
  }
  if (data?.ok === false) {
    throw new Error(data?.error || 'Request failed');
  }
  return data;
}

export async function fetchCurrentUser(): Promise<AlphaUser | null> {
  try {
    const data = await authFetch('/api/auth/me');
    return data.user ? withToken(data.user) : null;
  } catch {
    return null;
  }
}

/**
 * Tri-state: `configured: null` means UNKNOWN — the status request
 * itself failed (server waking/redeploying, network), so we must never
 * claim the database is not configured. Only an explicit server answer
 * of accountsConfigured:false may show the DATABASE_URL warning.
 * (Previously any fetch failure returned configured:false, which is
 * exactly the false warning Travis saw while live status was true.)
 */
export async function fetchAccountsStatus(
  onProgress?: AuthProgress,
): Promise<{ configured: boolean | null; error?: string }> {
  try {
    const data = await authFetch('/api/auth/status', {
      wakeUpDelaysMs: WAKE_DELAYS_MS,
      timeoutMs: 15_000,
      onWakeUpRetry: ({ attempt, elapsedMs }) => {
        onProgress?.(
          `Waking the server up… (retry ${attempt}, ${Math.round(elapsedMs / 1000)}s)`,
        );
      },
    });
    return { configured: Boolean(data.accountsConfigured), error: data.error };
  } catch {
    return { configured: null };
  }
}

export async function registerAlphaAccount(
  params: {
    name?: string;
    email: string;
    password: string;
  },
  onProgress?: AuthProgress,
): Promise<AlphaUser> {
  await wakeServerForAuth(onProgress);
  onProgress?.('Creating your account…');
  try {
    const data = await authFetch('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(params),
      // Wake-up HTML/gateway retries are safe (request never reached
      // Express). Ambiguous network/timeout failures are NOT retried:
      // the account may already have been created.
      wakeUpDelaysMs: WRITE_WAKE_DELAYS_MS,
      timeoutMs: 30_000,
      onWakeUpRetry: ({ attempt, elapsedMs }) => {
        onProgress?.(
          `Server is redeploying… retrying (${attempt}, ${Math.round(elapsedMs / 1000)}s)`,
        );
      },
      wakeUpMessage:
        'The server kept waking up or redeploying and did not answer yet. Wait a few seconds and try again — your account was not submitted.',
    });
    return withToken(data.user, data.token);
  } catch (err) {
    if (err instanceof ApiRequestError && err.ambiguous) {
      // The register request may have reached the server before the
      // connection dropped. One sign-in attempt with the same
      // credentials resolves it either way: success means the account
      // WAS created; failure means it was not confirmed.
      onProgress?.('Connection dropped — checking whether your account was created…');
      try {
        return await loginAlphaAccount(
          { email: params.email, password: params.password },
          onProgress,
        );
      } catch {
        throw new Error(
          'The connection dropped and we could not confirm whether your account was created. Wait a few seconds, then try Sign in — if that fails, try Create account again.',
        );
      }
    }
    throw err;
  }
}

export async function loginAlphaAccount(
  params: {
    email: string;
    password: string;
  },
  onProgress?: AuthProgress,
): Promise<AlphaUser> {
  await wakeServerForAuth(onProgress);
  onProgress?.('Signing you in…');
  const data = await authFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(params),
    wakeUpDelaysMs: WRITE_WAKE_DELAYS_MS,
    timeoutMs: 30_000,
    // Sign-in is idempotent (it only sets a session), so retrying an
    // ambiguous failure is safe; retries are few and spaced, well
    // under the server's sign-in rate limit.
    retryAmbiguousWrites: true,
    onWakeUpRetry: ({ attempt, elapsedMs }) => {
      onProgress?.(
        `Server is redeploying… retrying (${attempt}, ${Math.round(elapsedMs / 1000)}s)`,
      );
    },
    wakeUpMessage:
      'The server kept waking up or redeploying and did not answer yet. Wait a few seconds and try again.',
  });
  return withToken(data.user, data.token);
}

export async function logoutAlphaAccount(): Promise<void> {
  memoryToken = null;
  try {
    await authFetch('/api/auth/logout', { method: 'POST', body: '{}' });
  } catch {
    // Cookie clear is best-effort; local state is already signed out.
  }
}
