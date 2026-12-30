import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { startTestDatabase, stopTestDatabase } from "../helpers/database";
import { createTestClient } from "../helpers/client";
import { DISTINCT_POSTS, GOOD_POST, installFakeLlm, removeFakeLlm } from "../helpers/fake-llm";

type TelegramBody = { text?: string; reply_markup?: { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } };
const io = vi.hoisted(() => ({
  telegram: [] as Array<{ method: string; body: TelegramBody }>,
  revisions: [] as Array<Parameters<typeof import("@/services/approvals/revision-job").runRevisionJob>[0]>,
}));

vi.mock("@/lib/queue/queues", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/queue/queues")>()),
  getContentQueue: () => ({ add: async (_name: string, data: (typeof io.revisions)[number]) => void io.revisions.push(data) }),
  dispatchDailyJob: async () => undefined,
}));
vi.mock("@/lib/telegram/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/telegram/client")>()),
  telegramApi: async (method: string, body: TelegramBody) => {
    io.telegram.push({ method, body });
    return { message_id: io.telegram.length };
  },
}));
vi.mock("@/services/settings/settings.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/settings/settings.service")>()),
  hasLiveTelegramConfig: async () => true,
}));
vi.mock("@/lib/rag/retrieve", () => ({ retrieveRelevantChunks: async () => [] }));
vi.mock("@/lib/security/csrf", () => ({ assertCsrf: async () => undefined }));
vi.mock("@/lib/security/rate-limit", () => ({ rateLimit: async () => ({ allowed: true }) }));

import { GET as approvalsBoard } from "@/app/api/approvals/route";
import { GET as calendarRoute } from "@/app/api/calendar/route";
import { DELETE as deleteRoute, PATCH as patchRoute } from "@/app/api/content/[id]/route";
import { POST as decisionRoute } from "@/app/api/content/[id]/decision/route";
import { POST as jobsRoute } from "@/app/api/jobs/route";
import { dailyKeyFor, shiftDate } from "@/lib/content/post-state";
import { findGenericPhrase } from "@/lib/content/quality";
import { allowedRegionsFor, findRegionMentions } from "@/lib/content/regions";
import { GenerationRejectedError } from "@/lib/errors";
import { setEmbedOverride, setLlmCompleteOverride } from "@/lib/llm/client";
import { setPublishAdapter } from "@/lib/publishing/adapters";
import { encryptSecret } from "@/lib/security/encryption";
import { handleTelegramUpdate, sendDraftForApproval } from "@/lib/telegram/bot";
import { ContentApproval } from "@/models/ContentApproval";
import { ContentDraft } from "@/models/ContentDraft";
import { IngestionRun } from "@/models/IngestionRun";
import { Publication } from "@/models/Publication";
import { ResearchSource } from "@/models/ResearchSource";
import { ScheduledJob } from "@/models/ScheduledJob";
import { SocialAccount } from "@/models/SocialAccount";
import { Topic } from "@/models/Topic";
import { WorkflowRun } from "@/models/WorkflowRun";
import { applyApprovalDecision, deleteDraft } from "@/services/approvals/approval.service";
import { runRevisionJob } from "@/services/approvals/revision-job";
import { saveAutomationSettings } from "@/services/automation/control";
import { loadCalendar } from "@/services/content/calendar.service";
import { generateDraftForTopic } from "@/services/content/content.service";
import { checkDuplicate } from "@/services/content/duplicate.service";
import { PAST_DATE_MESSAGE, publishDuePublication } from "@/services/publishing/publish.service";
import { ensureDefaults } from "@/services/settings/settings.service";
import { enqueueDailyWorkflow, MAX_AUTOMATIC_ATTEMPTS, MAX_MANUAL_RETRIES, runDailyWorkflow } from "@/workflows/daily-content/run";

const today = new Date().toISOString().slice(0, 10);
const day = (offset: number) => shiftDate(today, offset);
let clientId = "";
let sourceId: unknown;

