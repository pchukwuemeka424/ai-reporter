import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { setPublishAdapter } from "@/lib/publishing/adapters";
import { encryptSecret } from "@/lib/security/encryption";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { ResearchSource } from "@/models/ResearchSource";
import { SocialAccount } from "@/models/SocialAccount";
import { Topic } from "@/models/Topic";
import { applyApprovalDecision } from "@/services/approvals/approval.service";
import { generateDraftsForTopic, getDraftForClient, listDrafts } from "@/services/content/content.service";
import { publishDuePublication } from "@/services/publishing/publish.service";
import { ensureDefaults } from "@/services/settings/settings.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";
import { installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";

beforeAll(async () => {
  await startTestDatabase();
  await ensureDefaults();
});
afterAll(stopTestDatabase);
afterEach(() => {
  removeFakeLlm();
  setPublishAdapter(null);
});

const slots = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, time: "10:00" }));

async function seedStory(name: string) {
  return ResearchSource.create({
    url: `https://example.org/${name}`,
    canonicalUrl: `https://example.org/${name}`,
    publisher: "Example",
    title: name,
    retrievedAt: new Date(),
    lastSeenAt: new Date(),
    extractedContent: `Verified details for ${name}. `.repeat(30),
    contentHash: name,
    verificationStatus: "unverified",
    reliability: "official",
  });
}

describe("two clients from research to mocked publish", () => {
  it("keeps each client's drafts and posts separate", async () => {
    installFakeLlm();
    const alpha = await createTestClient("Flow Alpha", { postingSlots: slots, platforms: ["linkedin"] });
    const beta = await createTestClient("Flow Beta", { postingSlots: slots, platforms: ["linkedin"] });
    const alphaSource = await seedStory("alpha-story");
    const betaSource = await seedStory("beta-story");

    const alphaTopic = await Topic.create({
      clientId: alpha._id,
      title: "Alpha story",
      slug: "alpha-story",
      description: "Alpha story",
      pillarKey: "cybersecurity-vulnerabilities",
      sourceIds: [alphaSource._id],
    });
    const betaTopic = await Topic.create({
      clientId: beta._id,
      title: "Beta story",
      slug: "beta-story",
      description: "Beta story",
      pillarKey: "cybersecurity-vulnerabilities",
      sourceIds: [betaSource._id],
    });

    const alphaDrafts = await generateDraftsForTopic(String(alpha._id), String(alphaTopic._id), "0123456789abcdef01234567");
    const betaDrafts = await generateDraftsForTopic(String(beta._id), String(betaTopic._id), "0123456789abcdef01234568");
    expect(alphaDrafts.drafts[0]?.status).toBe("pending_approval");
    expect(betaDrafts.drafts[0]?.status).toBe("pending_approval");
    expect((await listDrafts({ clientId: String(alpha._id) })).items).toHaveLength(1);
    await expect(getDraftForClient(String(alpha._id), String(betaDrafts.drafts[0]!._id))).rejects.toThrow(/not found/i);

    for (const [client, draft] of [
      [alpha, alphaDrafts.drafts[0]!],
      [beta, betaDrafts.drafts[0]!],
    ] as const) {
      await SocialAccount.create({
        clientId: client._id,
        platform: "linkedin",
        pageId: String(client._id).slice(-6),
        pageName: client.name,
        encryptedAccessToken: encryptSecret(`token-${client.name}`),
      });
      await applyApprovalDecision({
        draftId: String(draft._id),
        clientId: String(client._id),
        decision: "approve",
      });
    }

    const posted: string[] = [];
    setPublishAdapter(async (request) => {
      posted.push(request.accessToken);
      return { externalPostId: request.pageId, externalUrl: `https://example.org/posts/${request.pageId}` };
    });

    for (const client of [alpha, beta]) {
      const publication = await Publication.findOne({ clientId: client._id, status: "scheduled" });
      expect(publication).toBeTruthy();
      publication!.scheduledFor = new Date(Date.now() - 60_000);
      await publication!.save();
      await publishDuePublication(String(publication!._id));
    }

    expect(posted.sort()).toEqual(["token-Flow Alpha", "token-Flow Beta"].sort());
    expect(await ContentDraft.countDocuments({ clientId: alpha._id, status: "published" })).toBe(1);
    expect(await ContentDraft.countDocuments({ clientId: beta._id, status: "published" })).toBe(1);
    expect(await Publication.countDocuments({ clientId: alpha._id, status: "published" })).toBe(1);
    expect(await Publication.findOne({ clientId: alpha._id }).then((item) => String(item?.draftId))).toBe(
      String(alphaDrafts.drafts[0]!._id),
    );
  });
});
