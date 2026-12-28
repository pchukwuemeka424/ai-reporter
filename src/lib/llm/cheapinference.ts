import { getEnv } from "@/config/env";

export const CHEAP_INFERENCE_DEV_BASE_URL = "https://www.cheapinference.dev/v1";
export const CHEAPER_INFERENCE_BASE_URL = "https://api.cheaperinference.com/v1";
export const CHEAP_INFERENCE_DEEPSEEK_UNCENSORED = "deepseek-v4.1-flash-1214-uncensored";

/** CheaperInference keys start with ci_live_. cheapinference.dev keys start with rl_live_. */
export function cheapInferenceBaseUrl(apiKey?: string): string {
  const explicit = process.env.CHEAPINFERENCE_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");
  if (apiKey?.startsWith("ci_live_")) return CHEAPER_INFERENCE_BASE_URL;
  return getEnv().CHEAPINFERENCE_BASE_URL.replace(/\/$/, "") || CHEAP_INFERENCE_DEV_BASE_URL;
}