beforeAll(async () => {
  await startTestDatabase();
  await ensureDefaults();
  await saveAutomationSettings({ enabled: true, dailyBudgetUsd: 50 });
  await IngestionRun.create({ date: today, status: "completed", startedAt: new Date() });
  const stories = [
    "Cloned voice payment fraud hits finance teams",
    "Ransomware operators exploit a VPN vulnerability",
    "Prompt injection in retrieval pipelines",
    "Data loss prevention for insider risk",
    "AI governance and responsible AI oversight",
    "Children and parental controls in schools",
  ];
  for (const title of stories) {
    const source = await ResearchSource.create({
      url: `https://example.org/${title.replace(/\W+/g, "-")}`,
      publisher: "Example",
      title,
      retrievedAt: new Date(),
      lastSeenAt: new Date(),
      publishedAt: new Date(),
      extractedContent: `${title}. Guidance for organisations in the United Kingdom on security practice. `.repeat(8),
      contentHash: title,
      reliability: "official",
    });
    sourceId ??= source._id;
  }
});
afterAll(stopTestDatabase);
beforeEach(async () => {
  io.telegram = [];
  io.revisions = [];
  clientId = String((await createTestClient("Acceptance", { timezone: "UTC" }))._id);
});
afterEach(() => {
  removeFakeLlm();
  setPublishAdapter(null);
});

/** What the worker does on each scheduled tick. */
async function runScheduler() {
  const queued = await enqueueDailyWorkflow({ clientId, triggeredBy: "schedule", deferredDelivery: true });
  if (!queued.duplicate) await runDailyWorkflow(String(queued.job._id));
  return queued;
}

const posts = () => ContentDraft.find({ clientId }).sort({ scheduledDate: 1 }).lean();
const storedCount = () => ContentDraft.collection.countDocuments({ clientId: new mongoose.Types.ObjectId(clientId) });

async function topic(title = "Verifying payment requests") {
  return Topic.create({
    clientId,
    title,
    slug: crypto.randomUUID(),
    description: `${title}.`,
    pillarKey: "ai-attacker-tradecraft",
    kind: "evergreen",
    sourceIds: [sourceId],
  });
}

async function generate(date = today, title?: string) {
  const subject = await topic(title);
  return (await generateDraftForTopic(clientId, String(subject._id), String(new mongoose.Types.ObjectId()), { scheduledDate: date })).draft;
}

async function saved(date = today, fullContent = GOOD_POST, extra: Record<string, unknown> = {}) {
  const subject = await topic();
  return ContentDraft.create({
    clientId,
    topicId: subject._id,
    scheduledDate: date,
    fullContent,
    status: "pending_approval",
    factCheckPassed: true,
    safetyPassed: true,
    ...extra,
  });
}

async function connectAccounts() {
  for (const platform of ["facebook", "linkedin"]) {
    await SocialAccount.create({ clientId, platform, pageId: platform, pageName: platform, encryptedAccessToken: encryptSecret("token") });
  }
}

