import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient, nextFixtureDate } from "../helpers/client";

type Button = { text: string; callback_data: string };
type Body = {
  chat_id?: string;
  text: string;
  reply_markup?: { inline_keyboard: Button[][] };
};
type Call = { method: string; body: Body };

const state = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; body: Body }>,
  jobs: [] as Array<Parameters<typeof import("@/services/approvals/revision-job").runRevisionJob>[0]>,
  failQueue: false,
  failNotifications: false,
  revision: "success" as "success" | "failed_checks" | "error",
  updates: [] as Array<import("@/lib/telegram/bot").TelegramUpdate & { update_id: number }>,
  redis: new Map<string, string>(),
  onSend: null as null | ((body: Body, id: number) => Promise<void>),
}));

vi.mock("@/lib/telegram/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/telegram/client")>();
  return {
    ...actual,
    telegramApi: async (method: string, body: Body) => {
      if (method === "getUpdates") return state.updates;
      for (const row of body.reply_markup?.inline_keyboard ?? []) {
        for (const button of row) {
          if (Buffer.byteLength(button.callback_data) > 64) throw new Error("BUTTON_DATA_INVALID");
        }
      }
      if (state.failNotifications && method !== "sendMessage") throw new Error("Telegram unavailable");
      if (state.failNotifications && method === "sendMessage" && !body.reply_markup) {
        throw new Error("Telegram unavailable");
      }
      state.calls.push({ method, body });
      const id = state.calls.length;
      if (method === "sendMessage" && state.onSend) await state.onSend(body, id);
      return { message_id: id };
    },
  };
});

vi.mock("@/lib/queue/queues", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/queue/queues")>();
  return {
    ...actual,
    getContentQueue: () => ({
      add: async (_name: string, data: unknown) => {
        if (state.failQueue) throw new Error("Queue unavailable");
        state.jobs.push(data as (typeof state.jobs)[number]);
      },
    }),
  };
});

vi.mock("@/lib/redis/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/redis/client")>();
  const redis = {
    get: async (key: string) => state.redis.get(key) ?? null,
    set: async (key: string, value: string) => {
      state.redis.set(key, value);
      return "OK";
    },
    del: async (key: string) => Number(state.redis.delete(key)),
    hset: async () => 1,
    expire: async () => 1,
    publish: async () => 0,
  };
  return {
    ...actual,
    getRedis: () => redis,
    redisCommand: async (operation: (client: typeof redis) => Promise<unknown>) => operation(redis),
  };
});

vi.mock("@/services/settings/settings.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/settings/settings.service")>();
  return { ...actual, hasLiveTelegramConfig: async () => true };
});

vi.mock("@/services/content/content.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/content/content.service")>();
  const { ContentDraft } = await import("@/models/ContentDraft");
  const { GenerationRejectedError } = await import("@/lib/errors");
  const { fingerprintPostText } = await import("@/lib/content/post-text");
  return {
    ...actual,
    reviseDraft: async (options: Parameters<typeof actual.reviseDraft>[0]) => {
      if (state.revision === "error") throw new Error("Generation failed");
      if (state.revision === "failed_checks") throw new GenerationRejectedError("Unsupported claim");
      const fullContent = "A newly generated version of this post. " + "Additional detail. ".repeat(100) + "END OF NEW VERSION";
      return ContentDraft.findOneAndUpdate(
        { _id: options.draftId },
        {
          $set: { fullContent, contentFingerprint: fingerprintPostText(fullContent), status: "pending_approval", workflowRunId: options.workflowRunId },
          $inc: { revisionNumber: 1 },
          $unset: { revisionFrom: "", revisionRequestedAt: "" },
        },
        { returnDocument: "after" },
      );
    },
  };
});

import { ContentDraft } from "@/models/ContentDraft";
import { ContentApproval } from "@/models/ContentApproval";
import { Publication } from "@/models/Publication";
import { SocialAccount } from "@/models/SocialAccount";
import { TelegramNonce } from "@/models/TelegramNonce";
import { Client } from "@/models/Client";
import { handleTelegramUpdate, pollTelegramUpdates, sendDraftForApproval } from "@/lib/telegram/bot";
import { createCallbackData, parseCallbackData, signCallback } from "@/lib/telegram/client";
import { applyApprovalDecision } from "@/services/approvals/approval.service";
import { runRevisionJob } from "@/services/approvals/revision-job";
import { editDraftText } from "@/services/content/content.service";
import { saveAutomationSettings } from "@/services/automation/control";

let clientId = "";

