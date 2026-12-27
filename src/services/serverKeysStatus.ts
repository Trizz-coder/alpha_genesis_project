import { fetchJson } from './fetchJson';
import type { ApiRequestInit } from './apiRequest';

export interface ServerKeysStatus {
  checked: boolean;
  alphaSecretKeyConfigured: boolean;
  ownerApiTokenConfigured: boolean;
  alphaAiApiKeyConfigured: boolean;
  accountsDatabaseConfigured: boolean;
  accountsConfigured: boolean;
  /** Gate 2 readiness: server trading keys, NOT the Alpha AI Brain key. */
  tradingKeysConfigured: boolean;
  detail: string;
  /** Unified zone config from the server; null = not checked yet (unknown, NOT unset). */
  zone: {
    mnemonicConfigured: boolean;
    mnemonicValid: boolean;
    counterpartyAddressConfigured: boolean;
    counterpartyAddressValid: boolean;
    hopAddress: string | null;
    configReady: boolean;
    summary: string;
  } | null;
}

const RENDER_ENV_GROUP = 'Render Dashboard > alpha-genesis-env Environment Group';

export function describeServerKeysStatus(
  status: Omit<ServerKeysStatus, 'checked' | 'tradingKeysConfigured' | 'detail' | 'zone'> &
    Partial<Pick<ServerKeysStatus, 'zone'>>
): ServerKeysStatus {
  const present: string[] = [];
  const missing: string[] = [];
  (status.alphaSecretKeyConfigured ? present : missing).push('ALPHA_SECRET_KEY');
  (status.ownerApiTokenConfigured ? present : missing).push('OWNER_API_TOKEN');
  const tradingKeysConfigured = missing.length === 0;
  const accountsNote = status.accountsConfigured
    ? 'Alpha Genesis accounts database configured (DATABASE_URL present).'
    : 'Accounts database not configured — add DATABASE_URL in Render Dashboard > alpha-genesis-env Environment Group.';
  const alphaAiNote = status.alphaAiApiKeyConfigured
    ? 'ALPHA_AI_API_KEY present (Alpha AI Brain only, not required for Gate 2).'
    : 'ALPHA_AI_API_KEY missing (Alpha AI Brain offline, does not block Gate 2).';
  return {
    ...status,
    zone: status.zone ?? null,
    checked: true,
    tradingKeysConfigured,
    detail: tradingKeysConfigured
      ? `Server trading keys present in ${RENDER_ENV_GROUP}: ${present.join(', ')}. ${alphaAiNote} ${accountsNote}`
      : `Locked: missing ${missing.join(', ')} in ${RENDER_ENV_GROUP}` +
        (present.length ? ` (present: ${present.join(', ')})` : '') +
        `. ${alphaAiNote} ${accountsNote}`,
  };
}

export const UNCHECKED_SERVER_KEYS: ServerKeysStatus = {
  checked: false,
  alphaSecretKeyConfigured: false,
  ownerApiTokenConfigured: false,
  alphaAiApiKeyConfigured: false,
  accountsDatabaseConfigured: false,
  accountsConfigured: false,
  tradingKeysConfigured: false,
  zone: null,
  detail: `Checking server keys in ${RENDER_ENV_GROUP}…`,
};

interface ZoneSummaryResponse {
  mnemonicConfigured?: boolean;
  mnemonicValid?: boolean;
  counterpartyAddressConfigured?: boolean;
  counterpartyAddressValid?: boolean;
  hopAddress?: string | null;
  configReady?: boolean;
  summary?: string;
}

function parseZone(z: ZoneSummaryResponse | undefined): ServerKeysStatus['zone'] {
  if (!z || typeof z.mnemonicConfigured !== 'boolean') return null;
  return {
    mnemonicConfigured: z.mnemonicConfigured,
    mnemonicValid: Boolean(z.mnemonicValid),
    counterpartyAddressConfigured: Boolean(z.counterpartyAddressConfigured),
    counterpartyAddressValid: Boolean(z.counterpartyAddressValid),
    hopAddress: z.hopAddress || null,
    configReady: Boolean(z.configReady),
    summary: z.summary || '',
  };
}

interface KeysStatusResponse {
  zone?: ZoneSummaryResponse;
  alphaSecretKeyConfigured?: boolean;
  ownerApiTokenConfigured?: boolean;
  alphaAiApiKeyConfigured?: boolean;
  accountsDatabaseConfigured?: boolean;
  accountsConfigured?: boolean;
  capabilities?: {
    zone?: ZoneSummaryResponse;
    alphaSecretKeyConfigured?: boolean;
    ownerApiTokenConfigured?: boolean;
    alphaAiBrainReady?: boolean;
    accountsDatabaseConfigured?: boolean;
    accountsConfigured?: boolean;
  };
}

/**
 * Reads configured/not-configured booleans only (never values) from the server.
 * Falls back to /api/ops/capabilities on older deploys without the new endpoint.
 */
export async function fetchServerKeysStatus(init?: ApiRequestInit): Promise<ServerKeysStatus> {
  try {
    const j = await fetchJson<KeysStatusResponse>('/api/server/keys-status', init);
    return describeServerKeysStatus({
      alphaSecretKeyConfigured: Boolean(j.alphaSecretKeyConfigured),
      ownerApiTokenConfigured: Boolean(j.ownerApiTokenConfigured),
      alphaAiApiKeyConfigured: Boolean(j.alphaAiApiKeyConfigured),
      accountsDatabaseConfigured: Boolean(j.accountsDatabaseConfigured),
      accountsConfigured: Boolean(j.accountsConfigured),
      zone: parseZone(j.zone),
    });
  } catch {
    const j = await fetchJson<KeysStatusResponse>('/api/ops/capabilities', init);
    return describeServerKeysStatus({
      alphaSecretKeyConfigured: Boolean(j.capabilities?.alphaSecretKeyConfigured),
      ownerApiTokenConfigured: Boolean(j.capabilities?.ownerApiTokenConfigured),
      alphaAiApiKeyConfigured: Boolean(j.capabilities?.alphaAiBrainReady),
      accountsDatabaseConfigured: Boolean(j.capabilities?.accountsDatabaseConfigured),
      accountsConfigured: Boolean(j.capabilities?.accountsConfigured),
      zone: parseZone(j.capabilities?.zone),
    });
  }
}
