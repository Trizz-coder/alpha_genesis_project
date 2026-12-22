import { fetchJson } from './fetchJson';

export interface ServerKeysStatus {
  checked: boolean;
  alphaSecretKeyConfigured: boolean;
  ownerApiTokenConfigured: boolean;
  geminiApiKeyConfigured: boolean;
  /** Gate 2 readiness: server trading keys, NOT the Gemini AI key. */
  tradingKeysConfigured: boolean;
  detail: string;
}

const RENDER_ENV_GROUP = 'Render Dashboard > alpha-genesis-env Environment Group';

export function describeServerKeysStatus(
  status: Omit<ServerKeysStatus, 'checked' | 'tradingKeysConfigured' | 'detail'>
): ServerKeysStatus {
  const present: string[] = [];
  const missing: string[] = [];
  (status.alphaSecretKeyConfigured ? present : missing).push('ALPHA_SECRET_KEY');
  (status.ownerApiTokenConfigured ? present : missing).push('OWNER_API_TOKEN');
  const tradingKeysConfigured = missing.length === 0;
  const geminiNote = status.geminiApiKeyConfigured
    ? 'GEMINI_API_KEY present (AI only, not required for Gate 2).'
    : 'GEMINI_API_KEY missing (AI only, does not block Gate 2).';
  return {
    ...status,
    checked: true,
    tradingKeysConfigured,
    detail: tradingKeysConfigured
      ? `Server trading keys present in ${RENDER_ENV_GROUP}: ${present.join(', ')}. ${geminiNote}`
      : `Locked: missing ${missing.join(', ')} in ${RENDER_ENV_GROUP}` +
        (present.length ? ` (present: ${present.join(', ')})` : '') +
        `. ${geminiNote}`,
  };
}

export const UNCHECKED_SERVER_KEYS: ServerKeysStatus = {
  checked: false,
  alphaSecretKeyConfigured: false,
  ownerApiTokenConfigured: false,
  geminiApiKeyConfigured: false,
  tradingKeysConfigured: false,
  detail: `Checking server keys in ${RENDER_ENV_GROUP}…`,
};

interface KeysStatusResponse {
  alphaSecretKeyConfigured?: boolean;
  ownerApiTokenConfigured?: boolean;
  geminiApiKeyConfigured?: boolean;
  capabilities?: {
    alphaSecretKeyConfigured?: boolean;
    ownerApiTokenConfigured?: boolean;
    geminiBrainReady?: boolean;
  };
}

/**
 * Reads configured/not-configured booleans only (never values) from the server.
 * Falls back to /api/ops/capabilities on older deploys without the new endpoint.
 */
export async function fetchServerKeysStatus(): Promise<ServerKeysStatus> {
  try {
    const j = await fetchJson<KeysStatusResponse>('/api/server/keys-status');
    return describeServerKeysStatus({
      alphaSecretKeyConfigured: Boolean(j.alphaSecretKeyConfigured),
      ownerApiTokenConfigured: Boolean(j.ownerApiTokenConfigured),
      geminiApiKeyConfigured: Boolean(j.geminiApiKeyConfigured),
    });
  } catch {
    const j = await fetchJson<KeysStatusResponse>('/api/ops/capabilities');
    return describeServerKeysStatus({
      alphaSecretKeyConfigured: Boolean(j.capabilities?.alphaSecretKeyConfigured),
      ownerApiTokenConfigured: Boolean(j.capabilities?.ownerApiTokenConfigured),
      geminiApiKeyConfigured: Boolean(j.capabilities?.geminiBrainReady),
    });
  }
}
