import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";
import { installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";
import { ensureDefaults } from "@/services/settings/settings.service";
import { setLlmCompleteOverride } from "@/lib/llm/client";
import { AutomationDelivery, AutomationJob, Newsletter } from "@/models/Automation";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { IngestionRun } from "@/models/IngestionRun";
import { ResearchSource } from "@/models/ResearchSource";
import { ScheduledJob } from "@/models/ScheduledJob";
import { LiveEventModel } from "@/models/LiveEvent";
import { Topic } from "@/models/Topic";

const sent = vi.hoisted(() => ({ messages: [] as Array<Record<string, unknown>>, fail: false }));

vi.mock("@/lib/queue/queues", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/queue/queues")>();
  const queue = {
    getJob: async () => null,
    add: async () => undefined,
    upsertJobScheduler: async () => undefined,
    removeJobScheduler: async () => undefined,
    getJobSchedulers: async () => [],
  };
  return { ...actual, getAutomationQueue: () => queue, getDailyQueue: () => queue };
});
vi.mock("@/lib/queue/locks", () => {
  const locks = new Map<string, string>();
  return {
    acquireLock: async (key: string) => {
      if (locks.has(key)) return null;
      locks.set(key, key);
      return key;
    },
    releaseLock: async (key: string) => void locks.delete(key),
    acquireRenewableLock: async (key: string) => {
      if (locks.has(key)) return null;
      locks.set(key, key);
      return async () => void locks.delete(key);
    },
  };
});
vi.mock("@/lib/telegram/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/telegram/client")>();
  return {
    ...actual,
    telegramApi: async (_method: string, body: Record<string, unknown>) => {
      if (sent.fail) throw new Error("Telegram unavailable");
      sent.messages.push(body);
      return { message_id: sent.messages.length };
    },
  };
});
vi.mock("@/services/settings/settings.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/settings/settings.service")>();
  return {
    ...actual,
    resolveProviderSecret: async (provider: Parameters<typeof actual.resolveProviderSecret>[0]) =>
      provider === "telegram" ? "test-telegram-token" : actual.resolveProviderSecret(provider),
    hasLiveTelegramConfig: async () => true,
  };
});
vi.mock("@/lib/llm/models", () => ({
  listProviderModels: async (provider: string) => ({
    provider,
    source: "live",
    models: [
      { id: "gpt-4o-mini", name: "Mini", inputPerMillion: 0.15, outputPerMillion: 0.6 },
      { id: "gpt-4.1-mini", name: "Mini 2", inputPerMillion: 0.4, outputPerMillion: 1.6 },
      { id: "expensive", name: "Expensive", inputPerMillion: 10, outputPerMillion: 30 },
    ],
  }),
}));
vi.mock("@/lib/rag/retrieve", () => ({
  retrieveRelevantChunks: async () => {
    throw new Error("embeddings unavailable");
  },
}));

import {
  automationTick,
  processAutomationJob,
} from "@/services/automation/orchestrator";
import {
  getAutomationSettings,
  saveAutomationSettings,
  setAutomationEnabled,
  waitForAutomation,
} from "@/services/automation/control";
import { prepareNewsletter, splitTelegramMessage, validateNewsletter } from "@/services/automation/newsletter.service";
import { withAutomation } from "@/lib/live/context";
import { runDailyWorkflow, enqueueDailyWorkflow } from "@/workflows/daily-content/run";

const DATE = "2026-12-28";
let clientId = "";

beforeAll(async () => {
  await startTestDatabase();
  await ensureDefaults();
  await Promise.all([AutomationJob.init(), AutomationDelivery.init(), Newsletter.init()]);
});
afterAll(async () => {
  removeFakeLlm();
  await stopTestDatabase();
});

beforeEach(async () => {
  removeFakeLlm();
  sent.messages = [];
  sent.fail = false;
  await Promise.all([
    AutomationJob.deleteMany({}),
    AutomationDelivery.deleteMany({}),
    Newsletter.deleteMany({}),
    Client.deleteMany({}),
    ContentDraft.deleteMany({}),
    ResearchSource.deleteMany({}),
    ScheduledJob.deleteMany({}),
    LiveEventModel.deleteMany({}),
    IngestionRun.deleteMany({}),
  ]);
  clientId = String((await createTestClient("Automation"))._id);
  await saveAutomationSettings({
    enabled: true,
    timezone: "Europe/London",
    activatedAt: `${DATE}T00:00:00.000Z`,
    newsletterProvider: "cheapinference",
    newsletterModel: "gpt-4o-mini",
    telegramRecipient: "",
    dailyBudgetUsd: 5,
  });
  await IngestionRun.create({ date: new Date().toISOString().slice(0, 10), status: "completed", startedAt: new Date() });
});

