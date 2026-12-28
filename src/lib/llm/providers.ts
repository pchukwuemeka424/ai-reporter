import { getEnv } from "@/config/env";
import {
  getCustomLlmBaseUrl,
  getSavedProvider,
  resolveProviderSecret,
} from "@/services/settings/settings.service";
import { cheapInferenceBaseUrl } from "@/lib/llm/cheapinference";
import { openRouterParameters } from "@/lib/llm/openrouter";
import { fetchWithTimeout } from "@/lib/llm/http";
import { ProviderCallError } from "@/lib/llm/budget-error";
import { assertSafeUrl } from "@/lib/security/ssrf";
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

export function completionText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && "text" in part && typeof part.text === "string") return part.text;
      return "";
    })
    .join("")
    .trim();
}

async function openAiCompatibleComplete(options: {
  provider: LlmProviderName;
  baseUrl: string;
  apiKey?: string;
  model: string;
  request: LlmCompletionRequest;
  timeoutMs: number;
  extraHeaders?: Record<string, string>;
  maxTokens?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high";
  generationParameters?: Record<string, unknown>;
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
        ...(options.generationParameters ?? { temperature: options.request.temperature ?? 0.3 }),
        max_tokens: options.request.maxTokens ?? options.maxTokens ?? 1800,
        response_format: options.request.json ? { type: "json_object" } : undefined,
        ...(options.reasoningEffort ? { reasoning_effort: options.reasoningEffort } : {}),
      }),
    },
    options.timeoutMs,
  );

  if (!response.ok) {
    const body = await response.text();
    throw new ProviderCallError(`${options.provider} completion failed (${response.status}): ${body.slice(0, 400)}`, { status: response.status });
  }

  const payload = (await response.json()) as {
    choices?: Array<{ finish_reason?: string; message?: { content?: unknown } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    model?: string;
  };

  const text = completionText(payload.choices?.[0]?.message?.content);
  if (!text) {
    const finish = payload.choices?.[0]?.finish_reason;
    throw new ProviderCallError(
      `${options.provider} returned an empty completion${finish ? ` (${finish})` : ""}`,
      { billed: true, ...(payload.usage ? { usage: usageFrom(payload.usage) } : {}) },
    );
  }

  return {
    text,
    provider: options.provider,
    model: payload.model ?? options.model,
    usage: usageFrom(payload.usage),
    latencyMs: Date.now() - started,
  };
}

function isClaudeModel(model: string) {
  return /(^|\/)claude/i.test(model);
}

async function assertCustomBaseUrl(baseUrl: string) {
  try {
    await assertSafeUrl(baseUrl);
  } catch {
    const parsed = new URL(baseUrl);
    if (!["localhost", "127.0.0.1"].includes(parsed.hostname)) {
      throw new Error("Custom provider URL is not allowed");
    }
  }
}

