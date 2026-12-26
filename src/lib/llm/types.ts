import type { LlmRole, TokenUsage } from "@/types";

export type LlmProviderName = "openrouter" | "openai" | "anthropic" | "ollama";

export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmCompletionRequest {
  role: LlmRole;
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
