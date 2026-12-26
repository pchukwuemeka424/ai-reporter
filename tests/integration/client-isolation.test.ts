import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ContentDraft } from "@/models/ContentDraft";
import { KnowledgeDocument } from "@/models/KnowledgeDocument";
import { Topic } from "@/models/Topic";
import { listDrafts, getDraftForClient } from "@/services/content/content.service";
import { clientInputSchema } from "@/services/clients/client.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";

beforeAll(startTestDatabase);
afterAll(stopTestDatabase);

describe("client isolation", () => {
  it("does not return another client's drafts, topics or documents", async () => {
    const alpha = await createTestClient("Alpha");
    const beta = await createTestClient("Beta");
    const topic = await Topic.create({
      clientId: beta._id,
      title: "Beta only",
      slug: "beta-only",
      description: "Beta only",
      pillarKey: "cybersecurity-vulnerabilities",
    });
    const draft = await ContentDraft.create({
      clientId: beta._id,
      topicId: topic._id,
      platform: "linkedin",
      fullContent: "Beta draft",
      status: "pending_approval",
    });
    await KnowledgeDocument.create({
      clientId: beta._id,
      title: "Beta guide",
      documentType: "txt",
      contentHash: "same-hash",
    });

    const listed = await listDrafts({ clientId: String(alpha._id) });
    expect(listed.items).toHaveLength(0);
    await expect(getDraftForClient(String(alpha._id), String(draft._id))).rejects.toThrow(/not found/i);
    expect(await Topic.countDocuments({ clientId: alpha._id })).toBe(0);
    expect(await KnowledgeDocument.countDocuments({ clientId: alpha._id })).toBe(0);

    await KnowledgeDocument.create({
      clientId: alpha._id,
      title: "Alpha guide",
      documentType: "txt",
      contentHash: "same-hash",
    });
    expect(await KnowledgeDocument.countDocuments({ contentHash: "same-hash" })).toBe(2);
  });

  it("rejects an unknown timezone on a client", () => {
    expect(clientInputSchema.safeParse({ name: "A", timezone: "Mars/Base" }).success).toBe(false);
  });
});
