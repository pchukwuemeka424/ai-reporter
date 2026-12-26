import { getEnv } from "@/config/env";
import { logger } from "@/lib/logging/logger";
import { extractJsonObject, withRetry } from "@/lib/llm/http";
import { completeWithProvider, embedWithProvider } from "@/lib/llm/providers";
import type { LlmCompletionRequest, LlmCompletionResult } from "@/lib/llm/types";
import { getModelForRole, getSettings } from "@/services/settings/settings.service";
import type { LlmRole } from "@/types";

let completeOverride: ((request: LlmCompletionRequest) => Promise<LlmCompletionResult>) | null = null;

export function setLlmCompleteOverride(
  override: ((request: LlmCompletionRequest) => Promise<LlmCompletionResult>) | null,
): void {
  completeOverride = override;
}

export async function complete(request: LlmCompletionRequest): Promise<LlmCompletionResult> {
  if (completeOverride) {
    return completeOverride(request);
  }

  const env = getEnv();
  const settings = await getSettings();
  const provider = (settings.llm?.defaultProvider as typeof env.DEFAULT_LLM_PROVIDER) || env.DEFAULT_LLM_PROVIDER;
  const model = request.model || (await getModelForRole(request.role));
  const fallbackModel = settings.llm?.fallbackModel || env.FALLBACK_MODEL;

  try {
    return await withRetry(
      () => completeWithProvider(provider, model, request),
      env.LLM_MAX_RETRIES,
      `${provider}:${model}`,
    );
  } catch (primaryError) {
    logger.warn({ err: primaryError, provider, model }, "Primary LLM call failed, attempting fallback");
    if (fallbackModel && fallbackModel !== model) {
      return withRetry(
        () => completeWithProvider(provider, fallbackModel, request),
        Math.max(1, env.LLM_MAX_RETRIES - 1),
        `${provider}:${fallbackModel}`,
      );
    }
    throw primaryError;
  }
}

export async function completeJson<T>(
  role: LlmRole,
  system: string,
  user: string,
  parser: (value: unknown) => T,
): Promise<{ data: T; raw: LlmCompletionResult }> {
  const raw = await complete({
    role,
    json: true,
    messages: [
      { role: "system", content: `${system}\nRespond with valid JSON only.` },
      { role: "user", content: user },
    ],
  });
  return { data: parser(extractJsonObject(raw.text)), raw };
}

export async function embedTexts(texts: string[]) {
  const env = getEnv();
  return withRetry(() => embedWithProvider(texts), env.LLM_MAX_RETRIES, "embeddings");
}
