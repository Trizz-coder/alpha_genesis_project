import { fetchJson } from './fetchJson';

export interface ServerKeysStatus {
  checked: boolean;
  alphaSecretKeyConfigured: boolean;
  ownerApiTokenConfigured: boolean;
  alphaAiApiKeyConfigured: boolean;
  /** Gate 2 readiness: server trading keys, NOT the Alpha AI Brain key. */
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
  const alphaAiNote = status.alphaAiApiKeyConfigured
    ? 'ALPHA_AI_API_KEY present (Alpha AI Brain only, not required for Gate 2).'
    : 'ALPHA_AI_API_KEY missing (Alpha AI Brain offline, does not block Gate 2).';
  return {
    ...status,
    checked: true,
    tradingKeysConfigured,
    detail: tradingKeysConfigured
      ? `Server trading keys present in ${RENDER_ENV_GROUP}: ${present.join(', ')}. ${alphaAiNote}`
      : `Locked: missing ${missing.join(', ')} in ${RENDER_ENV_GROUP}` +
        (present.length ? ` (present: ${present.join(', ')})` : '') +
        `. ${alphaAiNote}`,
  };
}

export const UNCHECKED_SERVER_KEYS: ServerKeysStatus = {
  checked: false,
  alphaSecretKeyConfigured: false,
  ownerApiTokenConfigured: false,
  alphaAiApiKeyConfigured: false,
  tradingKeysConfigured: false,
  detail: `Checking server keys in ${RENDER_ENV_GROUP}…`,
};

interface KeysStatusResponse {
  alphaSecretKeyConfigured?: boolean;
  ownerApiTokenConfigured?: boolean;
  alphaAiApiKeyConfigured?: boolean;
  capabilities?: {
    alphaSecretKeyConfigured?: boolean;
    ownerApiTokenConfigured?: boolean;
    alphaAiBrainReady?: boolean;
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
      alphaAiApiKeyConfigured: Boolean(j.alphaAiApiKeyConfigured),
    });
  } catch {
    const j = await fetchJson<KeysStatusResponse>('/api/ops/capabilities');
    return describeServerKeysStatus({
      alphaSecretKeyConfigured: Boolean(j.capabilities?.alphaSecretKeyConfigured),
      ownerApiTokenConfigured: Boolean(j.capabilities?.ownerApiTokenConfigured),
      alphaAiApiKeyConfigured: Boolean(j.capabilities?.alphaAiBrainReady),
    });
  }
}