beforeAll(async () => {
  await startTestDatabase();
});
afterAll(async () => {
  await stopTestDatabase();
});
beforeEach(async () => {
  state.calls = [];
  state.jobs = [];
  state.failQueue = false;
  state.failNotifications = false;
  state.revision = "success";
  state.updates = [];
  state.redis.clear();
  state.onSend = null;
  await Promise.all([
    ContentDraft.deleteMany({}),
    ContentApproval.deleteMany({}),
    Publication.deleteMany({}),
    SocialAccount.deleteMany({}),
    TelegramNonce.deleteMany({}),
    Client.deleteMany({}),
  ]);
  clientId = String((await createTestClient("Telegram"))._id);
  await saveAutomationSettings({ enabled: true });
});

async function makeDraft(overrides: Record<string, unknown> = {}) {
  const scheduledDate = nextFixtureDate();
  return ContentDraft.create({
    clientId,
    topicId: new mongoose.Types.ObjectId(),
    platform: "linkedin",
    scheduledDate,
    fullContent: `This is a verified draft for ${scheduledDate} that is ready for review in Telegram.`,
    status: "pending_approval",
    factCheckPassed: true,
    safetyPassed: true,
    revisionNumber: 1,
    ...overrides,
  });
}

function reviewMessages(): Call[] {
  return state.calls.filter((call) => call.method === "sendMessage" && call.body.reply_markup);
}

function buttons(call: Call = reviewMessages().at(-1)!): Array<{ text: string; callback_data: string }> {
  return call.body.reply_markup?.inline_keyboard.flat() ?? [];
}

function button(text: string, call?: Call): string {
  const found = buttons(call).find((item) => item.text === text);
  if (!found) throw new Error(`Missing button ${text}`);
  return found.callback_data;
}

function click(data: string, user = 12345) {
  return handleTelegramUpdate({
    callback_query: {
      id: crypto.randomUUID(),
      from: { id: user },
      data,
      message: { chat: { id: user } },
    },
  });
}

function texts() {
  return state.calls
    .filter((call) => call.method === "sendMessage")
    .map((call) => String(call.body.text))
    .join("\n");
}

function edits() {
  return state.calls.filter((call) => call.method === "editMessageReplyMarkup");
}

