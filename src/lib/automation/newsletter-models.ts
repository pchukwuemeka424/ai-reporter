import type { LlmModelOption, LlmProviderName } from "@/lib/llm/types";

export const MAX_NEWSLETTER_INPUT_PRICE = 1;
export const MAX_NEWSLETTER_OUTPUT_PRICE = 4;

const KNOWN_CHEAP = [
  "deepseek-v4.1-flash-1214-uncensored",
  "gpt-5.4-mini",
  "gpt-4o-mini",
  "openai/gpt-4o-mini",
  "openai/gpt-4.1-mini",
  "anthropic/claude-haiku-5.5",
];

export function isCheapNewsletterModel(provider: LlmProviderName, model: LlmModelOption): boolean {
  if (/embed|whisper|tts|image|dall-e|moderation|rerank|audio|transcri/i.test(model.id)) return false;
  if (provider === "ollama") return true;
  if (model.inputPerMillion !== undefined && model.outputPerMillion !== undefined) {
    return (
      model.inputPerMillion >= 0 &&
      model.outputPerMillion >= 0 &&
      model.inputPerMillion <= MAX_NEWSLETTER_INPUT_PRICE &&
      model.outputPerMillion <= MAX_NEWSLETTER_OUTPUT_PRICE
    );
  }
  if (KNOWN_CHEAP.includes(model.id)) return true;
  return /(^|[-/_.])(mini|flash|haiku|nano|lite|small)([-/_.:]|$)/i.test(model.id) && !/pro|opus/i.test(model.id);
}

export function cheapNewsletterModels(provider: LlmProviderName, models: LlmModelOption[]): LlmModelOption[] {
  return models
    .filter((model) => isCheapNewsletterModel(provider, model))
    .sort((a, b) => {
      const price = (m: LlmModelOption) =>
        m.inputPerMillion !== undefined && m.outputPerMillion !== undefined
          ? m.inputPerMillion + m.outputPerMillion
          : Number.POSITIVE_INFINITY;
      return price(a) - price(b);
    });
}
