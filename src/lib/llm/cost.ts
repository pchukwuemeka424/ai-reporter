import type { TokenUsage } from "@/types";

/** USD per million tokens. Used only when the provider does not report a charge. */
const RATES: Array<{ match: RegExp; input: number; output: number }> = [
  { match: /gpt-4\.1-mini|gpt-4o-mini/i, input: 0.4, output: 1.6 },
  { match: /gpt-4\.1|gpt-4o/i, input: 2, output: 8 },
  { match: /claude/i, input: 3, output: 15 },
  { match: /ollama|llama|local/i, input: 0, output: 0 },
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

function roundCost(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