describe("Telegram draft approval", () => {
  it("creates short signed buttons for real draft IDs and accepts legacy buttons", () => {
    const id = String(new mongoose.Types.ObjectId());
    for (const action of ["approve", "reject", "regenerate", "edit", "view_sources", "edit_text", "ask_delete", "delete"]) {
      const data = createCallbackData(action, id, "0123456789abcdef");
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallbackData(data)).toEqual({ action, draftId: id, nonce: "0123456789abcdef" });
    }
    const data = createCallbackData("approve", id, "0123456789abcdef");
    expect(parseCallbackData(data.replace(/^a:/, "r:"))).toBeNull();
    const legacy = `approve:${id}:0123456789abcdef`;
    expect(parseCallbackData(`${legacy}:${signCallback(legacy)}`)?.action).toBe("approve");
  });

  it("approves one post, schedules publication, and updates every Telegram copy", async () => {
    const topicId = new mongoose.Types.ObjectId();
    const draft = await makeDraft({ topicId });
    const other = await makeDraft({ topicId, platform: "facebook" });
    await Client.updateOne(
      { _id: clientId },
      {
        $set: {
          approvers: ["777"],
          postingSlots: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, time: "10:00" })),
        },
      },
    );
    await SocialAccount.create({
      clientId,
      platform: "linkedin",
      pageId: "page",
      pageName: "Page",
      encryptedAccessToken: "encrypted",
    });
    await sendDraftForApproval(String(draft._id), "12345");
    const first = reviewMessages()[0];
    await sendDraftForApproval(String(draft._id), "777");
    expect(buttons(first).map((item) => item.text)).toEqual(
      expect.arrayContaining(["APPROVE", "REJECT", "REGENERATE"]),
    );

    await click(button("APPROVE", first));

    expect((await ContentDraft.findById(draft._id))?.status).toBe("approved");
    expect((await ContentDraft.findById(other._id))?.status).toBe("pending_approval");
    expect((await Publication.findOne({ draftId: draft._id }))?.status).toBe("scheduled");
    expect(texts()).toContain("LinkedIn draft approved and scheduled");
    expect(edits().map((call) => call.body.chat_id).sort()).toEqual(["12345", "777"]);
    expect(state.calls.findIndex((call) => call.method === "answerCallbackQuery")).toBeLessThan(
      state.calls.findIndex((call) => call.method === "editMessageReplyMarkup"),
    );

    await click(button("APPROVE", first));
    await click(button("REJECT", first));
    expect(await ContentApproval.countDocuments({ contentId: draft._id })).toBe(1);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("approved");
  });

  it("rejects a draft and cancels its publication", async () => {
    const draft = await makeDraft();
    await Publication.create({
      clientId,
      draftId: draft._id,
      platform: "linkedin",
      scheduledFor: new Date(),
      status: "scheduled",
      contentHash: "hash",
    });
    await sendDraftForApproval(String(draft._id), "12345");
    await click(button("REJECT"));
    expect((await ContentDraft.findById(draft._id))?.status).toBe("rejected");
    expect((await Publication.findOne({ draftId: draft._id }))?.status).toBe("cancelled");
    expect(texts()).toContain("LinkedIn draft rejected");
    expect(buttons(edits().at(-1))[0].text).toBe("REJECTED");
  });

  it("blocks unauthorized users and approvers of another client", async () => {
    const draft = await makeDraft();
    await createTestClient("Other", { approvers: ["888"] });
    await sendDraftForApproval(String(draft._id), "12345");
    await click(button("APPROVE"), 999);
    await click(button("APPROVE"), 888);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("pending_approval");
    expect(await ContentApproval.countDocuments()).toBe(0);
  });

  it("applies only one decision when Telegram and dashboard act simultaneously", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    const message = reviewMessages()[0];
    await Promise.allSettled([
      click(button("APPROVE", message)),
      click(button("APPROVE", message)),
      click(button("REGENERATE", message)),
      applyApprovalDecision({ draftId: String(draft._id), clientId, decision: "reject" }),
    ]);
    expect(await ContentApproval.countDocuments({ contentId: draft._id })).toBe(1);
    expect(state.jobs.length).toBeLessThanOrEqual(1);
  });

  it("refuses approval of changed content and sends the current version", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    const old = button("APPROVE");
    await editDraftText({
      clientId,
      draftId: String(draft._id),
      fullContent: "This content was edited in the dashboard after the Telegram message was sent.",
    });
    await click(old);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("pending_approval");
    expect(reviewMessages()).toHaveLength(2);
    expect(reviewMessages()[1].body.text).toContain("edited in the dashboard");
    await click(button("APPROVE"));
    expect((await ContentDraft.findById(draft._id))?.status).toBe("approved");
  });

  it("sends long drafts completely and records a decision made immediately", async () => {
    const draft = await makeDraft({ fullContent: "Long content ".repeat(700) + "FINAL SENTENCE" });
    state.onSend = async (body) => {
      if (body.reply_markup) {
        state.onSend = null;
        const approve = body.reply_markup.inline_keyboard.flat().find((item: Button) => item.text === "APPROVE");
        await click(approve!.callback_data);
      }
    };
    await sendDraftForApproval(String(draft._id), "12345");
    const sent = state.calls.filter((call) => call.method === "sendMessage" && !call.body.text.startsWith("LinkedIn draft"));
    expect(sent.length).toBeGreaterThan(1);
    expect(texts()).toContain("FINAL SENTENCE");
    expect(reviewMessages()).toHaveLength(1);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("approved");
    expect(buttons(edits().at(-1))[0].text).toBe("APPROVED");
  });

  it("regenerates a draft and sends the full new version for approval", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    const old = button("APPROVE");
    await click(button("REGENERATE"));
    expect((await ContentDraft.findById(draft._id))?.status).toBe("regenerating");
    expect(state.jobs).toHaveLength(1);
    await runRevisionJob(state.jobs[0]);
    const revised = await ContentDraft.findById(draft._id);
    expect(revised?.status).toBe("pending_approval");
    expect(await ContentDraft.countDocuments({ clientId })).toBe(1);
    expect(texts()).toContain("END OF NEW VERSION");
    await click(old);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("pending_approval");
    await click(button("APPROVE"));
    expect((await ContentDraft.findById(revised!._id))?.status).toBe("approved");
  });

  it("keeps the previous version when a new version fails checks", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    await click(button("REGENERATE"));
    state.revision = "failed_checks";
    await runRevisionJob(state.jobs[0]);
    const kept = await ContentDraft.findById(draft._id);
    expect(kept?.fullContent).toBe(draft.fullContent);
    expect(kept?.error).toContain("Unsupported claim");
    await click(button("REJECT"));
    expect((await ContentDraft.findById(draft._id))?.status).toBe("rejected");
  });

  it("regenerates a rejected post on request", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    await click(button("REJECT"));
    expect(state.jobs).toHaveLength(0);
    await click(button("REGENERATE", edits().at(-1)));
    expect(state.jobs).toHaveLength(1);
    await runRevisionJob(state.jobs[0]);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("pending_approval");
  });

  it("saves a direct text edit and shows the post by date", async () => {
    const say = (text: string) => handleTelegramUpdate({ message: { chat: { id: 12345 }, from: { id: 12345 }, text } });
    const draft = await makeDraft({ title: "Calendar entry" });
    await say(`/post ${draft.scheduledDate}`);
    expect(texts()).toContain(`Date: ${draft.scheduledDate}`);
    expect(texts()).toContain("Status: Pending approval");
    await click(button("EDIT"));
    await say("Too short");
    expect(texts()).toContain("Send the corrected text");
    const edited = "This replacement text was typed directly into Telegram by the reviewer.";
    await say(edited);
    expect((await ContentDraft.findById(draft._id))?.fullContent).toBe(edited);
    await click(button("APPROVE"));
    state.calls = [];
    await say("/calendar");
    expect(texts()).toContain(`${draft.scheduledDate} · Approved via Telegram`);
  });

  it("deletes a post only after confirmation", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    const approve = button("APPROVE");
    await click(button("DELETE"));
    expect(await ContentDraft.exists({ _id: draft._id })).toBeTruthy();
    await click(button("CONFIRM DELETE"));
    expect(await ContentDraft.exists({ _id: draft._id })).toBeNull();
    expect(buttons(edits().at(-1))[0].text).toBe("DELETED");
    await click(approve);
    expect(state.calls.some((call) => call.method === "answerCallbackQuery" && call.body.text === "This post was deleted")).toBe(true);
  });

  it("restores the original draft when regeneration fails", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    await click(button("REGENERATE"));
    state.revision = "error";
    await expect(runRevisionJob(state.jobs[0])).rejects.toThrow("Generation failed");
    expect((await ContentDraft.findById(draft._id))?.status).toBe("pending_approval");
    expect(reviewMessages()).toHaveLength(2);
    await click(button("REJECT"));
    expect((await ContentDraft.findById(draft._id))?.status).toBe("rejected");
  });

  it("keeps buttons usable when queueing fails and reports paused automation", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    const regenerate = button("REGENERATE");
    state.failQueue = true;
    await click(regenerate);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("pending_approval");
    state.failQueue = false;
    await saveAutomationSettings({ enabled: false });
    await click(regenerate);
    expect(state.jobs).toHaveLength(1);
    expect(texts()).toContain("Automation is paused");
  });

  it("syncs dashboard decisions and keeps saved decisions if Telegram fails", async () => {
    const first = await makeDraft();
    await sendDraftForApproval(String(first._id), "12345");
    await applyApprovalDecision({ draftId: String(first._id), clientId, decision: "reject" });
    expect(buttons(edits().at(-1))[0].text).toBe("REJECTED");

    const second = await makeDraft();
    await sendDraftForApproval(String(second._id), "12345");
    state.failNotifications = true;
    await click(button("APPROVE"));
    expect((await ContentDraft.findById(second._id))?.status).toBe("approved");
  });

  it("retrieves all older pending drafts with pagination", async () => {
    for (let i = 0; i < 7; i += 1) {
      const draft = await makeDraft({ fullContent: `Older pending draft number ${i}, waiting for a Telegram review.` });
      await ContentDraft.collection.updateOne(
        { _id: draft._id },
        { $set: { createdAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000) } },
      );
    }
    const other = await createTestClient("Private", { approvers: ["888"] });
    await makeDraft({ clientId: other._id, fullContent: "Private draft belonging to a different client entirely." });

    await handleTelegramUpdate({ message: { chat: { id: 12345 }, from: { id: 12345 }, text: "/pending" } });
    expect(reviewMessages().filter((call) => call.body.text.includes("AI Risk Desk review"))).toHaveLength(5);
    await click(button("SHOW MORE"));
    const delivered = reviewMessages().filter((call) => call.body.text.includes("AI Risk Desk review"));
    expect(delivered).toHaveLength(8);

    state.calls = [];
    await handleTelegramUpdate({ message: { chat: { id: 888 }, from: { id: 888 }, text: "/pending" } });
    expect(reviewMessages()).toHaveLength(1);
    expect(texts()).toContain("Private draft");
  });

  it("continues polling after a failed update", async () => {
    const draft = await makeDraft();
    await sendDraftForApproval(String(draft._id), "12345");
    state.updates = [
      { update_id: 10, callback_query: { id: "bad" } } as unknown as (typeof state.updates)[number],
      {
        update_id: 11,
        callback_query: {
          id: "good",
          from: { id: 12345 },
          data: button("REJECT"),
          message: { chat: { id: 12345 } },
        },
      },
    ];
    await expect(pollTelegramUpdates()).resolves.toBe(12);
    expect((await ContentDraft.findById(draft._id))?.status).toBe("rejected");
  });
});