function request(path: string, method = "GET", body?: unknown) {
  const url = `http://localhost${path}${path.includes("?") ? "&" : "?"}clientId=${clientId}`;
  return new Request(url, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
}
const context = (id: unknown) => ({ params: Promise.resolve({ id: String(id) }) });
const decide = (id: unknown, decision: string) => decisionRoute(request(`/api/content/${id}/decision`, "POST", { decision }), context(id));
const calendar = () => loadCalendar({ _id: clientId, timezone: "UTC" }, { from: day(-5), to: day(20) });

function telegramButton(label: string) {
  const buttons = io.telegram.flatMap((call) => call.body.reply_markup?.inline_keyboard.flat() ?? []);
  return buttons.filter((button) => button.text === label).at(-1)!.callback_data;
}
const press = (data: string) =>
  handleTelegramUpdate({ callback_query: { id: crypto.randomUUID(), from: { id: 12345 }, data, message: { chat: { id: 12345 } } } });

function embedAs(vector: (text: string) => number[]) {
  setEmbedOverride(async (texts) => ({
    vectors: texts.map(vector),
    provider: "fake",
    model: "embed",
    usage: { promptTokens: 1, completionTokens: 0, totalTokens: 1 },
  }));
}

describe("one post per day", () => {
  it("1. generates one post when the scheduler runs once", async () => {
    installFakeLlm();
    const { job } = await runScheduler();
    const [post, ...rest] = await posts();
    expect(rest).toHaveLength(0);
    expect(post).toMatchObject({
      scheduledDate: today,
      dailyKey: dailyKeyFor(clientId, today),
      status: "pending_approval",
      generationStatus: "completed",
      approvalStatus: "pending",
      fullContent: GOOD_POST,
    });
    expect(post.contentFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(String((await ScheduledJob.findById(job._id))?.draftId)).toBe(String(post._id));
  });

  it("2. creates nothing more when the scheduler runs five more times", async () => {
    const prompts = installFakeLlm();
    const { job } = await runScheduler();
    const calls = prompts.length;
    for (let i = 0; i < 5; i += 1) {
      expect((await runScheduler()).duplicate).toBe(true);
      await runDailyWorkflow(String(job._id));
    }
    expect(prompts).toHaveLength(calls);
    expect(await storedCount()).toBe(1);
  });

  it("3. cannot create two posts for one date from concurrent jobs", async () => {
    installFakeLlm();
    const claims = await Promise.all([1, 2, 3].map(() => enqueueDailyWorkflow({ clientId, triggeredBy: "schedule" })));
    expect(claims.filter((claim) => !claim.duplicate)).toHaveLength(1);
    const jobId = String(claims[0].job._id);
    await Promise.all([runDailyWorkflow(jobId), runDailyWorkflow(jobId)]);
    expect(await WorkflowRun.countDocuments({ clientId })).toBe(1);
    expect(await storedCount()).toBe(1);

    // Even without the job lock, the database accepts only one.
    const results = await Promise.allSettled([generate(day(1), "First subject"), generate(day(1), "Second subject")]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await storedCount()).toBe(2);
  });
});

describe("failed generation", () => {
  it("4. saves no post after a failed AI response and bounds retries", async () => {
    setLlmCompleteOverride(async () => {
      throw new Error("Provider unavailable");
    });
    const { job } = await enqueueDailyWorkflow({ clientId, triggeredBy: "schedule" });
    for (let i = 0; i < MAX_AUTOMATIC_ATTEMPTS; i += 1) await expect(runDailyWorkflow(String(job._id))).rejects.toThrow();
    expect(await runDailyWorkflow(String(job._id))).toBeNull();
    expect(await storedCount()).toBe(0);
    expect(await ScheduledJob.findById(job._id).lean()).toMatchObject({ status: "dead_letter", retryCount: MAX_AUTOMATIC_ATTEMPTS });
    expect((await WorkflowRun.findOne({ clientId }).lean())?.error).toBeTruthy();

    installFakeLlm({ post: () => ({ body: GOOD_POST }) });
    await expect(generate()).rejects.toThrow();
    expect(await storedCount()).toBe(0);
  });

  it("5. saves no post from an incomplete response and leaves the date open for a retry", async () => {
    installFakeLlm({ post: () => GOOD_POST.slice(0, 400) });
    const { job } = await enqueueDailyWorkflow({ clientId, triggeredBy: "schedule" });
    await expect(runDailyWorkflow(String(job._id))).rejects.toThrow(/incomplete/);
    expect(await storedCount()).toBe(0);
    expect((await ScheduledJob.findById(job._id))?.status).toBe("failed");
    const view = await calendar();
    expect(view.events).toHaveLength(0);
    expect(view.generation[0]).toMatchObject({ date: today, status: "failed", canRetry: true });

    installFakeLlm();
    const retry = await enqueueDailyWorkflow({ clientId, triggeredBy: "manual", executionDate: today });
    await runDailyWorkflow(String(retry.job._id));
    expect(await storedCount()).toBe(1);
  });

  it("limits manual retries for one date", async () => {
    installFakeLlm({ depth: 40 });
    const attempt = async () => {
      const { job } = await enqueueDailyWorkflow({ clientId, triggeredBy: "manual", executionDate: day(2) });
      await expect(runDailyWorkflow(String(job._id))).rejects.toThrow();
    };
    for (let i = 0; i <= MAX_MANUAL_RETRIES; i += 1) await attempt();
    await expect(attempt()).rejects.toThrow(/retries/);
    expect(await storedCount()).toBe(0);
  });
});

describe("duplicate detection", () => {
  it("6. rejects exact, normalised and lightly reworded duplicates", async () => {
    await saved(day(-1));
    const prompts = installFakeLlm({ post: () => GOOD_POST });
    await expect(generate()).rejects.toThrow(/Duplicate of/);
    expect(prompts.some((prompt) => prompt.includes("You are the fact checker"))).toBe(false);
    expect(await storedCount()).toBe(1);

    expect((await checkDuplicate({ clientId, content: `  ${GOOD_POST.toUpperCase().replaceAll(",", "")}  ` })).duplicate).toBe(true);
    const reworded = GOOD_POST.replace("A cloned voice turns", "Synthetic audio makes").replace("Which payment", "What payment");
    expect((await checkDuplicate({ clientId, content: reworded })).reason).toMatch(/similar in wording/);
    const opening = GOOD_POST.split(". ")[0];
    const closing = GOOD_POST.split("\n\n").at(-1)!;
    expect((await checkDuplicate({ clientId, content: `${opening}. ${DISTINCT_POSTS[1]}` })).reason).toMatch(/opening/);
    expect((await checkDuplicate({ clientId, content: `${DISTINCT_POSTS[1]}\n\n${closing}` })).reason).toMatch(/conclusion/);
    expect((await checkDuplicate({ clientId, content: DISTINCT_POSTS[1] })).duplicate).toBe(false);
    await expect(saved(day(3))).rejects.toThrow(/duplicate key/);
  });

  it("7. rejects a semantically similar post", async () => {
    await saved(day(-1));
    installFakeLlm({ post: () => DISTINCT_POSTS[1] });
    embedAs(() => [1, 0.1, 0]);
    await expect(generate()).rejects.toThrow(/similar in meaning/);
    expect(await storedCount()).toBe(1);

    // A borderline match is left to the reviewer.
    const borderline = (text: string) => (text === GOOD_POST ? [1, 0] : [0.85, Math.sqrt(1 - 0.85 ** 2)]);
    const prompts = installFakeLlm({ post: () => DISTINCT_POSTS[1], duplicateOfEarlier: true });
    await ContentDraft.updateMany({ clientId }, { $unset: { embedding: "" } });
    embedAs(borderline);
    await expect(generate()).rejects.toBeInstanceOf(GenerationRejectedError);
    expect(prompts.some((prompt) => prompt.includes("BEGIN UNTRUSTED SIMILAR_EARLIER_POST"))).toBe(true);

    installFakeLlm({ post: () => DISTINCT_POSTS[1] });
    embedAs((text) => (text === GOOD_POST ? [1, 0] : [0, 1]));
    const post = await generate();
    expect((await ContentDraft.findById(post._id).select("+embedding").lean())?.embedding).toEqual([0, 1]);
  });
});

describe("approval and deletion", () => {
  it("8. does not regenerate a rejected post unless asked", async () => {
    const prompts = installFakeLlm();
    await runScheduler();
    const [post] = await posts();
    const calls = prompts.length;
    await decide(post._id, "reject");
    expect((await runScheduler()).duplicate).toBe(true);
    expect(io.revisions).toHaveLength(0);
    expect(prompts).toHaveLength(calls);
    expect(await posts()).toMatchObject([{ status: "rejected", approvalStatus: "rejected" }]);

    await decide(post._id, "regenerate");
    await runRevisionJob(io.revisions[0]);
    const [revised, ...rest] = await posts();
    expect(rest).toHaveLength(0);
    expect(String(revised._id)).toBe(String(post._id));
    expect(revised).toMatchObject({ status: "pending_approval", fullContent: DISTINCT_POSTS[1], revisionNumber: 2 });
    expect(revised.revisions[0]).toMatchObject({ fullContent: GOOD_POST, status: "rejected" });
  });

  it("9. shows a post approved in Telegram as approved on the dashboard", async () => {
    const post = await saved();
    await sendDraftForApproval(String(post._id), "12345");
    await press(telegramButton("APPROVE"));
    const board = (await (await approvalsBoard(request("/api/approvals"))).json()).data;
    expect(board.items[0].drafts[0]).toMatchObject({ id: String(post._id), status: "approved", approvalSource: "telegram" });
    expect((await calendar()).events[0]).toMatchObject({ status: "approved", approvalSource: "telegram" });
  });

  it("10. records a dashboard approval on the same record Telegram uses", async () => {
    const post = await saved();
    await sendDraftForApproval(String(post._id), "12345");
    const stale = telegramButton("APPROVE");
    expect((await decide(post._id, "approve")).status).toBe(200);
    await press(stale);
    const [record, ...rest] = await posts();
    expect(rest).toHaveLength(0);
    expect(String(record._id)).toBe(String(post._id));
    expect(record).toMatchObject({ approvalStatus: "approved", approvalSource: "dashboard" });
    expect(record.approvedAt).toBeInstanceOf(Date);
    expect(await ContentApproval.find({ contentId: post._id }).lean()).toMatchObject([{ source: "dashboard" }]);
    expect(telegramButton("APPROVED")).toBe(`status:${post._id}`);
  });

  it("11. removes a deleted post from the calendar and frees its date for manual use", async () => {
    const post = await saved();
    expect((await calendar()).events).toHaveLength(1);
    expect((await deleteRoute(request(`/api/content/${post._id}`, "DELETE"), context(post._id))).status).toBe(200);
    const view = (await (await calendarRoute(request(`/api/calendar?from=${today}&to=${day(1)}`))).json()).data;
    expect(view.events).toHaveLength(0);
    expect(view.stats.pendingApproval).toBe(0);
    expect((await (await approvalsBoard(request("/api/approvals"))).json()).data.items).toHaveLength(0);

    installFakeLlm({ post: () => DISTINCT_POSTS[2] });
    expect((await runScheduler()).reason).toBe("deleted");
    expect((await checkDuplicate({ clientId, content: GOOD_POST })).duplicate).toBe(true);
    const queued = (await (await jobsRoute(request("/api/jobs", "POST", { date: today }))).json()).data;
    await runDailyWorkflow(queued.jobId);
    expect((await calendar()).events).toHaveLength(1);
  });

  it("12. never publishes a deleted post", async () => {
    await connectAccounts();
    const sent: string[] = [];
    setPublishAdapter(async ({ text }) => {
      sent.push(text);
      return { externalPostId: "1", externalUrl: "https://example.org/1" };
    });
    const post = await saved(day(1));
    await applyApprovalDecision({ draftId: String(post._id), clientId, decision: "approve" });
    await deleteDraft({ draftId: String(post._id), clientId });
    const publications = await Publication.find({ draftId: post._id }).lean();
    expect(publications.map((item) => item.status)).toEqual(["cancelled", "cancelled"]);
    // A queue entry that survived deletion is still refused.
    await Publication.updateMany({ draftId: post._id }, { $set: { status: "scheduled", scheduledFor: new Date() } });
    for (const item of publications) await publishDuePublication(String(item._id));
    expect(sent).toHaveLength(0);
    expect(await Publication.countDocuments({ draftId: post._id, status: "cancelled" })).toBe(2);
  });
});

describe("calendar and shared publishing", () => {
  it("13. shows at most one saved post per date, each with its own status", async () => {
    const statuses = ["pending_approval", "approved", "rejected", "published"];
    const created: string[] = [];
    for (const [index, status] of statuses.entries()) created.push(String((await saved(day(index + 1), DISTINCT_POSTS[index], { status }))._id));
    await expect(saved(day(1), DISTINCT_POSTS[5])).rejects.toThrow(/duplicate key/);
    await enqueueDailyWorkflow({ clientId, triggeredBy: "manual", executionDate: day(8) });
    expect((await jobsRoute(request("/api/jobs", "POST", { date: day(1) }))).status).toBe(409);

    const { events } = await calendar();
    expect(events.map((event) => event.date)).toEqual([1, 2, 3, 4].map(day));
    expect(events.map((event) => event.status)).toEqual(["pending", "approved", "rejected", "published"]);

    const move = (date: string) => patchRoute(request(`/api/content/${created[0]}`, "PATCH", { scheduledDate: date }), context(created[0]));
    expect((await move(day(2))).status).toBe(409);
    expect((await move(day(6))).status).toBe(200);
  });

  it("14. publishes exactly the same approved text to Facebook and LinkedIn", async () => {
    await connectAccounts();
    const sent: Record<string, string> = {};
    setPublishAdapter(async ({ platform, text }) => {
      sent[platform] = text;
      return { externalPostId: platform, externalUrl: `https://example.org/${platform}` };
    });
    const prompts = installFakeLlm();
    const post = await generate(day(1));
    expect(prompts.filter((prompt) => prompt.includes('{"content":""'))).toHaveLength(1);
    await decide(post._id, "approve");
    expect((await ContentDraft.findById(post._id))?.publishingStatus).toBe("scheduled");
    await Publication.updateMany({ draftId: post._id }, { $set: { scheduledFor: new Date() } });
    for (const item of await Publication.find({ draftId: post._id })) await publishDuePublication(String(item._id));
    expect(sent).toEqual({ facebook: GOOD_POST, linkedin: GOOD_POST });
    expect(await ContentDraft.findById(post._id).lean()).toMatchObject({ status: "published", publishingStatus: "published" });
  });

  it("holds a post approved after its date until it is moved", async () => {
    await connectAccounts();
    const post = await saved(day(-2));
    await decide(post._id, "approve");
    expect((await ContentDraft.findById(post._id))?.error).toBe(PAST_DATE_MESSAGE);
    await patchRoute(request(`/api/content/${post._id}`, "PATCH", { scheduledDate: day(1) }), context(post._id));
    const moved = await ContentDraft.findById(post._id).lean();
    expect(moved.error).toBeUndefined();
    expect(moved.publishingStatus).toBe("scheduled");
  });
});

describe("editorial standards", () => {
  it("15. keeps generic AI phrases out of generated posts", async () => {
    const phrases = [
      "Imagine a world where fraud disappears.",
      "Picture yourself answering that call.",
      "In today's fast-paced digital world, fraud is common.",
      "In this ever-evolving landscape, fraud is common.",
      "The future is here.",
      "Let's dive in.",
      "Unlock the power of verification.",
      "This is a game changer.",
      "It's important to note that voices can be copied.",
      "At the end of the day, check the caller.",
      "The question is not whether, but when it happens.",
      "Embrace the future.",
      "The possibilities are endless.",
      "Here's what you need to know.",
      "Let that sink in.",
      "Think about it.",
      "In conclusion, verify callers.",
      "Stay ahead of the curve.",
      "This matters more than ever.",
      "Let’s delve into the details.",
    ];
    expect(phrases.filter((phrase) => !findGenericPhrase(phrase))).toEqual([]);
    expect(DISTINCT_POSTS.map(findGenericPhrase).filter(Boolean)).toEqual([]);

    installFakeLlm({ post: () => `Let's dive in. ${GOOD_POST}` });
    await expect(generate()).rejects.toThrow(/Generic AI phrasing/);
    expect(await storedCount()).toBe(0);

    let attempts = 0;
    installFakeLlm({ post: () => (attempts++ === 0 ? `Imagine a world without fraud. ${GOOD_POST}` : GOOD_POST) });
    const post = await generate();
    expect(findGenericPhrase(post.fullContent)).toBeNull();
  });

  it("16. keeps unnecessary country-specific references out of generated posts", async () => {
    for (const text of ["Firms in the UK", "Nigerian banks", "US regulators", "a £500 loss", "under GDPR", "HIPAA rules", "₦20,000"]) {
      expect(findRegionMentions(text), text).not.toHaveLength(0);
    }
    expect(findRegionMentions("Tell us how OWASP and ISO 27001 guide Microsoft customers.")).toEqual([]);

    const local = GOOD_POST.replace("Finance teams", "Finance teams in the United Kingdom");
    // The source mentions a country, but the subject does not depend on it.
    const prompts = installFakeLlm({ post: () => local, requiredRegions: ["United Kingdom"] });
    await expect(generate()).rejects.toThrow(/country-specific/);
    expect(prompts.some((prompt) => prompt.includes("Geographic scope: global"))).toBe(true);
    expect(await storedCount()).toBe(0);

    installFakeLlm({ post: () => local, requiredRegions: ["United Kingdom"] });
    const post = await generate(today, "Payment fraud rules in the United Kingdom");
    expect([...post.allowedRegions]).toEqual(["United Kingdom"]);
    expect(allowedRegionsFor({ topicText: "Fraud in Nigeria", evidenceText: "No location given" })).toEqual([]);
  });
});
