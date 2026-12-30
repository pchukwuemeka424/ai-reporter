import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { setLlmCompleteOverride } from "@/lib/llm/client";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { editDraftText } from "@/services/content/content.service";
import { listPostScores, processScoring, requestScoring, scoreDraft } from "@/services/content/scoring.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient, nextFixtureDate } from "../helpers/client";
import { DISTINCT_POSTS, GOOD_POST, installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";

beforeAll(startTestDatabase);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await ContentDraft.deleteMany({});
  await Topic.deleteMany({});
});
afterEach(removeFakeLlm);

async function createPost(clientId: string, overrides: Record<string, unknown> = {}) {
  const topic = await Topic.create({
    clientId,
    title: "Verifying payment requests",
    slug: crypto.randomUUID(),
    description: "Voice cloning and payment fraud.",
    pillarKey: "ai-attacker-tradecraft",
    confirmedFacts: ["Voice cloning is being used in payment fraud."],
  });
  return ContentDraft.create({
    clientId,
    topicId: topic._id,
    platform: "linkedin",
    scheduledDate: nextFixtureDate(),
    fullContent: GOOD_POST,
    status: "approved",
    factCheckPassed: true,
    safetyPassed: true,
    approvedContentHash: "approved-hash",
    qualityScores: { total: 84 },
    ...overrides,
  });
}

describe("scoring saved posts", () => {
  it("scores every post without changing its content or approval", async () => {
    const clientId = String((await createTestClient("All posts"))._id);
    const otherId = String((await createTestClient("Other posts"))._id);
    const approved = await createPost(clientId);
    const rejected = await createPost(clientId, { platform: "facebook", status: "rejected", fullContent: DISTINCT_POSTS[1] });
    const other = await createPost(otherId);
    const prompts = installFakeLlm({ writingScore: (prompt) => (prompt.includes("Backups that nobody") ? 6 : 9) });

    expect(await requestScoring(clientId, { mode: "unscored" })).toEqual({ queued: 2 });
    expect(await processScoring({ clientId, requestedOnly: true })).toEqual({ scored: 2, skipped: 0, failed: 0 });
    expect(prompts).toHaveLength(2);

    const saved = await ContentDraft.findById(approved._id).lean();
    expect(saved?.qualityScores?.writingScore).toBe(9);
    expect(saved?.status).toBe("approved");
    expect(saved?.approvedContentHash).toBe("approved-hash");
    expect(saved?.fullContent).toBe(GOOD_POST);
    expect((await ContentDraft.findById(rejected._id).lean())?.qualityScores?.writingScore).toBe(6);
    expect((await ContentDraft.findById(other._id).lean())?.qualityScores?.writingScore).toBeUndefined();

    const list = await listPostScores({ clientId, sort: "lowest" });
    expect(list.summary).toMatchObject({ total: 2, scored: 2, unscored: 0, passed: 1, needsImprovement: 1, average: 7.5 });
    expect(list.items.map((item) => item.id)).toEqual([String(rejected._id), String(approved._id)]);
    expect((await listPostScores({ clientId, platform: "facebook" })).total).toBe(1);
    expect((await listPostScores({ clientId, filter: "passed" })).total).toBe(1);

    expect(await requestScoring(clientId, { mode: "unscored" })).toEqual({ queued: 0 });
    await expect(requestScoring(clientId, { mode: "single", draftId: String(other._id) })).rejects.toThrow("Post not found");
    await expect(requestScoring(clientId, { mode: "single", draftId: String(new mongoose.Types.ObjectId()) })).rejects.toThrow(
      "Post not found",
    );
  });

  it("automatically scores older posts and rescores edited posts", async () => {
    const clientId = String((await createTestClient("Automatic"))._id);
    const post = await createPost(clientId);
    installFakeLlm({ writingScore: () => 9 });
    expect((await processScoring({ automatic: true })).scored).toBe(1);
    expect((await processScoring({ automatic: true })).scored).toBe(0);

    await editDraftText({ clientId, draftId: String(post._id), fullContent: `${GOOD_POST} Please check the request again.` });
    const edited = await listPostScores({ clientId });
    expect(edited.items[0].outdated).toBe(true);
    expect(edited.summary.unscored).toBe(1);
    expect((await processScoring({ automatic: true })).scored).toBe(0);

    await ContentDraft.updateOne({ _id: post._id }, { $set: { "scoring.editedAt": new Date(Date.now() - 60_000) } });
    installFakeLlm({ writingScore: () => 7 });
    expect((await processScoring({ automatic: true })).scored).toBe(1);
    const rescored = await listPostScores({ clientId });
    expect(rescored.items[0].outdated).toBe(false);
    expect(rescored.items[0].qualityScores?.writingScore).toBe(7);
  });

  it("does not score the same post twice at the same time", async () => {
    const clientId = String((await createTestClient("Concurrent"))._id);
    const post = await createPost(clientId);
    const prompts = installFakeLlm();
    const results = await Promise.all([scoreDraft(clientId, String(post._id)), scoreDraft(clientId, String(post._id))]);
    expect(results.sort()).toEqual(["scored", "skipped"]);
    expect(prompts).toHaveLength(1);
  });

  it("discards a score when the post changes during scoring", async () => {
    const clientId = String((await createTestClient("Changed"))._id);
    const post = await createPost(clientId);
    setLlmCompleteOverride(async () => {
      await editDraftText({ clientId, draftId: String(post._id), fullContent: `${GOOD_POST} This sentence was added later.` });
      return {
        text: JSON.stringify({
          factualAccuracy: 90,
          depth: 90,
          timeliness: 90,
          engagement: 90,
          originality: 90,
          clarity: 90,
          sourceQuality: 90,
          writingScore: 9,
          grammarIssues: [],
          writingIssues: [],
          notes: "",
        }),
        provider: "openrouter",
        model: "fake",
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        latencyMs: 1,
      };
    });
    expect(await scoreDraft(clientId, String(post._id))).toBe("skipped");
    const saved = await ContentDraft.findById(post._id).lean();
    expect(saved?.qualityScores?.writingScore).toBeUndefined();
    expect(saved?.scoring?.outdated).toBe(true);
    expect(saved?.scoring?.lockId).toBeUndefined();

    installFakeLlm({ writingScore: () => 8 });
    expect(await scoreDraft(clientId, String(post._id))).toBe("scored");
  });

  it("keeps previous scores after failures and stops repeated automatic attempts", async () => {
    const clientId = String((await createTestClient("Failure"))._id);
    const post = await createPost(clientId);
    setLlmCompleteOverride(async () => {
      throw new Error("Provider unavailable");
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      await ContentDraft.updateOne({ _id: post._id }, { $unset: { "scoring.retryAfter": "" } });
      expect((await processScoring({ automatic: true })).failed).toBe(1);
    }
    await ContentDraft.updateOne({ _id: post._id }, { $unset: { "scoring.retryAfter": "" } });
    expect((await processScoring({ automatic: true })).failed).toBe(0);
    const saved = await ContentDraft.findById(post._id).lean();
    expect(saved?.qualityScores?.total).toBe(84);
    expect(saved?.scoring?.error).toBeTruthy();

    installFakeLlm();
    await requestScoring(clientId, { mode: "single", draftId: String(post._id) });
    expect((await processScoring({ clientId, requestedOnly: true })).scored).toBe(1);
  });
});