async function addStories() {
  const titles = [
    "Cloned voice payment fraud hits finance teams",
    "Schools respond to deepfake images of pupils",
    "AI-built shop leaked customer orders",
    "Hospitals review automated medical assistants",
  ];
  for (const title of titles) {
    await ResearchSource.create({
      url: `https://example.org/${title.replace(/\W+/g, "-")}`,
      publisher: "Example",
      title,
      retrievedAt: new Date(),
      lastSeenAt: new Date(),
      publishedAt: new Date(),
      extractedContent: `${title}. AI security risk for businesses explained in detail. `.repeat(10),
      contentHash: title,
      reliability: "official",
    });
  }
}

function newsletterLlm() {
  const requests: Array<{ model?: string; maxTokens?: number }> = [];
  setLlmCompleteOverride(async (request) => {
    requests.push({ model: request.model, maxTokens: request.maxTokens });
    return {
      text: JSON.stringify({
        stories: [1, 2, 3].filter((source) => request.messages.some((message) => message.content.includes(`[${source}]`))).map((source) => ({
          source,
          title: `Story ${source}`,
          summary: `Summary of story ${source}.`,
          whyItMatters: "Organisations should review their safeguards.",
        })),
      }),
      provider: "cheapinference",
      model: request.model ?? "",
      usage: { promptTokens: 100, completionTokens: 100, totalTokens: 200, costUsd: 0.0002 },
      latencyMs: 1,
    };
  });
  return requests;
}

async function job(kind: string) {
  const found = await AutomationJob.findOne({ kind, ...(kind === "research" ? {} : { clientId }) });
  if (!found) throw new Error(`Missing ${kind}`);
  return found;
}

