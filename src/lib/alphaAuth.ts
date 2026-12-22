// Alpha Genesis accounts (PostgreSQL on Render). No Firebase / Google sign-in.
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

async function authFetch(path: string, init?: RequestInit): Promise<any> {
  const resp = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data?.ok === false) {
    throw new Error(data?.error || `Request failed (${resp.status})`);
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

export async function fetchAccountsStatus(): Promise<{ configured: boolean; error?: string }> {
  try {
    const data = await authFetch('/api/auth/status');
    return { configured: Boolean(data.accountsConfigured), error: data.error };
  } catch {
    return { configured: false };
  }
}

export async function registerAlphaAccount(params: {
  name?: string;
  email: string;
  password: string;
}): Promise<AlphaUser> {
  const data = await authFetch('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return withToken(data.user, data.token);
}

export async function loginAlphaAccount(params: {
  email: string;
  password: string;
}): Promise<AlphaUser> {
  const data = await authFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(params),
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
