import { getEnv } from "@/config/env";
import { CHEAP_INFERENCE_DEEPSEEK_UNCENSORED, cheapInferenceBaseUrl } from "@/lib/llm/cheapinference";
import { fetchWithTimeout } from "@/lib/llm/http";
import { isLlmProviderName, type LlmModelOption, type LlmProviderName } from "@/lib/llm/types";
import { assertSafeUrl } from "@/lib/security/ssrf";
import { getCustomLlmBaseUrl, getSettings, resolveProviderSecret } from "@/services/settings/settings.service";

const FALLBACK_MODELS: Record<LlmProviderName, LlmModelOption[]> = {
  openrouter: [
    { id: "openai/gpt-4.1-mini", name: "GPT-4.1 Mini" },
    { id: "openai/gpt-4.1", name: "GPT-4.1" },
    { id: "openai/gpt-4o-mini", name: "GPT-4o Mini" },
    { id: "anthropic/claude-3.5-sonnet", name: "Claude 3.5 Sonnet" },
  ],
  openai: [
    { id: "gpt-4.1-mini", name: "GPT-4.1 Mini" },
    { id: "gpt-4.1", name: "GPT-4.1" },
    { id: "gpt-4o-mini", name: "GPT-4o Mini" },
    { id: "gpt-4o", name: "GPT-4o" },
  ],
  anthropic: [
    { id: "claude-3-5-sonnet-latest", name: "Claude 3.5 Sonnet" },
    { id: "claude-3-5-haiku-latest", name: "Claude 3.5 Haiku" },
  ],
  ollama: [
    { id: "llama3.1", name: "Llama 3.1" },
    { id: "mistral", name: "Mistral" },
  ],
  cheapinference: [
    { id: CHEAP_INFERENCE_DEEPSEEK_UNCENSORED, name: "DeepSeek V4.1 Flash 1214 Uncensored" },
    { id: "gpt-5.4-mini", name: "GPT-5.4 Mini" },
    { id: "gpt-4o-mini", name: "GPT-4o Mini" },
    { id: "claude-3-5-sonnet-latest", name: "Claude 3.5 Sonnet" },
  ],
  custom: [],
};

function uniqueModels(models: LlmModelOption[]) {
  const seen = new Set<string>();
  return models.filter((model) => {
    if (!model.id || seen.has(model.id)) return false;
    seen.add(model.id);
    return true;
  });
}

function parseModelPayload(payload: unknown): LlmModelOption[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as { data?: unknown; models?: unknown };
  const rows = Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : [];
  return rows.flatMap((row) => {
    if (typeof row === "string") return [{ id: row, name: row }];
    if (!row || typeof row !== "object") return [];
    const item = row as {
      id?: string;
      name?: string;
      display_name?: string;
      model?: string;
      pricing?: { prompt?: string | number; completion?: string | number };
    };
    const id = item.id || item.model || item.name;
    if (!id) return [];
    const input = perMillion(item.pricing?.prompt);
    const output = perMillion(item.pricing?.completion);
    return [
      {
        id,
        name: item.display_name || item.name || id,
        ...(input !== undefined && output !== undefined ? { inputPerMillion: input, outputPerMillion: output } : {}),
      },
    ];
  });
}

function perMillion(value: string | number | undefined): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const price = Number(value) * 1_000_000;
  return Number.isFinite(price) && price >= 0 ? Math.round(price * 10_000) / 10_000 : undefined;
}

async function fetchJson(url: string, headers: Record<string, string>) {
  const response = await fetchWithTimeout(url, { method: "GET", headers }, getEnv().LLM_TIMEOUT_MS);
  if (!response.ok) {
    throw new Error(`Model list failed (${response.status})`);
  }
  return response.json();
}

