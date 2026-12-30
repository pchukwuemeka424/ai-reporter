import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { ContentDraft } from "@/models/ContentDraft";
import { ContentApproval } from "@/models/ContentApproval";
import { TelegramNonce } from "@/models/TelegramNonce";
import { applyApprovalDecision } from "@/services/approvals/approval.service";
import { ensureDefaults, updateSettings } from "@/services/settings/settings.service";
import { createTestClient } from "../helpers/client";

let memory: MongoMemoryServer | null = null;

describe("mongodb approval integration", () => {
  beforeAll(async () => {
    try {
      memory = await MongoMemoryServer.create();
      process.env.MONGODB_URI = memory.getUri();
      process.env.MONGODB_DB = "cybershield_test";
    } catch {
      // Fall back to local MongoDB if the in-memory server cannot start.
    }
    const { resetEnvCache } = await import("@/config/env");
    resetEnvCache();
    await mongoose.connect(process.env.MONGODB_URI!, { dbName: process.env.MONGODB_DB });
    // Seeding a fresh database belongs to setup, so it does not count against the first test.
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
    await ensureDefaults();
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (memory) await memory.stop();
  });

  it("approves one post independently of another and rejects replayed callbacks", async () => {
    const client = await createTestClient("Approvals");
    const topicId = new mongoose.Types.ObjectId();
    const facebook = await ContentDraft.create({
      clientId: client._id,
      topicId,
      platform: "facebook",
      fullContent: "Facebook draft ".repeat(30) + " What will you change? #CyberSecurity",
      hashtags: ["#CyberSecurity"],
      status: "pending_approval",
      factCheckPassed: true,
      safetyPassed: true,
      revisionNumber: 1,
    });
    const linkedin = await ContentDraft.create({
      clientId: client._id,
      topicId,
      platform: "linkedin",
      scheduledDate: "2027-01-02",
      fullContent: "LinkedIn draft ".repeat(30) + " What will you change? #CyberSecurity",
      hashtags: ["#CyberSecurity"],
      status: "pending_approval",
      factCheckPassed: true,
      safetyPassed: true,
      revisionNumber: 1,
    });

    await TelegramNonce.create({
      nonce: "nonce-fb",
      draftId: facebook._id,
      action: "approve",
      telegramUserId: "12345",
      expiresAt: new Date(Date.now() + 60_000),
    });

    await applyApprovalDecision({
      draftId: String(facebook._id),
      decision: "approve",
      telegramUserId: "12345",
      nonce: "nonce-fb",
    });

    const updatedFacebook = await ContentDraft.findById(facebook._id);
    const updatedLinkedIn = await ContentDraft.findById(linkedin._id);
    expect(updatedFacebook?.status).toBe("approved");
    expect(updatedLinkedIn?.status).toBe("pending_approval");

    await expect(
      applyApprovalDecision({
        draftId: String(facebook._id),
        decision: "approve",
        telegramUserId: "12345",
        nonce: "nonce-fb",
      }),
    ).rejects.toThrow(/already been used|invalid/i);

    const history = await ContentApproval.find({ contentId: facebook._id });
    expect(history).toHaveLength(1);
  });

  it("refuses to approve unverified drafts", async () => {
    const client = await createTestClient("Unverified");
    const draft = await ContentDraft.create({
      clientId: client._id,
      topicId: new mongoose.Types.ObjectId(),
      platform: "facebook",
      fullContent: "Unverified draft",
      status: "pending_approval",
      factCheckPassed: false,
      safetyPassed: true,
      revisionNumber: 1,
    });
    await expect(
      applyApprovalDecision({
        draftId: String(draft._id),
        decision: "approve",
      }),
    ).rejects.toThrow(/Unverified/);
  });

  it("keeps an approval when the approved-copy email cannot be sent", async () => {
    const client = await createTestClient("Mail copy");
    await updateSettings({
      mail: { emailApprovedCopy: true, approvalCopyEmail: "approvals@example.com", provider: "smtp" },
    });
    const draft = await ContentDraft.create({
      clientId: client._id,
      topicId: new mongoose.Types.ObjectId(),
      platform: "linkedin",
      fullContent: "Approved copy that should stay approved even if mail fails.",
      status: "pending_approval",
      factCheckPassed: true,
      safetyPassed: true,
      revisionNumber: 1,
    });
    const approved = await applyApprovalDecision({
      draftId: String(draft._id),
      clientId: String(client._id),
      decision: "approve",
    });
    expect(approved.status).toBe("approved");
    expect((await ContentDraft.findById(draft._id))?.status).toBe("approved");
  });
});
