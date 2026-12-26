import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { setPublishAdapter } from "@/lib/publishing/adapters";
import { PublishUnclearError } from "@/lib/publishing/types";
import { encryptSecret } from "@/lib/security/encryption";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { SocialAccount } from "@/models/SocialAccount";
import { SystemSettings } from "@/models/SystemSettings";
import { applyApprovalDecision, markManuallyPublished } from "@/services/approvals/approval.service";
import { ensureDefaults } from "@/services/settings/settings.service";
import { publishDuePublication, scheduleApprovedDraft } from "@/services/publishing/publish.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";

beforeAll(async () => {
  await startTestDatabase();
  await ensureDefaults();
});
afterAll(stopTestDatabase);
afterEach(async () => {
  setPublishAdapter(null);
  await SystemSettings.updateOne({ key: "default" }, { $set: { publishingPaused: false } });
});

const slots = [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => [
  { weekday, time: "09:00", platform: "linkedin" },
  { weekday, time: "15:00", platform: "linkedin" },
]);

async function readyClient(name: string) {
  const client = await createTestClient(name, { postingSlots: slots, timezone: "Europe/London" });
  await SocialAccount.create({
    clientId: client._id,
    platform: "linkedin",
    pageId: "123",
    pageName: "Test page",
    encryptedAccessToken: encryptSecret("page-token"),
  });
  return client;
}

async function pendingDraft(clientId: unknown, text: string) {
  return ContentDraft.create({
    clientId,
    topicId: new mongoose.Types.ObjectId(),
    platform: "linkedin",
    fullContent: text,
    status: "pending_approval",
    factCheckPassed: true,
    safetyPassed: true,
    revisionNumber: 1,
  });
}

async function duePublication(draftId: unknown, clientId: unknown, hash: string) {
  return Publication.create({
    clientId,
    draftId,
    platform: "linkedin",
    scheduledFor: new Date(Date.now() - 60_000),
    status: "scheduled",
    method: "api",
    contentHash: hash,
  });
}

