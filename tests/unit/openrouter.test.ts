import { afterEach, describe, expect, it, vi } from "vitest";
import { openRouterParameters } from "@/lib/llm/openrouter";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenRouter parameters", () => {
  it("uses only the parameters each model supports", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: [
              { id: "reasoning", supported_parameters: ["reasoning"], reasoning: { supported_efforts: ["high", "low"] } },
              { id: "plain", supported_parameters: ["temperature"] },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    expect(await openRouterParameters("https://router.test/v1", "reasoning")).toEqual({
      reasoning: { effort: "low", exclude: true },
      usage: { include: true },
    });
    expect(await openRouterParameters("https://router.test/v1", "plain")).toEqual({
      temperature: 0.3,
      usage: { include: true },
    });
  });
});