describe("autonomous daily delivery", () => {
  it("creates each scheduled job once and skips occurrences before activation", async () => {
    await saveAutomationSettings({ activatedAt: `${DATE}T06:30:00.000Z` });
    await automationTick(new Date(`${DATE}T07:05:00Z`));
    await automationTick(new Date(`${DATE}T07:06:00Z`));
    expect(await AutomationJob.countDocuments({ kind: "generatePosts" })).toBe(0);
    expect(await AutomationJob.countDocuments({ kind: "generateNewsletter" })).toBe(1);
    expect(await AutomationJob.countDocuments({ kind: "sendPosts" })).toBe(0);

    await automationTick(new Date(`${DATE}T08:00:00Z`));
    expect(await AutomationJob.countDocuments({ kind: "sendPosts" })).toBe(1);
    expect(await AutomationJob.countDocuments({ kind: "sendNewsletter" })).toBe(0);
  });

  it("holds generated posts until delivery and sends each post only once", async () => {
    await addStories();
    installFakeLlm();
    await automationTick(new Date(`${DATE}T06:00:00Z`));
    await processAutomationJob(String((await job("generatePosts"))._id));
    const generated = await job("generatePosts");
    expect(generated.error ?? null).toBeNull();
    expect(generated.status).toBe("completed");
    expect(sent.messages).toHaveLength(0);

    const drafts = await ContentDraft.find({ clientId });
    expect(drafts).toHaveLength(1);
    expect(drafts[0].scheduledDate).toBe(DATE);
    const events = await LiveEventModel.find({ clientId }).lean();
    expect(events.some((event) => event.from === "copy-editor" && event.to === "fact-checker")).toBe(true);
    expect(events.some((event) => event.from === "copy-editor" && event.to === "safety-compliance")).toBe(true);

    await automationTick(new Date(`${DATE}T08:00:00Z`));
    const delivery = await job("sendPosts");
    await processAutomationJob(String(delivery._id));
    const count = sent.messages.length;
    expect(count).toBeGreaterThan(0);

    await AutomationJob.updateOne({ _id: delivery._id }, { $set: { status: "queued" } });
    await processAutomationJob(String(delivery._id));
    expect(sent.messages).toHaveLength(count);
  });

  it("writes a newsletter with a low-cost model and excludes previously sent stories", async () => {
    await addStories();
    const requests = newsletterLlm();
    await automationTick(new Date(`${DATE}T08:15:00Z`));
    await processAutomationJob(String((await job("generateNewsletter"))._id));
    await processAutomationJob(String((await job("sendNewsletter"))._id));

    expect(requests).toEqual([{ model: "gpt-4o-mini", maxTokens: 1400 }]);
    expect(sent.messages).toHaveLength(1);
    expect(String(sent.messages[0].text)).toContain("https://example.org/");
    const first = await Newsletter.findOne({ clientId }).lean();
    expect(first?.sentAt).toBeTruthy();

    const next = await prepareNewsletter(clientId, "2026-12-29");
    // Only one unused story remains, so a second newsletter contains just that story.
    expect(next?.stories).toHaveLength(1);
    expect(first?.stories.map((story: { url?: string | null }) => story.url)).not.toContain(next?.stories[0].url);
  });

  it("retries failed Telegram deliveries", async () => {
    await addStories();
    newsletterLlm();
    await prepareNewsletter(clientId, DATE);
    await automationTick(new Date(`${DATE}T08:15:00Z`));
    await AutomationJob.updateOne({ kind: "generateNewsletter" }, { $set: { status: "completed" } });
    const delivery = await job("sendNewsletter");

    sent.fail = true;
    await processAutomationJob(String(delivery._id));
    expect((await job("sendNewsletter")).status).toBe("queued");
    expect((await AutomationDelivery.findOne({ clientId }))?.status).toBe("failed");

    sent.fail = false;
    await processAutomationJob(String(delivery._id));
    expect((await job("sendNewsletter")).status).toBe("completed");
    expect(sent.messages).toHaveLength(1);
  });

  it("persists stopping and resumes paused work", async () => {
    await setAutomationEnabled(false, "user");
    expect((await getAutomationSettings()).enabled).toBe(false);
    await automationTick(new Date(`${DATE}T08:00:00Z`));
    expect(await AutomationJob.countDocuments()).toBe(0);

    let resumed = false;
    const waiting = withAutomation(() => waitForAutomation()).then(() => {
      resumed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(resumed).toBe(false);
    await setAutomationEnabled(true, "user");
    await waiting;
    expect(resumed).toBe(true);
  });

  it("recovers an interrupted job and reuses drafts already written", async () => {
    const topic = await Topic.create({
      clientId,
      title: "Existing recovered topic",
      description: "Recovered topic description",
      pillarKey: "business-ai-risk",
      slug: `recovered-${crypto.randomUUID()}`,
      status: "drafted",
    });
    const queued = await enqueueDailyWorkflow({ clientId, triggeredBy: "schedule", deferredDelivery: true, executionDate: DATE });
    const draft = await ContentDraft.create({
      clientId,
      topicId: topic._id,
      scheduledDate: DATE,
      fullContent: "An existing draft that must be preserved.",
      status: "pending_approval",
    });
    await ScheduledJob.updateOne(
      { _id: queued.job._id },
      { $set: { status: "running", topicIds: [topic._id] } },
    );
    const recovered = await AutomationJob.create({
      key: `generatePosts:${clientId}:${DATE}`,
      kind: "generatePosts",
      clientId,
      date: DATE,
      scheduledFor: new Date(),
      status: "running",
      attempts: 1,
      leaseUntil: new Date(`${DATE}T06:00:00Z`),
      scheduledJobId: String(queued.job._id),
    });
    const prompts = installFakeLlm();
    await automationTick(new Date(`${DATE}T06:10:00Z`));
    expect((await AutomationJob.findById(recovered._id))?.status).toBe("queued");
    await processAutomationJob(String(recovered._id));
    expect((await AutomationJob.findById(recovered._id))?.status).toBe("completed");
    expect(prompts).toHaveLength(0);
    expect(await ContentDraft.countDocuments({ clientId })).toBe(1);
    expect(await ContentDraft.exists({ _id: draft._id })).toBeTruthy();
  });

  it("stops automated model calls when the daily budget is exhausted", async () => {
    await saveAutomationSettings({ dailyBudgetUsd: 0 });
    await addStories();
    const requests = newsletterLlm();
    await expect(withAutomation(() => prepareNewsletter(clientId, DATE))).rejects.toThrow(/spending limit/);
    expect(requests).toHaveLength(0);
  });

  it("rejects unknown newsletter citations and splits long Telegram messages", () => {
    const sources = [{
      title: "Source", url: "https://example.org/a", publisher: "Example", summary: "Summary",
      reliability: "official" as const, sourceKey: "example", cveIds: [], retrieved: true,
    }];
    expect(() => validateNewsletter({
      stories: [{ source: 2, title: "Bad", summary: "Bad", whyItMatters: "Bad" }],
    }, sources)).toThrow(/not provided/);
    const parts = splitTelegramMessage("word ".repeat(2000));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 3900)).toBe(true);
    expect(mongoose.isValidObjectId(clientId)).toBe(true);
  });

  it("keeps manual generation notifications unchanged", async () => {
    await addStories();
    installFakeLlm();
    const queued = await enqueueDailyWorkflow({ clientId, triggeredBy: "manual" });
    await runDailyWorkflow(String(queued.job._id));
    expect(sent.messages.length).toBeGreaterThan(0);
  });
});