describe("publishing safeguards", () => {
  it("does not schedule or post an unapproved draft", async () => {
    const client = await readyClient("Unapproved");
    const draft = await pendingDraft(client._id, "Still waiting for a person");
    await scheduleApprovedDraft(String(draft._id), String(client._id));
    expect(await Publication.findOne({ draftId: draft._id })).toBeNull();

    const hash = hashPostText(composePostText(draft));
    const publication = await duePublication(draft._id, client._id, hash);
    let calls = 0;
    setPublishAdapter(async () => {
      calls += 1;
      return { externalPostId: "x", externalUrl: "https://example.com/x" };
    });
    await publishDuePublication(String(publication._id));
    expect(calls).toBe(0);
    const updated = await Publication.findById(publication._id);
    expect(updated?.status).toBe("needs_attention");
  });

  it("refuses to post text that changed after approval", async () => {
    const client = await readyClient("Edited");
    const draft = await pendingDraft(client._id, "Original approved text");
    await applyApprovalDecision({
      draftId: String(draft._id),
      clientId: String(client._id),
      decision: "approve",
    });
    const approved = await ContentDraft.findById(draft._id);
    expect(approved?.approvedContentHash).toBe(hashPostText("Original approved text"));
    approved!.fullContent = "Someone changed this after approval";
    await approved!.save();

    const publication = await Publication.findOne({ draftId: draft._id });
    expect(publication?.status).toBe("scheduled");
    publication!.scheduledFor = new Date(Date.now() - 60_000);
    await publication!.save();

    let calls = 0;
    setPublishAdapter(async () => {
      calls += 1;
      return { externalPostId: "x", externalUrl: "https://example.com/x" };
    });
    await publishDuePublication(String(publication!._id));
    expect(calls).toBe(0);
    expect((await Publication.findById(publication!._id))?.status).toBe("needs_attention");
  });

  it("posts an approved draft once through the mocked adapter", async () => {
    const client = await readyClient("Once");
    const draft = await pendingDraft(client._id, "Approved and ready");
    await applyApprovalDecision({
      draftId: String(draft._id),
      clientId: String(client._id),
      decision: "approve",
    });
    const publication = await Publication.findOne({ draftId: draft._id });
    expect(publication).toBeTruthy();
    publication!.scheduledFor = new Date(Date.now() - 60_000);
    await publication!.save();

    const sent: string[] = [];
    setPublishAdapter(async (request) => {
      sent.push(request.text);
      expect(request.accessToken).toBe("page-token");
      return { externalPostId: "urn:li:share:1", externalUrl: "https://www.linkedin.com/feed/update/urn:li:share:1/" };
    });

    await publishDuePublication(String(publication!._id));
    await publishDuePublication(String(publication!._id));
    expect(sent).toEqual(["Approved and ready"]);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("published");
    expect((await Publication.findById(publication!._id))?.status).toBe("published");

    await scheduleApprovedDraft(String(draft._id), String(client._id));
    expect(await Publication.countDocuments({ draftId: draft._id })).toBe(1);
  });

  it("flags an unclear result instead of retrying", async () => {
    const client = await readyClient("Unclear");
    const draft = await pendingDraft(client._id, "Timeout case");
    await applyApprovalDecision({
      draftId: String(draft._id),
      clientId: String(client._id),
      decision: "approve",
    });
    const publication = await Publication.findOne({ draftId: draft._id });
    publication!.scheduledFor = new Date(Date.now() - 60_000);
    await publication!.save();

    let calls = 0;
    setPublishAdapter(async () => {
      calls += 1;
      throw new PublishUnclearError("Timed out");
    });
    await publishDuePublication(String(publication!._id));
    await publishDuePublication(String(publication!._id));
    expect(calls).toBe(1);
    expect((await Publication.findById(publication!._id))?.status).toBe("needs_attention");
    expect((await ContentDraft.findById(draft._id))?.status).toBe("approved");
  });

  it("keeps manual publishing as the fallback and blocks a later automatic post", async () => {
    const client = await createTestClient("Manual", { postingSlots: slots });
    const draft = await pendingDraft(client._id, "Copy this out");
    await applyApprovalDecision({
      draftId: String(draft._id),
      clientId: String(client._id),
      decision: "approve",
    });
    expect(await Publication.findOne({ draftId: draft._id })).toBeNull();

    await markManuallyPublished({
      draftId: String(draft._id),
      clientId: String(client._id),
      publishedAt: new Date(),
      platform: "linkedin",
      administratorId: new mongoose.Types.ObjectId().toString(),
    });
    const publication = await Publication.findOne({ draftId: draft._id });
    expect(publication?.method).toBe("manual");
    expect(publication?.status).toBe("published");

    await SocialAccount.create({
      clientId: client._id,
      platform: "linkedin",
      pageId: "123",
      pageName: "Later page",
      encryptedAccessToken: encryptSecret("page-token"),
    });
    await scheduleApprovedDraft(String(draft._id), String(client._id));
    expect((await Publication.findOne({ draftId: draft._id }))?.method).toBe("manual");
  });

  it("does not post while publishing is paused", async () => {
    const client = await readyClient("Paused");
    const draft = await pendingDraft(client._id, "Hold this");
    await applyApprovalDecision({
      draftId: String(draft._id),
      clientId: String(client._id),
      decision: "approve",
    });
    const publication = await Publication.findOne({ draftId: draft._id });
    publication!.scheduledFor = new Date(Date.now() - 60_000);
    await publication!.save();
    await SystemSettings.updateOne({ key: "default" }, { $set: { publishingPaused: true } });

    let calls = 0;
    setPublishAdapter(async () => {
      calls += 1;
      return { externalPostId: "x", externalUrl: "https://example.com/x" };
    });
    await publishDuePublication(String(publication!._id));
    expect(calls).toBe(0);
    expect((await Publication.findById(publication!._id))?.status).toBe("scheduled");
    await SystemSettings.updateOne({ key: "default" }, { $set: { publishingPaused: false } });
  });
});
