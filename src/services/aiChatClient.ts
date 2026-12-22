import { apiRequest } from './apiRequest';

export type AiProgress = (status: string) => void;

/**
 * Wake the free Render instance BEFORE sending an AI POST.
 *
 * The instance sleeps after ~15 min idle and can take ~50s+ to wake
 * (longer mid-deploy, and pushes have been frequent). Sending the chat
 * POST straight into that window is what produced "Server is waking up
 * or redeploying — /api/ai/chat did not return JSON yet": the old write
 * retry budget was only ~16s of backoff. A GET /api/health wake-ping
 * with a ~75s budget absorbs the wake-up safely (GETs are idempotent),
 * shows progress, and only then is the POST sent — so the POST almost
 * never meets wake-up HTML, and if a deploy switches in between, its
 * own wake-up retries still cover it.
 */
export async function wakeServerForAi(onProgress?: AiProgress): Promise<void> {
  onProgress?.('Checking the server…');
  await apiRequest('/api/health', {
    wakeUpDelaysMs: [1500, 3000, 5000, 8000, 12000, 15000, 15000, 15000],
    timeoutMs: 20_000,
    onWakeUpRetry: ({ attempt, elapsedMs }) => {
      onProgress?.(
        `Waking the server up… (free hosting sleeps when idle, retry ${attempt}, ${Math.round(elapsedMs / 1000)}s)`,
      );
    },
    wakeUpMessage:
      'The server is still waking up or redeploying and did not answer yet. Wait a few seconds and try again — your message was not sent.',
  });
}

function newClientRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* fall through */ }
  return `chat-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function postAiJson<T = unknown>(
  endpoint: string,
  payload: unknown,
  onProgress?: AiProgress,
): Promise<T> {
  await wakeServerForAi(onProgress);
  onProgress?.('AI Brain is thinking… (free model can take a while)');
  return apiRequest<T>(endpoint, {
    method: 'POST',
    body: JSON.stringify(payload),
    // Wake-up HTML/gateway retries are safe (request never reached the
    // app); ambiguous network/timeout failures are not auto-retried here
    // because analyze/transcribe/speak are not deduped server-side.
    wakeUpDelaysMs: [3000, 6000, 10000, 15000],
    timeoutMs: 120_000,
    onWakeUpRetry: ({ attempt, elapsedMs }) => {
      onProgress?.(
        `Server is redeploying… retrying (${attempt}, ${Math.round(elapsedMs / 1000)}s)`,
      );
    },
    wakeUpMessage:
      'The server kept waking up or redeploying and the AI did not answer yet. Wait a few seconds and try again.',
  });
}

export async function sendAiChat(payload: unknown, onProgress?: AiProgress) {
  // One id per user message, reused across every retry of this send.
  // The server dedupes on it, so retrying after an ambiguous network
  // failure/timeout returns the original reply instead of double-sending
  // (no double allowance burn, no double paper actions).
  const withId =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? {
          clientRequestId: newClientRequestId(),
          ...(payload as Record<string, unknown>),
        }
      : payload;
  await wakeServerForAi(onProgress);
  onProgress?.('AI Brain is thinking… (free model can take a while)');
  return apiRequest('/api/ai/chat', {
    method: 'POST',
    body: JSON.stringify(withId),
    wakeUpDelaysMs: [3000, 6000, 10000, 15000],
    // Server caps one model call at 45s (+ one transient retry, + a
    // tool follow-up call), so allow generous time before timing out.
    timeoutMs: 170_000,
    retryAmbiguousWrites: true,
    onWakeUpRetry: ({ attempt, elapsedMs }) => {
      onProgress?.(
        `Still reaching the brain… retrying safely (${attempt}, ${Math.round(elapsedMs / 1000)}s — your message will not be double-sent)`,
      );
    },
    wakeUpMessage:
      'The server kept waking up or redeploying and the brain did not answer yet. Your message was not double-sent — wait a few seconds and try again.',
  });
}