async function anthropicCompatibleComplete(options: {
  provider: LlmProviderName;
  url: string;
  apiKey: string;
  model: string;
  request: LlmCompletionRequest;
  timeoutMs: number;
  auth: "anthropic" | "bearer";
}): Promise<LlmCompletionResult> {
  const started = Date.now();
  const system = options.request.messages.filter((message) => message.role === "system").map((m) => m.content).join("\n");
  const messages = options.request.messages
    .filter((message) => message.role !== "system")
    .map((message) => ({ role: message.role, content: message.content }));

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
  };
  if (options.auth === "bearer") {
    headers.Authorization = `Bearer ${options.apiKey}`;
  } else {
    headers["x-api-key"] = options.apiKey;
  }

  const response = await fetchWithTimeout(
    options.url,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: options.model,
        max_tokens: options.request.maxTokens ?? 1800,
        temperature: options.request.temperature ?? 0.3,
        system: system || undefined,
        messages,
      }),
    },
    options.timeoutMs,
  );

  if (!response.ok) {
    const body = await response.text();
    throw new ProviderCallError(`${options.provider} completion failed (${response.status}): ${body.slice(0, 400)}`, { status: response.status });
  }

  const payload = (await response.json()) as {
    content?: Array<{ text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
    model?: string;
  };
  const text = payload.content?.map((part) => part.text ?? "").join("").trim();
  if (!text) {
    throw new ProviderCallError(`${options.provider} returned an empty completion`, {
      billed: true,
      ...(payload.usage ? { usage: usageFrom(payload.usage) } : {}),
    });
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
      maxTokens: 4096,
      generationParameters: await openRouterParameters(env.OPENROUTER_BASE_URL, model, request.temperature),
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

  if (provider === "cheapinference") {
    const apiKey = await resolveProviderSecret("cheapinference");
    if (!apiKey) throw new Error("CheapInference API key is not configured");
    const cheapInferenceUrl = cheapInferenceBaseUrl(apiKey);
    if (isClaudeModel(model)) {
      return anthropicCompatibleComplete({
        provider,
        url: `${cheapInferenceUrl}/messages`,
        apiKey,
        model,
        request,
        timeoutMs,
        auth: "bearer",
      });
    }
    return openAiCompatibleComplete({
      provider,
      baseUrl: cheapInferenceUrl,
      apiKey,
      model,
      request,
      timeoutMs,
      maxTokens: 4096,
      reasoningEffort: "none",
    });
  }

  if (provider === "custom") {
    const baseUrl = await getCustomLlmBaseUrl();
    if (!baseUrl) throw new Error("Custom provider base URL is not configured");
    await assertCustomBaseUrl(baseUrl);
    const apiKey = await resolveProviderSecret("custom");
    return openAiCompatibleComplete({
      provider,
      baseUrl,
      apiKey,
      model,
      request,
      timeoutMs,
    });
  }

  const apiKey = await resolveProviderSecret("anthropic");
  if (!apiKey) throw new Error("Anthropic API key is not configured");
  return anthropicCompatibleComplete({
    provider: "anthropic",
    url: `${env.ANTHROPIC_BASE_URL.replace(/\/$/, "")}/v1/messages`,
    apiKey,
    model,
    request,
    timeoutMs,
    auth: "anthropic",
  });
}

export async function resolveEmbeddingProvider(): Promise<LlmProviderName> {
  const saved = await getSavedProvider();
  if (saved === "anthropic") {
    if (await resolveProviderSecret("cheapinference")) return "cheapinference";
    if (await resolveProviderSecret("openrouter")) return "openrouter";
    if (await resolveProviderSecret("openai")) return "openai";
    if (await getCustomLlmBaseUrl()) return "custom";
    return "ollama";
  }
  return saved;
}

export async function embedWithProvider(texts: string[]): Promise<EmbeddingResult> {
  const env = getEnv();
  const provider = await resolveEmbeddingProvider();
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
        throw new ProviderCallError(`Ollama embedding failed (${response.status})`, { status: response.status });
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

  if (provider === "custom") {
    const customBase = await getCustomLlmBaseUrl();
    if (!customBase) throw new Error("Custom provider base URL is not configured");
    await assertCustomBaseUrl(customBase);
  }

  const apiKey =
    provider === "openai"
      ? await resolveProviderSecret("openai")
      : provider === "cheapinference"
        ? await resolveProviderSecret("cheapinference")
        : provider === "custom"
          ? await resolveProviderSecret("custom")
          : await resolveProviderSecret("openrouter");
  if (!apiKey && provider !== "custom") {
    throw new Error(`${provider} embedding credentials are not configured`);
  }
  const baseUrl =
    provider === "openai"
      ? env.OPENAI_BASE_URL
      : provider === "cheapinference"
        ? cheapInferenceBaseUrl(apiKey)
        : provider === "custom"
          ? ((await getCustomLlmBaseUrl()) as string)
          : env.OPENROUTER_BASE_URL;
  const response = await fetchWithTimeout(
    `${baseUrl.replace(/\/$/, "")}/embeddings`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ model, input: texts }),
    },
    env.LLM_TIMEOUT_MS,
  );
  if (!response.ok) {
    const body = await response.text();
    throw new ProviderCallError(`${provider} embedding failed (${response.status}): ${body.slice(0, 400)}`, { status: response.status });
  }
  const payload = (await response.json()) as {
    data?: Array<{ embedding: number[]; index: number }>;
    usage?: { prompt_tokens?: number; total_tokens?: number };
  };
  const vectors = (payload.data ?? [])
    .sort((a, b) => a.index - b.index)
    .map((item) => item.embedding);
  if (vectors.length !== texts.length) {
    throw new ProviderCallError("Embedding provider returned an unexpected number of vectors", {
      billed: true,
      ...(payload.usage ? { usage: usageFrom(payload.usage) } : {}),
    });
  }
  return {
    vectors,
    provider,
    model,
    usage: usageFrom(payload.usage),
  };
}
