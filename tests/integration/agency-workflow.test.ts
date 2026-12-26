import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { composePostText, hashPostText } from "@/lib/content/post-text";
import { encryptSecret } from "@/lib/security/encryption";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { SignOffLink } from "@/models/SignOffLink";
import { SocialAccount } from "@/models/SocialAccount";
import { applyApprovalDecision } from "@/services/approvals/approval.service";
import { editDraftText } from "@/services/content/content.service";
import { monthlyReport } from "@/services/reports/report.service";
import { createSignOffLink, readSignOff, submitSignOff } from "@/services/signoff/signoff.service";
import { ensureDefaults } from "@/services/settings/settings.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";

beforeAll(async () => {
  await startTestDatabase();
  await ensureDefaults();
});
afterAll(stopTestDatabase);

const slots = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, time: "11:00", platform: "linkedin" }));

async function approvedDraft(clientId: unknown, text: string) {
  const draft = await ContentDraft.create({
    clientId,
    topicId: new mongoose.Types.ObjectId(),
    platform: "linkedin",
    fullContent: text,
    status: "pending_approval",
    factCheckPassed: true,
    safetyPassed: true,
    revisionNumber: 1,
  });
  await applyApprovalDecision({ draftId: String(draft._id), clientId: String(clientId), decision: "approve" });
  return ContentDraft.findById(draft._id);
}

describe("agency workflow", () => {
  it("sends an edited approved draft back for approval and cancels its slot", async () => {
    const client = await createTestClient("Editor", { postingSlots: slots });
    await SocialAccount.create({
      clientId: client._id,
      platform: "linkedin",
      pageId: "9",
      pageName: "Editor page",
      encryptedAccessToken: encryptSecret("token"),
    });
    const draft = await approvedDraft(client._id, "Original approved wording for the client post.");
    expect(await Publication.findOne({ draftId: draft!._id, status: "scheduled" })).toBeTruthy();

    await editDraftText({
      clientId: String(client._id),
      draftId: String(draft!._id),
      fullContent: "Edited wording that a person has not approved yet.",
      administratorId: new mongoose.Types.ObjectId().toString(),
    });

    const updated = await ContentDraft.findById(draft!._id);
    expect(updated?.status).toBe("pending_approval");
    expect(updated?.approvedContentHash).toBeFalsy();
    expect((await Publication.findOne({ draftId: draft!._id }))?.status).toBe("cancelled");
  });

  it("lets a client approve one draft through an expiring link", async () => {
    const client = await createTestClient("Signoff");
    const draft = await ContentDraft.create({
      clientId: client._id,
      topicId: new mongoose.Types.ObjectId(),
      platform: "facebook",
      fullContent: "Please review this exact post before it goes out.",
      status: "pending_approval",
      factCheckPassed: true,
      safetyPassed: true,
      revisionNumber: 1,
    });
    const link = await createSignOffLink({
      clientId: String(client._id),
      draftId: String(draft._id),
      administratorId: new mongoose.Types.ObjectId().toString(),
    });
    const token = link.url.split("/").pop()!;
    const seen = await readSignOff(token);
    expect(seen.fullContent).toBe(draft.fullContent);

    await submitSignOff({ token, decision: "approve" });
    const approved = await ContentDraft.findById(draft._id);
    expect(approved?.status).toBe("approved");
    expect(approved?.approvedContentHash).toBe(hashPostText(composePostText(draft)));

    await SignOffLink.updateOne({ draftId: draft._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(readSignOff(token)).rejects.toThrow(/expired/i);
  });

  it("keeps one client's monthly report away from another client", async () => {
    const alpha = await createTestClient("Report A", { monthlyFee: 500 });
    const beta = await createTestClient("Report B", { monthlyFee: 800 });
    await ContentDraft.create({
      clientId: beta._id,
      topicId: new mongoose.Types.ObjectId(),
      platform: "linkedin",
      fullContent: "Beta published post that Alpha must not see.",
      status: "published",
      publishedAt: new Date(),
      revisionNumber: 1,
    });
    const month = new Date().toISOString().slice(0, 7);
    const report = await monthlyReport(String(alpha._id), month);
    expect(report.posts).toHaveLength(0);
    expect(report.monthlyFee).toBe(500);
    const betaReport = await monthlyReport(String(beta._id), month);
    expect(betaReport.posts).toHaveLength(1);
  });
});
