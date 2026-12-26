import { getEnv } from "@/config/env";
import { resolveProviderSecret } from "@/services/settings/settings.service";
import { fetchWithTimeout } from "@/lib/llm/http";
import type {
  EmbeddingResult,
  LlmCompletionRequest,
  LlmCompletionResult,
  LlmProviderName,
} from "@/lib/llm/types";
import type { TokenUsage } from "@/types";

function usageFrom(input?: {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  cost?: number;
}): TokenUsage {
  const promptTokens = input?.prompt_tokens ?? input?.input_tokens ?? 0;
  const completionTokens = input?.completion_tokens ?? input?.output_tokens ?? 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens: input?.total_tokens ?? promptTokens + completionTokens,
    ...(typeof input?.cost === "number" ? { costUsd: input.cost } : {}),
  };
}

async function openAiCompatibleComplete(options: {
  provider: LlmProviderName;
  baseUrl: string;
  apiKey?: string;
  model: string;
  request: LlmCompletionRequest;
  timeoutMs: number;
  extraHeaders?: Record<string, string>;
}): Promise<LlmCompletionResult> {
  const started = Date.now();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.extraHeaders ?? {}),
  };
  if (options.apiKey) {
    headers.Authorization = `Bearer ${options.apiKey}`;
  }

  const response = await fetchWithTimeout(
    `${options.baseUrl.replace(/\/$/, "")}/chat/completions`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: options.model,
        messages: options.request.messages,
        temperature: options.request.temperature ?? 0.3,
        max_tokens: options.request.maxTokens ?? 1800,
        response_format: options.request.json ? { type: "json_object" } : undefined,
      }),
    },
    options.timeoutMs,
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`${options.provider} completion failed (${response.status}): ${body.slice(0, 400)}`);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    model?: string;
  };

  const text = payload.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new Error(`${options.provider} returned an empty completion`);
  }

  return {
    text,
    provider: options.provider,
    model: payload.model ?? options.model,
    usage: usageFrom(payload.usage),
    latencyMs: Date.now() - started,
  };
}

export async function completeWithProvider(
  provider: LlmProviderName,
  model: string,
  request: LlmCompletionRequest,
): Promise<LlmCompletionResult> {
  const env = getEnv();
  const timeoutMs = request.timeoutMs ?? env.LLM_TIMEOUT_MS;

  if (provider === "openrouter") {
    const apiKey = await resolveProviderSecret("openrouter");
    if (!apiKey) throw new Error("OpenRouter API key is not configured");
    return openAiCompatibleComplete({
      provider,
      baseUrl: env.OPENROUTER_BASE_URL,
      apiKey,
      model,
      request,
      timeoutMs,
      extraHeaders: {
        "HTTP-Referer": env.APP_URL,
        "X-Title": env.APP_NAME,
      },
    });
  }

  if (provider === "openai") {
    const apiKey = await resolveProviderSecret("openai");
    if (!apiKey) throw new Error("OpenAI API key is not configured");
    return openAiCompatibleComplete({
      provider,
      baseUrl: env.OPENAI_BASE_URL,
      apiKey,
      model,
      request,
      timeoutMs,
    });
  }

  if (provider === "ollama") {
    return openAiCompatibleComplete({
      provider,
      baseUrl: `${env.OLLAMA_BASE_URL.replace(/\/$/, "")}/v1`,
      model,
      request,
      timeoutMs,
    });
  }

  const apiKey = await resolveProviderSecret("anthropic");
  if (!apiKey) throw new Error("Anthropic API key is not configured");
  const started = Date.now();
  const system = request.messages.filter((message) => message.role === "system").map((m) => m.content).join("\n");
  const messages = request.messages
    .filter((message) => message.role !== "system")
    .map((message) => ({ role: message.role, content: message.content }));

  const response = await fetchWithTimeout(
    `${env.ANTHROPIC_BASE_URL.replace(/\/$/, "")}/v1/messages`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: request.maxTokens ?? 1800,
        temperature: request.temperature ?? 0.3,
        system: system || undefined,
        messages,
      }),
    },
    timeoutMs,
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`anthropic completion failed (${response.status}): ${body.slice(0, 400)}`);
  }

  const payload = (await response.json()) as {
    content?: Array<{ text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
    model?: string;
  };
  const text = payload.content?.map((part) => part.text ?? "").join("").trim();
  if (!text) throw new Error("anthropic returned an empty completion");

  return {
    text,
    provider: "anthropic",
    model: payload.model ?? model,
    usage: usageFrom(payload.usage),
    latencyMs: Date.now() - started,
  };
}

export async function embedWithProvider(texts: string[]): Promise<EmbeddingResult> {
  const env = getEnv();
  const provider = env.EMBEDDING_PROVIDER;
  const model = env.EMBEDDING_MODEL;

  if (provider === "ollama") {
    const vectors: number[][] = [];
    for (const text of texts) {
      const response = await fetchWithTimeout(
        `${env.OLLAMA_BASE_URL.replace(/\/$/, "")}/api/embeddings`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model, prompt: text }),
        },
        env.LLM_TIMEOUT_MS,
      );
      if (!response.ok) {
        throw new Error(`Ollama embedding failed (${response.status})`);
      }
      const payload = (await response.json()) as { embedding?: number[] };
      if (!payload.embedding) throw new Error("Ollama embedding response was empty");
      vectors.push(payload.embedding);
    }
    return {
      vectors,
      provider,
      model,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
  }

  const apiKey =
    provider === "openai"
      ? await resolveProviderSecret("openai")
      : await resolveProviderSecret("openrouter");
  if (!apiKey) {
    throw new Error(`${provider} embedding credentials are not configured`);
  }
  const baseUrl = provider === "openai" ? env.OPENAI_BASE_URL : env.OPENROUTER_BASE_URL;
  const response = await fetchWithTimeout(
    `${baseUrl.replace(/\/$/, "")}/embeddings`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, input: texts }),
    },
    env.LLM_TIMEOUT_MS,
  );
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`${provider} embedding failed (${response.status}): ${body.slice(0, 400)}`);
  }
  const payload = (await response.json()) as {
    data?: Array<{ embedding: number[]; index: number }>;
    usage?: { prompt_tokens?: number; total_tokens?: number };
  };
  const vectors = (payload.data ?? [])
    .sort((a, b) => a.index - b.index)
    .map((item) => item.embedding);
  if (vectors.length !== texts.length) {
    throw new Error("Embedding provider returned an unexpected number of vectors");
  }
  return {
    vectors,
    provider,
    model,
    usage: usageFrom(payload.usage),
  };
}
