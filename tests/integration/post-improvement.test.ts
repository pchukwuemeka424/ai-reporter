import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ContentDraft } from "@/models/ContentDraft";
import { Topic } from "@/models/Topic";
import { applyApprovalDecision } from "@/services/approvals/approval.service";
import { editDraftText } from "@/services/content/content.service";
import { getImprovement, requestImprovement, runImprovement } from "@/services/content/improvement.service";
import { listPostScores } from "@/services/content/scoring.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";
import { GOOD_POST, installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";

vi.mock("@/services/topics/evidence.service", () => ({
  loadTopicEvidence: async () => [],
  evidenceFromChunks: () => [],
}));

beforeAll(startTestDatabase);
afterAll(stopTestDatabase);
afterEach(removeFakeLlm);

const ORIGINAL = GOOD_POST.replace("A cloned voice is now a business risk.", "Your colleague's voice is no longer proof of your colleague.");

async function setup(overrides: Record<string, unknown> = {}) {
  const client = await createTestClient("Improve");
  const clientId = String(client._id);
  const topic = await Topic.create({
    clientId,
    title: "Verifying payment requests",
    slug: crypto.randomUUID(),
    description: "Voice cloning and payment fraud.",
    pillarKey: "ai-attacker-tradecraft",
    confirmedFacts: ["Voice cloning is being used in payment fraud."],
  });
  const draft = await ContentDraft.create({
    clientId,
    topicId: topic._id,
    platform: "linkedin",
    fullContent: ORIGINAL,
    status: "pending_approval",
    factCheckPassed: true,
    safetyPassed: true,
    qualityScores: { total: 84, writingScore: 6, grammarIssues: [] },
    scoring: { notes: "Rewrite the unclear opening sentence." },
    ...overrides,
  });
  return { clientId, draftId: String(draft._id), draft };
}

async function improve(clientId: string, draftId: string) {
  const { id } = await requestImprovement(clientId, draftId);
  await runImprovement(clientId, draftId, id);
  return getImprovement(clientId, draftId);
}

describe("improving a saved post", () => {
  it("uses reviewer feedback and saves a better version for approval", async () => {
    const { clientId, draftId } = await setup();
    const prompts = installFakeLlm();
    const result = await improve(clientId, draftId);

    expect(result.status).toBe("completed");
    expect(prompts.some((prompt) => prompt.includes("Rewrite the unclear opening sentence."))).toBe(true);
    const improved = await ContentDraft.findById(result.resultDraftId).lean();
    expect(improved?.fullContent).toBe(GOOD_POST);
    expect(improved?.status).toBe("pending_approval");
    expect(improved?.qualityScores?.writingScore).toBe(9);
    expect(improved?.revisionNumber).toBe(2);
    expect(improved?.improvementFrom?.writingScore).toBe(6);

    const original = await ContentDraft.findById(draftId).lean();
    expect(original?.fullContent).toBe(ORIGINAL);
    expect(original?.status).toBe("revision_requested");
    const list = await listPostScores({ clientId });
    expect(list.items.find((item) => item.id === draftId)?.improvement.canImprove).toBe(false);
    expect(list.items.find((item) => item.id === result.resultDraftId)?.improvement.canImprove).toBe(true);
  });

  it("scores an unscored post first and retries a weak revision", async () => {
    const { clientId, draftId } = await setup({ qualityScores: { total: 80 }, scoring: undefined });
    let reviews = 0;
    installFakeLlm({
      writingScore: () => {
        reviews += 1;
        return reviews <= 2 ? 6 : 9;
      },
    });
    const result = await improve(clientId, draftId);
    expect(reviews).toBe(3);
    expect(result.status).toBe("completed");
  });

  it("keeps the original post when revisions fail their checks", async () => {
    const { clientId, draftId } = await setup({ status: "approved", approvedContentHash: "hash" });
    installFakeLlm({ factCheckPasses: () => false });
    const result = await improve(clientId, draftId);
    expect(result.status).toBe("failed");
    expect(await ContentDraft.countDocuments({ clientId })).toBe(1);
    const original = await ContentDraft.findById(draftId).lean();
    expect(original?.status).toBe("approved");
    expect(original?.approvedContentHash).toBe("hash");
    expect(result.canImprove).toBe(true);
  });

  it("prevents duplicate improvements, conflicting edits, and access by another client", async () => {
    const { clientId, draftId } = await setup();
    const other = await createTestClient("Other improve");
    await expect(requestImprovement(String(other._id), draftId)).rejects.toThrow("Post not found");
    await requestImprovement(clientId, draftId);
    await expect(requestImprovement(clientId, draftId)).rejects.toThrow("already being improved");
    await expect(editDraftText({ clientId, draftId, fullContent: GOOD_POST })).rejects.toThrow("being improved");
    await expect(applyApprovalDecision({ clientId, draftId, decision: "approve" })).rejects.toThrow("being improved");
  });

  it("does not change published posts", async () => {
    const { clientId, draftId } = await setup({ status: "published" });
    await expect(requestImprovement(clientId, draftId)).rejects.toThrow("cannot be improved");
  });

  it("replaces an approved post with a version that needs approval", async () => {
    const { clientId, draftId } = await setup({ status: "approved", approvedContentHash: "hash" });
    installFakeLlm();
    const result = await improve(clientId, draftId);
    expect(result.status).toBe("completed");
    const original = await ContentDraft.findById(draftId).lean();
    expect(original?.approvedContentHash).toBeUndefined();
    expect((await ContentDraft.findById(result.resultDraftId).lean())?.status).toBe("pending_approval");
  });
});
