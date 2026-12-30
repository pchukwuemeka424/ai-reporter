import { getEnv } from "@/config/env";
import { logger } from "@/lib/logging/logger";
import { extractJsonObject, withRetry } from "@/lib/llm/http";
import { completeWithProvider, embedWithProvider, resolveEmbeddingProvider } from "@/lib/llm/providers";
import { isNonRetryableCostError } from "@/lib/llm/budget-error";
import { meteredCompletion, meteredEmbedding } from "@/services/costs/budget.service";
import type { EmbeddingResult, LlmCompletionRequest, LlmCompletionResult } from "@/lib/llm/types";
import { getModelForAgent, getModelForRole, getSavedProvider, getSettings } from "@/services/settings/settings.service";
import type { LlmRole } from "@/types";

let completeOverride: ((request: LlmCompletionRequest) => Promise<LlmCompletionResult>) | null = null;

export function setLlmCompleteOverride(
  override: ((request: LlmCompletionRequest) => Promise<LlmCompletionResult>) | null,
): void {
  completeOverride = override;
}

export function getLlmCompleteOverride() {
  return completeOverride;
}

export async function complete(request: LlmCompletionRequest): Promise<LlmCompletionResult> {
  if (completeOverride) {
    const override = completeOverride;
    const provider = await getSavedProvider();
    const model =
      request.model ||
      (request.agentName ? await getModelForAgent(request.agentName, request.role) : await getModelForRole(request.role));
    return meteredCompletion(provider, model, request, () => override(request));
  }

  const env = getEnv();
  const settings = await getSettings();
  const provider = await getSavedProvider();
  const model =
    request.model ||
    (request.agentName ? await getModelForAgent(request.agentName, request.role) : await getModelForRole(request.role));
  const fallbackModel = settings.llm?.fallbackModel || env.FALLBACK_MODEL;

  try {
    return await withRetry(
      () => meteredCompletion(provider, model, request, () => completeWithProvider(provider, model, request)),
      env.LLM_MAX_RETRIES,
      `${provider}:${model}`,
    );
  } catch (primaryError) {
    if (isNonRetryableCostError(primaryError)) throw primaryError;
    logger.warn({ err: primaryError, provider, model }, "Primary LLM call failed, attempting fallback");
    if (fallbackModel && fallbackModel !== model) {
      return withRetry(
        () =>
          meteredCompletion(provider, fallbackModel, request, () =>
            completeWithProvider(provider, fallbackModel, request),
          ),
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
  agentName?: import("@/types").AgentName,
): Promise<{ data: T; raw: LlmCompletionResult }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await complete({
      role,
      agentName,
      json: true,
      messages: [
        { role: "system", content: `${system}\nRespond with valid JSON only.` },
        {
          role: "user",
          content:
            attempt === 0
              ? user
              : `${user}\n\nThe previous reply was not valid for the required JSON shape. Return only JSON that matches the requested fields and types.`,
        },
      ],
    });
    try {
      return { data: parser(extractJsonObject(raw.text)), raw };
    } catch (error) {
      lastError = error;
      logger.warn({ err: error, role, agentName, attempt }, "Model JSON did not match the expected shape");
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Model returned an unexpected format");
}

let embedOverride: ((texts: string[]) => Promise<EmbeddingResult>) | null = null;

export function setEmbedOverride(override: ((texts: string[]) => Promise<EmbeddingResult>) | null): void {
  embedOverride = override;
}

export function hasEmbedOverride(): boolean {
  return embedOverride !== null;
}

export async function embedTexts(texts: string[]) {
  if (embedOverride) return embedOverride(texts);
  const env = getEnv();
  return withRetry(
    async () => {
      const provider = await resolveEmbeddingProvider();
      return meteredEmbedding(provider, texts, () => embedWithProvider(texts));
    },
    env.LLM_MAX_RETRIES,
    "embeddings",
  );
}
