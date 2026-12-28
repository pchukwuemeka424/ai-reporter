import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { complete, embedTexts, setLlmCompleteOverride } from "@/lib/llm/client";
import { runTrackedAgent } from "@/agents/runtime";
import { defaultCostSettings, type CostSettings } from "@/lib/llm/budget-config";
import { getCostOverview, saveCostSettings } from "@/services/costs/budget.service";
import { automationSpendToday, saveAutomationSettings } from "@/services/automation/control";
import { withAutomation } from "@/lib/live/context";
import { AgentRun } from "@/models/AgentRun";
import { LlmUsage } from "@/models/CostControl";
import type { AgentName } from "@/types";

beforeAll(startTestDatabase);
afterAll(stopTestDatabase);

beforeEach(async () => {
  await Promise.all([AgentRun.deleteMany({}), LlmUsage.deleteMany({})]);
  await saveCostSettings(defaultCostSettings());
  await saveAutomationSettings({ dailyBudgetUsd: 5, enabled: true });
});

afterEach(() => {
  setLlmCompleteOverride(null);
  vi.unstubAllGlobals();
});

function limits(patch: Partial<CostSettings>) {
  return saveCostSettings({ ...defaultCostSettings(), ...patch });
}

function fake(costUsd = 0.001, text = '{"ok":true}') {
  const calls = vi.fn(async () => ({
    text,
    provider: "openrouter" as const,
    model: "gpt-4.1-mini",
    usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150, costUsd },
    latencyMs: 1,
  }));
  setLlmCompleteOverride(calls);
  return calls;
}

function agent(agentName: AgentName = "copy-editor") {
  return runTrackedAgent({
    agentName,
    role: "writing",
    task: "Test cost limits",
    system: "Return JSON",
    user: "Hello",
    parse: (value) => value,
  });
}

describe("AI cost limits", () => {
  it("blocks an individual agent while allowing other agents", async () => {
    const calls = fake();
    await limits({ agentLimits: { "copy-editor": { limitUsd: 0, period: "daily" } } });

    await expect(agent("copy-editor")).rejects.toThrow(/cost limit for Copy Editor/);
    expect(calls).not.toHaveBeenCalled();

    await expect(agent("fact-checker")).resolves.toBeTruthy();
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("enforces overall daily and monthly limits for manual and automated calls", async () => {
    const calls = fake(0.01);
    await limits({ dailyLimitUsd: 0.05 });
    await agent();
    await withAutomation(() => agent());
    await LlmUsage.updateMany({}, { $set: { costUsd: 0.025 } });

    await expect(agent()).rejects.toThrow(/daily AI cost limit/);
    await expect(withAutomation(() => agent())).rejects.toThrow(/daily AI cost limit/);
    expect(calls).toHaveBeenCalledTimes(2);

    await limits({ monthlyLimitUsd: 0.05 });
    await expect(agent()).rejects.toThrow(/monthly AI cost limit/);
    expect(calls).toHaveBeenCalledTimes(2);

    await limits({});
    await expect(agent()).resolves.toBeTruthy();
  });

  it("blocks a call before it would exceed the remaining budget", async () => {
    const calls = fake();
    await limits({ dailyLimitUsd: 0.000001 });
    await expect(agent()).rejects.toThrow(/daily AI cost limit/);
    expect(calls).not.toHaveBeenCalled();
  });

  it("includes previously recorded agent spending without double counting", async () => {
    await AgentRun.create({
      agentName: "copy-editor",
      executionId: crypto.randomUUID(),
      task: "Earlier run",
      status: "completed",
      estimatedCostUsd: 0.02,
      automated: true,
    });
    fake(0.003);
    await withAutomation(() => agent());

    const overview = await getCostOverview();
    expect(overview.dailySpentUsd).toBeCloseTo(0.023, 6);
    expect(overview.monthlySpentUsd).toBeCloseTo(0.023, 6);
    expect(overview.reservedUsd).toBe(0);
    expect(await automationSpendToday(overview.timezone)).toBeCloseTo(0.023, 6);
  });

  it("uses custom model prices and records every paid JSON retry", async () => {
    setLlmCompleteOverride(async () => ({
      text: "invalid",
      provider: "openrouter",
      model: "gpt-4.1-mini",
      usage: { promptTokens: 1000, completionTokens: 500, totalTokens: 1500, costUsd: 0.9 },
      latencyMs: 1,
    }));
    await limits({
      modelPrices: [
        { model: "custom-model", inputPerMillion: 2, outputPerMillion: 4 },
      ],
    });

    const result = await complete({
      role: "writing",
      model: "custom-model",
      messages: [{ role: "user", content: "Hello" }],
    });
    expect(result.usage.costUsd).toBeCloseTo(0.004, 6);

    const overview = await getCostOverview();
    expect(overview.dailySpentUsd).toBeCloseTo(0.004, 6);

    await LlmUsage.deleteMany({});
    await expect(agent()).rejects.toThrow();
    const runs = await AgentRun.find({}).lean();
    expect(runs[0]?.status).toBe("failed");
    expect(runs[0]?.estimatedCostUsd).toBeCloseTo(1.8, 6);
    expect((await getCostOverview()).dailySpentUsd).toBeCloseTo(1.8, 6);
  });

  it("prevents parallel calls from exceeding a shared limit", async () => {
    let active = 0;
    let maxActive = 0;
    let count = 0;
    setLlmCompleteOverride(async () => {
      active += 1;
      count += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 30));
      active -= 1;
      return {
        text: "ok",
        provider: "openrouter",
        model: "parallel-model",
        usage: { promptTokens: 0, completionTokens: 1000, totalTokens: 1000 },
        latencyMs: 30,
      };
    });
    await limits({
      dailyLimitUsd: 0.025,
      modelPrices: [{ model: "parallel-model", inputPerMillion: 0, outputPerMillion: 10 }],
    });

    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () =>
        complete({
          role: "writing",
          model: "parallel-model",
          maxTokens: 1000,
          messages: [{ role: "user", content: "Hello" }],
        }),
      ),
    );
    expect(count).toBe(2);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    expect(maxActive).toBeLessThanOrEqual(2);
    expect((await getCostOverview()).dailySpentUsd).toBeCloseTo(0.02, 6);
  });

  it("blocks embeddings when the embedding limit is zero", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await limits({ agentLimits: { embeddings: { limitUsd: 0, period: "monthly" } } });
    await expect(embedTexts(["Hello"])).rejects.toThrow(/Knowledge Base Embeddings/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
