import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { DEFAULT_AUDIENCE, DEFAULT_BRAND_VOICE, LEGACY_AUDIENCES, LEGACY_BRAND_VOICES } from "@/config/defaults";
import { AuditLog } from "@/models/AuditLog";
import { Client } from "@/models/Client";
import { ContentApproval } from "@/models/ContentApproval";
import { ContentDraft } from "@/models/ContentDraft";
import { Publication } from "@/models/Publication";
import { SystemSettings } from "@/models/SystemSettings";
import { Topic } from "@/models/Topic";
import {
  applyDailyPostsMigration,
  assertDailyPostsMigrated,
  autoMigrateDailyPosts,
  DAILY_POSTS_MIGRATION,
  planDailyPostsMigration,
} from "@/services/content/daily-migration";
import { ensureDefaults } from "@/services/settings/settings.service";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";

beforeAll(async () => {
  await startTestDatabase();
  await ensureDefaults();
});
afterAll(stopTestDatabase);

describe("daily posts migration", () => {
  it("runs on its own for a fresh install", async () => {
    expect(await SystemSettings.exists({ appliedRollouts: DAILY_POSTS_MIGRATION })).toBeTruthy();
    await expect(assertDailyPostsMigrated()).resolves.toBeUndefined();
  });

  it("previews, then keeps the best post per date and removes the rest", async () => {
    await SystemSettings.updateOne({ key: "default" }, { $pull: { appliedRollouts: DAILY_POSTS_MIGRATION } });
    await Publication.collection.createIndex({ draftId: 1 }, { unique: true });
    const client = await createTestClient("Legacy", {
      timezone: "UTC",
      regionalRelevance: "United Kingdom",
      brandVoice: LEGACY_BRAND_VOICES[0],
      audience: LEGACY_AUDIENCES[0],
      technicalDepth: "accessible",
      dailyTopicCount: 3,
    });
    const topic = await Topic.create({
      clientId: client._id, title: "Old", slug: "old", description: "Old", pillarKey: "business-ai-risk", country: "United Kingdom",
    });
    const legacy = async (date: string, status: string, total: number, platform = "linkedin") => {
      const _id = new mongoose.Types.ObjectId();
      await ContentDraft.collection.insertOne({
        _id, clientId: client._id, topicId: topic._id, platform, status, fullContent: `Legacy ${status} ${total} ${_id}`,
        qualityScores: { total }, createdAt: new Date(`${date}T10:00:00Z`),
      });
      return _id;
    };
    const approved = await legacy("2026-12-01", "approved", 70);
    const extra = await legacy("2026-12-01", "pending_approval", 95, "facebook");
    const best = await legacy("2026-12-02", "pending_approval", 90, "facebook");
    await legacy("2026-12-02", "pending_approval", 80);
    await legacy("2026-12-02", "rejected", 99);
    const published = await legacy("2026-12-03", "published", 60, "facebook");
    await legacy("2026-12-03", "approved", 90);

    await ContentApproval.create({ clientId: client._id, contentId: approved, decision: "approve", telegramUserId: "1" });
    await ContentApproval.create({ clientId: client._id, contentId: extra, decision: "view_sources" });
    await AuditLog.create({ action: "approve", resourceType: "content_draft", resourceId: String(extra) });

    expect(await autoMigrateDailyPosts()).toBe(false);
    await expect(assertDailyPostsMigrated()).rejects.toThrow(/migrate:daily-posts/);

    const plan = await planDailyPostsMigration();
    expect(plan.keep.map((item) => item.id)).toEqual([approved, best, published].map(String));
    expect(plan.remove).toHaveLength(4);
    expect(plan.dependents.content_approvals).toBe(1);
    expect(await ContentDraft.countDocuments()).toBe(7);

    await applyDailyPostsMigration();
    expect(await ContentDraft.countDocuments()).toBe(3);
    expect(await ContentApproval.countDocuments()).toBe(1);
    expect(await AuditLog.exists({ resourceId: String(extra) })).toBeTruthy();
    expect(await ContentDraft.findById(approved).lean()).toMatchObject({
      scheduledDate: "2026-12-01", dailyKey: `${client._id}:2026-12-01`, approvalStatus: "approved", approvalSource: "telegram",
      platforms: ["facebook", "linkedin"],
    });
    expect((await ContentDraft.findById(published).lean()).platforms).toEqual(["facebook"]);
    expect((await Topic.findById(topic._id).lean()).country).toBeFalsy();
    expect(await Client.findById(client._id).lean()).toMatchObject({
      regionalRelevance: "Global", brandVoice: DEFAULT_BRAND_VOICE, audience: DEFAULT_AUDIENCE, technicalDepth: "balanced", dailyTopicCount: 1,
    });

    for (const platform of ["facebook", "linkedin"]) {
      await Publication.create({ clientId: client._id, draftId: approved, platform, scheduledFor: new Date(), status: "scheduled", contentHash: "h" });
    }
    expect((await applyDailyPostsMigration()).keep).toHaveLength(0);
    await expect(assertDailyPostsMigrated()).resolves.toBeUndefined();
  });
});
