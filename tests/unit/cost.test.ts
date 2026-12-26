import { describe, expect, it } from "vitest";
import { estimateCostUsd } from "@/lib/llm/cost";

describe("AI cost", () => {
  it("uses the provider charge when one is reported", () => {
    expect(estimateCostUsd("openai/gpt-4.1-mini", { promptTokens: 1000, completionTokens: 1000, totalTokens: 2000, costUsd: 0.012 })).toBe(
      0.012,
    );
  });

  it("estimates from token counts when the provider reports none", () => {
    const cost = estimateCostUsd("openai/gpt-4.1-mini", { promptTokens: 1_000_000, completionTokens: 1_000_000, totalTokens: 2_000_000 });
    expect(cost).toBe(2);
  });
});
