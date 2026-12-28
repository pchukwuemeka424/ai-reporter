import { fetchWithTimeout } from "@/lib/llm/http";

interface ModelCapabilities {
  supported: string[];
  efforts?: string[];
}

const CACHE_MS = 30 * 60 * 1000;
const cache = new Map<string, { expires: number; models: Promise<Map<string, ModelCapabilities>> }>();

async function loadCapabilities(baseUrl: string): Promise<Map<string, ModelCapabilities>> {
  const cached = cache.get(baseUrl);
  if (cached && cached.expires > Date.now()) return cached.models;

  const models = (async () => {
    const result = new Map<string, ModelCapabilities>();
    try {
      const response = await fetchWithTimeout(`${baseUrl}/models`, { method: "GET" }, 10_000);
      if (!response.ok) throw new Error(`Model list failed (${response.status})`);
      const payload = (await response.json()) as {
        data?: Array<{ id: string; supported_parameters?: string[]; reasoning?: { supported_efforts?: string[] } }>;
      };
      for (const item of payload.data ?? []) {
        if (item.supported_parameters) {
          result.set(item.id, { supported: item.supported_parameters, efforts: item.reasoning?.supported_efforts });
        }
      }
    } catch {
      const entry = cache.get(baseUrl);
      if (entry) entry.expires = Date.now() + 60_000;
    }
    return result;
  })();
  cache.set(baseUrl, { expires: Date.now() + CACHE_MS, models });
  return models;
}

/** Generation settings that match what the chosen OpenRouter model accepts. */
export async function openRouterParameters(baseUrl: string, model: string, temperature?: number) {
  const capabilities = (await loadCapabilities(baseUrl.replace(/\/$/, ""))).get(model);
  const fallbackReasoning =
    /^(?:~)?(?:anthropic\/claude-(?:(?:opus|sonnet|haiku|fable|mythos)-[5-9])|openai\/gpt-(?:[5-9]|o)|google\/gemini-[3-9])/i.test(
      model,
    );
  const supportsReasoning = capabilities ? capabilities.supported.includes("reasoning") : fallbackReasoning;
  const supportsTemperature = capabilities
    ? capabilities.supported.includes("temperature")
    : !(fallbackReasoning && /^(?:~)?(?:anthropic|openai)\//i.test(model));
  const efforts = capabilities?.efforts;
  const effort = !efforts?.length || efforts.includes("low") ? "low" : efforts.includes("medium") ? "medium" : undefined;

  return {
    ...(supportsTemperature ? { temperature: temperature ?? 0.3 } : {}),
    ...(supportsReasoning && effort ? { reasoning: { effort, exclude: true } } : {}),
    usage: { include: true },
  };
}
