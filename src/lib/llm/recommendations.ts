import type { AgentName } from "@/types";

export interface ModelRecommendation {
  model: string;
  name: string;
  reason: string;
  inputPerMillion: number;
  outputPerMillion: number;
}

const PRICES = {
  "anthropic/claude-sonnet-5.6": { name: "Claude Sonnet 5.6", inputPerMillion: 2, outputPerMillion: 10 },
  "openai/gpt-6.2-sol": { name: "GPT-6.2 Sol", inputPerMillion: 2, outputPerMillion: 10 },
  "openai/gpt-6.1-terra": { name: "GPT-6.1 Terra", inputPerMillion: 1, outputPerMillion: 5 },
  "anthropic/claude-haiku-5.5": { name: "Claude Haiku 5.5", inputPerMillion: 0.1, outputPerMillion: 0.5 },
  "google/gemini-4-hydrogen": { name: "Gemini 4 Hydrogen", inputPerMillion: 1.5, outputPerMillion: 7.5 },
} as const;

function recommend(model: keyof typeof PRICES, reason: string): ModelRecommendation {
  return { model, reason, ...PRICES[model] };
}

export const OPENROUTER_RECOMMENDATIONS: Record<AgentName, ModelRecommendation> = {
  "assignment-editor": recommend("openai/gpt-6.1-terra", "Chooses focused topics and writes clear, natural titles."),
  "topic-strategist": recommend("openai/gpt-6.1-terra", "Develops distinct angles for a specific audience."),
  "desk-research": recommend("anthropic/claude-haiku-5.5", "Extracts evidence quickly at a low cost."),
  "research-verification": recommend("openai/gpt-6.2-sol", "Checks facts carefully against the original sources."),
  "risk-analysis": recommend("openai/gpt-6.1-terra", "Explains risks and practical actions in plain language."),
  "editorial-standards": recommend("anthropic/claude-sonnet-5.6", "Plans a natural opening, example, and closing question."),
  "professional-desk": recommend("anthropic/claude-sonnet-5.6", "Writes polished, natural LinkedIn posts for professionals."),
  "natural-voice": recommend("anthropic/claude-sonnet-5.6", "Writes warm, conversational Facebook posts."),
  "copy-editor": recommend("anthropic/claude-sonnet-5.6", "Corrects grammar and rewrites awkward sentences before review."),
  "fact-checker": recommend("openai/gpt-6.2-sol", "Reviews claims independently of the model that wrote them."),
  "safety-compliance": recommend("anthropic/claude-haiku-5.5", "Classifies safety issues quickly at a low cost."),
  "editorial-quality": recommend("openai/gpt-6.2-sol", "Gives an independent review of grammar, clarity, and tone."),
};

export const OPENROUTER_FALLBACK_RECOMMENDATION = recommend(
  "google/gemini-4-hydrogen",
  "A capable model from another provider if the primary model fails.",
);

export const OPENROUTER_AGENT_MODELS = Object.fromEntries(
  Object.entries(OPENROUTER_RECOMMENDATIONS).map(([agent, item]) => [agent, item.model]),
) as Record<AgentName, string>;

export function recommendationFor(role: string): ModelRecommendation | undefined {
  if (role === "fallbackModel") return OPENROUTER_FALLBACK_RECOMMENDATION;
  return (OPENROUTER_RECOMMENDATIONS as Record<string, ModelRecommendation>)[role];
}