async function liveModels(provider: LlmProviderName): Promise<LlmModelOption[]> {
  const env = getEnv();

  if (provider === "ollama") {
    const payload = await fetchJson(`${env.OLLAMA_BASE_URL.replace(/\/$/, "")}/api/tags`, {});
    return parseModelPayload(payload);
  }

  if (provider === "openrouter") {
    const apiKey = await resolveProviderSecret("openrouter");
    const payload = await fetchJson(`${env.OPENROUTER_BASE_URL.replace(/\/$/, "")}/models`, {
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    });
    return parseModelPayload(payload);
  }

  if (provider === "openai") {
    const apiKey = await resolveProviderSecret("openai");
    if (!apiKey) throw new Error("OpenAI API key is not configured");
    const payload = await fetchJson(`${env.OPENAI_BASE_URL.replace(/\/$/, "")}/models`, {
      Authorization: `Bearer ${apiKey}`,
    });
    return parseModelPayload(payload);
  }

  if (provider === "anthropic") {
    const apiKey = await resolveProviderSecret("anthropic");
    if (!apiKey) throw new Error("Anthropic API key is not configured");
    const payload = await fetchJson(`${env.ANTHROPIC_BASE_URL.replace(/\/$/, "")}/v1/models`, {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    });
    return parseModelPayload(payload);
  }

  if (provider === "cheapinference") {
    const apiKey = await resolveProviderSecret("cheapinference");
    if (!apiKey) throw new Error("CheapInference API key is not configured");
    const payload = await fetchJson(`${cheapInferenceBaseUrl(apiKey)}/models`, {
      Authorization: `Bearer ${apiKey}`,
    });
    return parseModelPayload(payload);
  }

  const baseUrl = await getCustomLlmBaseUrl();
  if (!baseUrl) throw new Error("Custom provider base URL is not configured");
  try {
    await assertSafeUrl(baseUrl);
  } catch {
    const parsed = new URL(baseUrl);
    if (!["localhost", "127.0.0.1"].includes(parsed.hostname)) {
      throw new Error("Custom provider URL is not allowed");
    }
  }
  const apiKey = await resolveProviderSecret("custom");
  const payload = await fetchJson(`${baseUrl.replace(/\/$/, "")}/models`, {
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  });
  return parseModelPayload(payload);
}

export async function listProviderModels(providerInput?: string | null): Promise<{
  provider: LlmProviderName;
  models: LlmModelOption[];
  source: "live" | "fallback";
  /** Model IDs the provider itself listed. Saved models are not included unless the provider offers them. */
  availableIds?: string[];
}> {
  const settings = await getSettings();
  const savedProvider = settings.llm?.defaultProvider;
  const provider: LlmProviderName = isLlmProviderName(providerInput)
    ? providerInput
    : isLlmProviderName(savedProvider)
      ? savedProvider
      : getEnv().DEFAULT_LLM_PROVIDER;
  const agentModels = Object.values((settings.llm?.agentModels ?? {}) as Record<string, string>);
  const saved = [
    settings.llm?.writingModel,
    settings.llm?.researchModel,
    settings.llm?.analysisModel,
    settings.llm?.factCheckingModel,
    settings.llm?.editorialModel,
    settings.llm?.fallbackModel,
    ...agentModels,
  ]
    .filter((value): value is string => Boolean(value))
    .map((id) => ({ id, name: id }));

  try {
    const live = uniqueModels(await liveModels(provider));
    if (live.length > 0) {
      const liveById = new Map(live.map((item) => [item.id, item]));
      const models = uniqueModels([...saved, ...FALLBACK_MODELS[provider], ...live]).map((item) => {
        const actual = liveById.get(item.id);
        if (!actual) return item;
        return {
          ...item,
          name: item.name === item.id ? actual.name : item.name,
          ...(actual.inputPerMillion !== undefined
            ? { inputPerMillion: actual.inputPerMillion, outputPerMillion: actual.outputPerMillion }
            : {}),
        };
      });
      return { provider, models, source: "live", availableIds: live.map((item) => item.id) };
    }
  } catch {
    // Fall through to the built-in catalog when the provider list is unavailable.
  }

  return {
    provider,
    models: uniqueModels([...saved, ...FALLBACK_MODELS[provider]]),
    source: "fallback",
  };
}
