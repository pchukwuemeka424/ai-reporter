import { afterEach, describe, expect, it } from "vitest";
import {
  CHEAP_INFERENCE_DEEPSEEK_UNCENSORED,
  CHEAP_INFERENCE_DEV_BASE_URL,
  CHEAPER_INFERENCE_BASE_URL,
  cheapInferenceBaseUrl,
} from "@/lib/llm/cheapinference";

const original = process.env.CHEAPINFERENCE_BASE_URL;

afterEach(() => {
  if (original === undefined) delete process.env.CHEAPINFERENCE_BASE_URL;
  else process.env.CHEAPINFERENCE_BASE_URL = original;
});

describe("CheapInference routing", () => {
  it("sends CheaperInference keys to api.cheaperinference.com", () => {
    delete process.env.CHEAPINFERENCE_BASE_URL;
    expect(cheapInferenceBaseUrl("ci_live_example")).toBe(CHEAPER_INFERENCE_BASE_URL);
  });

  it("keeps cheapinference.dev as the default host", () => {
    delete process.env.CHEAPINFERENCE_BASE_URL;
    expect(cheapInferenceBaseUrl("rl_live_example")).toBe(CHEAP_INFERENCE_DEV_BASE_URL);
  });

  it("honours an explicit CheapInference base URL", () => {
    process.env.CHEAPINFERENCE_BASE_URL = "https://llm.example.com/v1/";
    expect(cheapInferenceBaseUrl("ci_live_example")).toBe("https://llm.example.com/v1");
  });

  it("keeps the requested DeepSeek uncensored model id", () => {
    expect(CHEAP_INFERENCE_DEEPSEEK_UNCENSORED).toBe("deepseek-v4.1-flash-1214-uncensored");
  });
});
