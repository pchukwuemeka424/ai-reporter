import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PRE_VIBE_PILLAR_KEYS, VIBE_PILLAR_KEY } from "@/config/defaults";
import { Client } from "@/models/Client";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentPillar } from "@/models/ContentPillar";
import { IngestionRun } from "@/models/IngestionRun";
import { ResearchSource } from "@/models/ResearchSource";
import { ScheduledJob } from "@/models/ScheduledJob";
import { SystemSettings } from "@/models/SystemSettings";
import { Topic } from "@/models/Topic";
import { reviseDraft } from "@/services/content/content.service";
import { ensureDefaults } from "@/services/settings/settings.service";
import { createTopicIdeas, latestTopicIdeas } from "@/services/topics/ideas.service";
import { enqueueDailyWorkflow, enqueueTopicWorkflow, runDailyWorkflow, topicJobStatus } from "@/workflows/daily-content/run";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";
import { DISTINCT_POSTS, GOOD_POST, installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";

const locks = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/queue/locks", () => ({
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
}));
vi.mock("@/lib/queue/heartbeat", () => ({ readWorkerHeartbeat: async () => null }));
// No test may reach the network, so the knowledge base search always fails here.
vi.mock("@/lib/rag/retrieve", () => ({
  retrieveRelevantChunks: async () => {
    throw new Error("embeddings unavailable");
  },
}));

const DAY = 24 * 60 * 60 * 1000;

beforeAll(async () => {
  await startTestDatabase();
  await ensureDefaults();
  await IngestionRun.create({ date: new Date().toISOString().slice(0, 10), status: "completed", startedAt: new Date() });
});
afterAll(stopTestDatabase);
afterEach(async () => {
  removeFakeLlm();
  await ResearchSource.deleteMany({});
});

function story(title: string, daysOld = 0) {
  return ResearchSource.create({
    url: `https://example.org/${title.replace(/\W+/g, "-")}`,
    publisher: "Example",
    title,
    retrievedAt: new Date(),
    lastSeenAt: new Date(Date.now() - daysOld * DAY),
    publishedAt: new Date(Date.now() - daysOld * DAY),
    extractedContent: `${title}. AI security risk for businesses explained in detail. `.repeat(10),
    contentHash: title,
    reliability: "official",
  });
}

async function ideasFor(clientId: string) {
  return createTopicIdeas(clientId, { topic: "AI-built shop websites leaking customer orders", country: "Ireland" });
}

describe("topic ideas", () => {
  it("saves scored ideas, best first, without filling the topic queue", async () => {
    installFakeLlm();
    const client = await createTestClient("Ideas");
    const clientId = String(client._id);
    const ideas = await ideasFor(clientId);

    expect(ideas.map((idea) => idea.ideaScores?.total)).toEqual([90, 75, 60, 55, 40]);
    expect(ideas.every((idea) => idea.status === "suggested" && idea.country === "Ireland")).toBe(true);
    expect(ideas.some((idea) => idea.metadata?.scheduledOnCalendar)).toBe(false);
    expect((await latestTopicIdeas(clientId)).map((idea) => idea.title)).toEqual(ideas.map((idea) => idea.title));
  });
});

