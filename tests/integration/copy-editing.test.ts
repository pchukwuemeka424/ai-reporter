import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { OPENROUTER_AGENT_MODELS, OPENROUTER_FALLBACK_RECOMMENDATION } from "@/lib/llm/recommendations";
import { loadStyleMemory } from "@/lib/content/style-memory";
import { loadClientProfile } from "@/lib/clients/scope";
import { ContentDraft } from "@/models/ContentDraft";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import { ensureDefaults, getModelForAgent, getSavedProvider, settingsPatchSchema, updateSettings } from "@/services/settings/settings.service";
import { runDailyContentGraph } from "@/workflows/daily-content/graph";
import { runRevisionGraph } from "@/workflows/content-revision/graph";
import type { ClientProfile } from "@/types";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";
import { GOOD_POST, installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";

vi.mock("@/lib/rag/retrieve", () => ({
  retrieveRelevantChunks: async () => [],
}));

beforeAll(async () => {
  await startTestDatabase();
  await ensureDefaults();
});
afterAll(stopTestDatabase);
afterEach(removeFakeLlm);

const EDITED = GOOD_POST.replace("A cloned voice turns a familiar caller into a business risk.", "Criminals can use a cloned voice to impersonate someone you trust.");

async function profileFor(name: string): Promise<ClientProfile> {
  const client = await createTestClient(name, { brandVoice: "professional-educational" });
  return loadClientProfile(String(client._id));
}

function generate(profile: ClientProfile) {
  return runDailyContentGraph({
    clientId: profile.clientId,
    profile,
    workflowRunId: String(new mongoose.Types.ObjectId()),
    topicId: String(new mongoose.Types.ObjectId()),
    topicTitle: "Verifying calls about payment changes",
    topicDescription: "Voice cloning and payment fraud.",
    pillarKey: "ai-attacker-tradecraft",
    evidence: [
      {
        ref: "S1",
        sourceTitle: "Voice cloning guidance",
        publisher: "Example",
        sourceUrl: "https://example.org/voice",
        extractedText: "Voice cloning is being used in payment fraud. Organisations should verify requests to change bank details using contact details they already hold.",
        reliability: "official",
        retrievalDate: new Date().toISOString(),
        claimsSupported: [],
      },
    ],
  });
}

function revise(profile: ClientProfile) {
  return runRevisionGraph({
    clientId: profile.clientId,
    profile,
    workflowRunId: String(new mongoose.Types.ObjectId()),
    topicTitle: "Verifying calls about payment changes",
    facts: ["Voice cloning is being used in payment fraud."],
    analysis: "Finance teams should verify payment changes.",
    angle: "Verify payment changes",
    question: "How does your team verify payment changes?",
    hook: "A familiar voice can be cloned.",
    exampleScenario: "Suppose a finance clerk receives a call.",
    sources: [],
    sourceUrls: [],
    evidenceText: "Voice cloning is being used in payment fraud.",
    instructions: "Make the opening clearer.",
  });
}

describe("copy editing and writing scores", () => {
  it("edits every generated post before reviewing it", async () => {
    const profile = await profileFor("Edited");
    const prompts = installFakeLlm({ edit: () => EDITED });
    const result = await generate(profile);

    expect(result.draft?.content).toBe(EDITED);
    expect(result.draft?.ready).toBe(true);
    expect(result.draft?.quality?.writingScore).toBe(9);
    expect(prompts.filter((prompt) => prompt.includes('"editedContent"'))).toHaveLength(1);
    const reviews = prompts.filter((prompt) => prompt.includes("Score the draft from 0 to 100"));
    expect(reviews).toHaveLength(1);
    for (const review of reviews) {
      expect(review).toContain(EDITED);
      expect(review).toContain("Verifying calls about payment changes");
      expect(review).toContain("experienced technology and cybersecurity consultant");
    }
  });

  it("holds back posts below 8 and revises them", async () => {
    const profile = await profileFor("Low score");
    const prompts = installFakeLlm({ writingScore: () => 7 });
    const result = await generate(profile);
    expect(result.draft?.ready).toBe(false);
    expect(result.revisionAttempt).toBeGreaterThan(0);
    expect(prompts.filter((prompt) => prompt.includes('"editedContent"')).length).toBe(3);
  });

  it("holds back posts with grammar errors even when the model gives a high score", async () => {
    const profile = await profileFor("Grammar");
    installFakeLlm({
      writingScore: () => 9,
      grammarIssues: () => ['"proof of your colleague" should be "proof of your colleague\'s identity".'],
    });
    const result = await revise(profile);
    expect(result.ready).toBe(false);
    expect(result.quality?.writingScore).toBe(7);
    expect(result.notes).toContain("Grammar:");
  });

  it("edits manual revisions and accepts a writing score of 8", async () => {
    const profile = await profileFor("Revision");
    installFakeLlm({ edit: () => EDITED, writingScore: () => 8 });
    const result = await revise(profile);
    expect(result.content).toBe(EDITED);
    expect(result.quality?.writingScore).toBe(8);
    expect(result.ready).toBe(true);
  });

  it("uses only the same client's feedback and approved posts", async () => {
    const profile = await profileFor("Memory");
    const other = await profileFor("Other memory");
    for (const [owner, text] of [
      [profile, "Own approved writing sample."],
      [other, "Another client's private writing sample."],
    ] as const) {
      const draft = await ContentDraft.create({
        clientId: owner.clientId,
        topicId: new mongoose.Types.ObjectId(),
        editorialVersion: 2,
        fullContent: text,
        status: "approved",
      });
      await EditorialFeedback.create({
        clientId: owner.clientId,
        draftId: draft._id,
        originalContent: "Original",
        revisedContent: text,
        revisionInstructions: `Feedback for ${owner.name}`,
        status: "completed",
      });
    }
    await ContentDraft.create({
      clientId: profile.clientId,
      topicId: new mongoose.Types.ObjectId(),
      scheduledDate: "2025-01-01",
      fullContent: "Legacy reporter sample.",
      status: "approved",
    });
    const memory = await loadStyleMemory(profile.clientId);
    expect(memory).not.toContain("Legacy reporter sample.");
    expect(memory).toContain("Own approved writing sample.");
    expect(memory).toContain("Feedback for Memory");
    expect(memory).not.toContain("Another client's private writing sample.");
    expect(memory).not.toContain("Feedback for Other memory");
  });

  it("saves the recommended OpenRouter model for every agent", async () => {
    await updateSettings(
      settingsPatchSchema.parse({
        llm: {
          defaultProvider: "openrouter",
          agentModels: OPENROUTER_AGENT_MODELS,
          fallbackModel: OPENROUTER_FALLBACK_RECOMMENDATION.model,
        },
      }),
    );
    expect(await getSavedProvider()).toBe("openrouter");
    for (const [agent, model] of Object.entries(OPENROUTER_AGENT_MODELS)) {
      expect(await getModelForAgent(agent as keyof typeof OPENROUTER_AGENT_MODELS, "writing")).toBe(model);
    }
  });
});
