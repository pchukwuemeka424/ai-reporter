import type { AgentName, LlmRole, TokenUsage } from "@/types";

export const LLM_PROVIDERS = ["openrouter", "openai", "anthropic", "ollama", "cheapinference", "custom"] as const;

export type LlmProviderName = (typeof LLM_PROVIDERS)[number];

export const LLM_PROVIDER_LABELS: Record<LlmProviderName, string> = {
  openrouter: "OpenRouter",
  openai: "OpenAI",
  anthropic: "Anthropic",
  ollama: "Ollama",
  cheapinference: "CheapInference",
  custom: "Custom",
};

export function isLlmProviderName(value: string | undefined | null): value is LlmProviderName {
  return Boolean(value && (LLM_PROVIDERS as readonly string[]).includes(value));
}

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmCompletionRequest {
  role: LlmRole;
  agentName?: AgentName;
  messages: LlmMessage[];
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  timeoutMs?: number;
  model?: string;
}

export interface LlmCompletionResult {
  text: string;
  provider: LlmProviderName;
  model: string;
  usage: TokenUsage;
  latencyMs: number;
}

export interface EmbeddingResult {
  vectors: number[][];
  provider: string;
  model: string;
  usage: TokenUsage;
}

export interface LlmClient {
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResult>;
}

export interface EmbeddingClient {
  embed(texts: string[]): Promise<EmbeddingResult>;
}

export interface LlmModelOption {
  id: string;
  name: string;
  /** USD per million tokens. */
  inputPerMillion?: number;
  outputPerMillion?: number;
}
