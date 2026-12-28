/**
 * Alpha AI Brain provider order.
 *
 * Default/free model: preserve the historical chain — Gemini first when
 * configured, then the configured OpenAI-compatible provider
 * (OpenRouter `openrouter/free`).
 *
 * Paid model: when ALPHA_AI_MODEL names a non-free model (e.g.
 * `deepseek/deepseek-v4-flash`) and the configured provider key is
 * present, that provider goes first so the paid credits Travis bought
 * are actually used and proven; Gemini becomes the automatic fallback
 * if the paid provider errors (401/402/timeout/...).
 */
export function isFreeAlphaAiModel(model: string): boolean {
  const m = model.trim();
  return m === 'openrouter/free' || m.endsWith(':free');
}

export interface AlphaAiProviderOrderInput {
  /** Configured provider model (ALPHA_AI_MODEL, default openrouter/free). */
  model: string;
  /** Configured provider id: 'openrouter' or 'configured'. */
  configuredId: string;
  hasConfiguredKey: boolean;
  hasGeminiKey: boolean;
}

/** Provider ids in the order they should be attempted. */
export function alphaAiProviderOrder(input: AlphaAiProviderOrderInput): string[] {
  const paidPrimary = input.hasConfiguredKey && !isFreeAlphaAiModel(input.model);
  const order = paidPrimary
    ? [input.configuredId, 'gemini']
    : ['gemini', input.configuredId];
  return order.filter((id) =>
    id === 'gemini' ? input.hasGeminiKey : input.hasConfiguredKey,
  );
}