describe("chosen topic run", () => {
  it("drafts only the chosen topic, from a story older than the daily window, and keeps its hook on revision", async () => {
    const client = await createTestClient("Chosen");
    const clientId = String(client._id);
    const source = await story("AI-built shop leaked customer orders", 60);
    const prompts = installFakeLlm({ post: () => `Your new website works. So does the back door. ${GOOD_POST.replace("business risk.", "business risk \u2014 for everyone.")}` });
    const [, second] = await ideasFor(clientId);

    const queued = await enqueueTopicWorkflow({ clientId, topicId: String(second._id) });
    expect((await topicJobStatus(clientId, String(second._id))).workerOffline).toBe(true);
    const again = await enqueueTopicWorkflow({ clientId, topicId: String(second._id) });
    expect(again.duplicate).toBe(true);
    expect(String(again.job._id)).toBe(String(queued.job._id));

    await runDailyWorkflow(String(queued.job._id));
    const drafts = await ContentDraft.find({ clientId });
    expect(drafts).toHaveLength(1);
    expect(drafts.every((draft) => String(draft.topicId) === String(second._id))).toBe(true);
    expect(drafts.every((draft) => draft.status === "pending_approval" && !draft.fullContent.includes("\u2014"))).toBe(true);
    expect(drafts[0].sourceReferences[0].url).toBe(source.url);
    expect((await topicJobStatus(clientId, String(second._id))).status).toBe("completed");
    expect(await Topic.countDocuments({ clientId, status: "suggested" })).toBe(4);
    await expect(enqueueTopicWorkflow({ clientId, topicId: String(second._id) })).rejects.toThrow(/already exist/i);

    const topic = await Topic.findById(second._id);
    expect(topic.exampleScenario).toContain("callback");
    const prompts2 = installFakeLlm({ post: () => DISTINCT_POSTS[1] });
    await reviseDraft({ clientId, draftId: String(drafts[0]._id), instructions: "Shorter", workflowRunId: String(drafts[0].workflowRunId) });
    expect(prompts.length).toBeGreaterThan(0);
    const writerPrompt = prompts2.find((prompt) => prompt.includes('"hashtags"'));
    expect(writerPrompt).toContain(second.hook);
    expect(topic.hook).toBe(second.hook);
    expect(writerPrompt).toContain(topic.exampleScenario);
    expect(writerPrompt).not.toContain("Country or region");
    // The editor chose Ireland for this topic.
    expect(writerPrompt).toContain("may refer to Ireland");
  });

  it("reports missing evidence, writes nothing, and can be tried again", async () => {
    installFakeLlm();
    const client = await createTestClient("No evidence");
    const clientId = String(client._id);
    const [first] = await ideasFor(clientId);
    const queued = await enqueueTopicWorkflow({ clientId, topicId: String(first._id) });
    await runDailyWorkflow(String(queued.job._id));

    expect(await topicJobStatus(clientId, String(first._id))).toMatchObject({ status: "failed", needsSource: true });
    expect(await ContentDraft.countDocuments({ clientId })).toBe(0);
    expect(await Topic.countDocuments({ clientId, status: { $in: ["selected", "drafted"] } })).toBe(0);

    await story("AI-built shop leaked customer orders again");
    const retry = await enqueueTopicWorkflow({ clientId, topicId: String(first._id) });
    expect(retry.duplicate).toBe(false);
    await runDailyWorkflow(String(retry.job._id));
    expect((await topicJobStatus(clientId, String(first._id))).status).toBe("completed");
  });

  it("takes the next free date alongside a daily run without either replacing the other", async () => {
    installFakeLlm();
    const client = await createTestClient("Both", { platforms: ["linkedin"] });
    const clientId = String(client._id);
    await story("AI-built shop leaked customer orders");
    await story("Cloned voice payment fraud hits finance teams");
    const [first] = await ideasFor(clientId);

    const chosen = await enqueueTopicWorkflow({ clientId, topicId: String(first._id) });
    const daily = await enqueueDailyWorkflow({ clientId, triggeredBy: "manual" });
    expect(daily.duplicate).toBe(false);
    expect(daily.executionDate > chosen.executionDate).toBe(true);
    expect((await ScheduledJob.findById(chosen.job._id))?.status).toBe("queued");

    await Promise.all([runDailyWorkflow(String(chosen.job._id)), runDailyWorkflow(String(daily.job._id))]);
    const jobs = await ScheduledJob.find({ clientId });
    expect(jobs.map((job) => job.status)).toEqual(["completed", "completed"]);
    expect(await ContentDraft.countDocuments({ clientId })).toBe(2);
  });

  it("does not let another client generate or read the topic", async () => {
    installFakeLlm();
    const owner = await createTestClient("Owner");
    const other = await createTestClient("Other");
    const [first] = await ideasFor(String(owner._id));
    const attempt = { clientId: String(other._id), topicId: String(first._id) };
    await expect(enqueueTopicWorkflow(attempt)).rejects.toThrow(/not found/i);
    await expect(topicJobStatus(attempt.clientId, attempt.topicId)).rejects.toThrow(/not found/i);
    expect(await latestTopicIdeas(String(other._id))).toHaveLength(0);
  });
});

describe("vibe coding pillar rollout", () => {
  it("adds the pillar once and respects later choices", async () => {
    await SystemSettings.updateOne({ key: "default" }, { $set: { appliedRollouts: [] } });
    const full = await createTestClient("Full", { pillarKeys: PRE_VIBE_PILLAR_KEYS });
    const partial = await createTestClient("Partial", { pillarKeys: PRE_VIBE_PILLAR_KEYS.slice(0, 2) });
    await ensureDefaults();
    expect((await Client.findById(full._id))?.pillarKeys).toContain(VIBE_PILLAR_KEY);
    expect((await Client.findById(partial._id))?.pillarKeys).not.toContain(VIBE_PILLAR_KEY);

    await Client.updateOne({ _id: full._id }, { $pull: { pillarKeys: VIBE_PILLAR_KEY } });
    await ContentPillar.updateOne({ key: VIBE_PILLAR_KEY }, { $set: { enabled: false } });
    await ensureDefaults();
    expect((await Client.findById(full._id))?.pillarKeys).not.toContain(VIBE_PILLAR_KEY);
    expect((await ContentPillar.findOne({ key: VIBE_PILLAR_KEY }))?.enabled).toBe(false);
  });
});
