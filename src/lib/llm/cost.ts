import type { TokenUsage } from "@/types";

/** USD per million tokens. Used only when the provider does not report a charge. */
const RATES: Array<{ match: RegExp; input: number; output: number }> = [
  { match: /claude-sonnet-5\.6/i, input: 2, output: 10 },
  { match: /claude-haiku-5\.5/i, input: 0.1, output: 0.5 },
  { match: /gpt-6\.2-sol/i, input: 2, output: 10 },
  { match: /gpt-6\.1-terra/i, input: 1, output: 5 },
  { match: /gemini-4-hydrogen/i, input: 1.5, output: 7.5 },
  { match: /gpt-4\.1-mini|gpt-4o-mini/i, input: 0.4, output: 1.6 },
  { match: /gpt-4\.1|gpt-4o/i, input: 2, output: 8 },
  { match: /claude/i, input: 3, output: 15 },
  { match: /text-embedding-3-small/i, input: 0.02, output: 0 },
  { match: /text-embedding-3-large/i, input: 0.13, output: 0 },
  { match: /ollama|llama|local/i, input: 0, output: 0 },
  { match: /deepseek-v4\.1-flash-1214-uncensored/i, input: 0.434716, output: 1.738864 },
];

const FALLBACK = { input: 1, output: 3 };

export function estimateCostUsd(model: string, usage: TokenUsage): number {
  if (typeof usage.costUsd === "number" && Number.isFinite(usage.costUsd)) {
    return roundCost(usage.costUsd);
  }
  const rate = RATES.find((item) => item.match.test(model)) ?? FALLBACK;
  const cost = (usage.promptTokens * rate.input + usage.completionTokens * rate.output) / 1_000_000;
  return roundCost(cost);
}

export function getModelRate(
  model: string,
  provider?: string,
  customPrices: import("@/lib/llm/budget-config").ModelPrice[] = [],
): { input: number; output: number } {
  const custom = customPrices.find((price) => price.model.trim().toLowerCase() === model.trim().toLowerCase());
  if (custom) return { input: custom.inputPerMillion, output: custom.outputPerMillion };
  if (provider === "ollama") return { input: 0, output: 0 };
  const rate = RATES.find((item) => item.match.test(model)) ?? FALLBACK;
  return { input: rate.input, output: rate.output };
}

export function calculateCallCost(
  model: string,
  provider: string,
  usage: TokenUsage,
  customPrices: import("@/lib/llm/budget-config").ModelPrice[] = [],
): number {
  const custom = customPrices.some((price) => price.model.trim().toLowerCase() === model.trim().toLowerCase());
  if (!custom && typeof usage.costUsd === "number" && Number.isFinite(usage.costUsd) && usage.costUsd >= 0) {
    return roundCost(usage.costUsd);
  }
  const rate = getModelRate(model, provider, customPrices);
  return roundCost((usage.promptTokens * rate.input + usage.completionTokens * rate.output) / 1_000_000);
}

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
