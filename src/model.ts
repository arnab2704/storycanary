/** Model for the report summary and --ai-nav. Override with STORECANARY_MODEL. */
export const MODEL = process.env.STORECANARY_MODEL ?? 'claude-haiku-5-5';

/**
 * Keep these short calls cheap and fast. Low effort works on every current model; thinking can only be
 * switched off on Haiku 5.x (Opus 5.5, Sonnet 5.5 and Fable reject `disabled` with a 400), so it is only
 * sent there. Spread into messages.create(); merge `effort` into any existing output_config.
 */
export function thinkingParams(model: string): { thinking?: { type: 'disabled' } } {
  return /^claude-haiku-5/.test(model) ? { thinking: { type: 'disabled' } } : {};
}
