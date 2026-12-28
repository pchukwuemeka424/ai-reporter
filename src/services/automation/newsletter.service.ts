import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { getLlmCompleteOverride } from "@/lib/llm/client";
import { contextCost, createCostContext, meteredCompletion, withCostContext } from "@/services/costs/budget.service";
import { isNonRetryableCostError } from "@/lib/llm/budget-error";
import { extractJsonObject } from "@/lib/llm/http";
import { listProviderModels } from "@/lib/llm/models";
import { completeWithProvider } from "@/lib/llm/providers";
import type { LlmCompletionRequest, LlmModelOption, LlmProviderName } from "@/lib/llm/types";
import { cheapNewsletterModels } from "@/lib/automation/newsletter-models";
import { loadClientProfile } from "@/lib/clients/scope";
import { recordLiveEvent } from "@/lib/live/events";
import { isAutomatedContext } from "@/lib/live/context";
import { wrapUntrustedContent } from "@/lib/security/prompt";
import { isDuplicateTopic } from "@/lib/topics/scoring";
import { logger } from "@/lib/logging/logger";
import { AgentRun } from "@/models/AgentRun";
import { Newsletter } from "@/models/Automation";
import { WorkflowRun } from "@/models/WorkflowRun";
import { ensureDailyIngestion, loadRecentIntelligence } from "@/services/research/ingestion.service";
import { assertBudget, getAutomationSettings, waitForAutomation } from "@/services/automation/control";
import type { IntelligenceItem } from "@/lib/research/sources";

export async function newsletterModelOptions(provider: LlmProviderName): Promise<LlmModelOption[]> {
  const list = await listProviderModels(provider);
  const available = list.availableIds ? new Set(list.availableIds) : null;
  const models = available ? list.models.filter((model) => available.has(model.id)) : list.models;
  return cheapNewsletterModels(provider, models);
}

export function normalizeUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith("utm_") || key === "fbclid" || key === "gclid") url.searchParams.delete(key);
    }
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

export function selectNewsletterSources(
  items: IntelligenceItem[],
  previous: Array<{ url?: string | null; title?: string | null }>,
): IntelligenceItem[] {
  const urls = new Set(previous.map((item) => normalizeUrl(item.url ?? "")).filter(Boolean));
  const titles = previous.map((item) => item.title ?? "").filter(Boolean);
  const selected: IntelligenceItem[] = [];
  for (const item of items) {
    const url = normalizeUrl(item.url);
    if (!url || urls.has(url) || isDuplicateTopic(item.title, titles)) continue;
    urls.add(url);
    titles.push(item.title);
    selected.push(item);
    if (selected.length >= 10) break;
  }
  return selected;
}

const outputSchema = z.object({
  stories: z
    .array(
      z.object({
        source: z.number().int().positive(),
        title: z.string().trim().min(1).max(200),
        summary: z.string().trim().min(1).max(900),
        whyItMatters: z.string().trim().min(1).max(500),
      }),
    )
    .min(1)
    .max(5),
});

export function validateNewsletter(value: unknown, sources: IntelligenceItem[]) {
  const parsed = outputSchema.parse(value);
  const seen = new Set<number>();
  const stories = parsed.stories.map((story) => {
    const source = sources[story.source - 1];
    if (!source) throw new Error("The newsletter cited a source that was not provided");
    if (seen.has(story.source)) throw new Error("The newsletter repeated a source");
    seen.add(story.source);
    if (/https?:\/\/|www\./i.test(`${story.title} ${story.summary} ${story.whyItMatters}`)) {
      throw new Error("The newsletter included an unverified link");
    }
    return {
      title: story.title,
      summary: story.summary,
      whyItMatters: story.whyItMatters,
      url: source.url,
      publisher: source.publisher,
    };
  });
  const minimum = Math.min(3, sources.length);
  if (stories.length < minimum) throw new Error(`The newsletter needs at least ${minimum} stories`);
  return stories;
}

export function splitTelegramMessage(text: string, limit = 3900): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n\n", limit);
    if (cut < limit / 2) cut = rest.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    // Avoid splitting a surrogate pair.
    const code = rest.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function formatNewsletter(newsletter: {
  title: string;
  stories: Array<{
    title?: string | null;
    summary?: string | null;
    whyItMatters?: string | null;
    url?: string | null;
    publisher?: string | null;
  }>;
}): string {
  return [
    newsletter.title,
    ...newsletter.stories.map((story, index) =>
      [
        `${index + 1}. ${story.title}`,
        story.summary,
        `Why it matters: ${story.whyItMatters}`,
        `Source: ${story.publisher} — ${story.url}`,
      ].join("\n"),
    ),
  ].join("\n\n");
}

export async function prepareNewsletter(clientId: string, date: string, key = `newsletter:${clientId}:${date}`) {
  await connectDatabase();
  const existing = await Newsletter.findOne({ key });
  if (existing) return existing;

  const settings = await getAutomationSettings();
  const profile = await loadClientProfile(clientId);
  const workflow = await WorkflowRun.create({
    clientId,
    executionId: crypto.randomUUID(),
    type: "newsletter",
    status: "running",
    timezone: settings.timezone,
    startedAt: new Date(),
    triggeredBy: isAutomatedContext() ? "schedule" : "manual",
    correlationId: key,
    currentStage: "research-ingestion",
  });
  const workflowRunId = String(workflow._id);
  const base = { clientId, workflowRunId, workflowType: "newsletter", topic: `Research newsletter ${date}` };

  try {
    await waitForAutomation();
    await recordLiveEvent({ ...base, from: "scheduler", to: "ingestion", status: "running", summary: "Collecting recent research for the newsletter" });
    await ensureDailyIngestion(workflowRunId).catch((error) => logger.warn({ err: error }, "Newsletter research refresh failed"));
    const intelligence = await loadRecentIntelligence(4);
    const previous = await Newsletter.find({ clientId }).sort({ createdAt: -1 }).limit(90).select("stories.url stories.title sentAt date").lean();
    // Exclude stories already delivered, and stories prepared for other days that are still pending delivery.
    const excluded = previous.filter((item) => item.sentAt || item.date === date).flatMap((item) => item.stories);
    const sources = selectNewsletterSources(intelligence, excluded);
    await recordLiveEvent({
      ...base,
      from: "scheduler",
      to: "ingestion",
      status: "completed",
      summary: `${sources.length} new research stories selected`,
    });

    if (sources.length === 0) {
      await WorkflowRun.updateOne(
        { _id: workflow._id },
        { $set: { status: "completed", currentStage: "completed", completedAt: new Date() } },
      );
      return null;
    }

    await waitForAutomation();
    await assertBudget();

    const provider = settings.newsletterProvider;
    const options = await newsletterModelOptions(provider);
    const primary = settings.newsletterModel || options[0]?.id;
    if (!primary) throw new Error(`No low-cost newsletter model is available for ${provider}`);
    const primaryOption = options.find((option) => option.id === primary);
    if (!primaryOption) {
      throw new Error(`The newsletter model ${primary} is not an available low-cost model for ${provider}`);
    }
    const fallback = options.find((option) => option.id !== primary)?.id;
    const candidates = [primary, ...(fallback ? [fallback] : [])];

    const input = sources
      .map((source, index) => `[${index + 1}] ${source.publisher}: ${source.title}\n${source.summary.slice(0, 900)}`)
      .join("\n\n");
    const count = Math.min(5, sources.length);
    const request: LlmCompletionRequest = {
      role: "research",
      json: true,
      temperature: 0.2,
      maxTokens: 1400,
      messages: [
        {
          role: "system",
          content:
            "You write a concise daily AI-risk newsletter. Use only facts in the supplied sources. " +
            "Do not include operational attack instructions or URLs in the text. Respond with valid JSON only.",
        },
        {
          role: "user",
          content: [
            `Audience: ${profile.audience}`,
            `Choose ${Math.min(3, count)} to ${count} distinct stories. Write a short title, a two-sentence summary, and one sentence explaining why it matters.`,
            wrapUntrustedContent("RESEARCH", input),
            'Return JSON: {"stories":[{"source":1,"title":"","summary":"","whyItMatters":""}]}',
          ].join("\n\n"),
        },
      ],
    };

    let lastError: unknown;
    for (const model of candidates) {
      await waitForAutomation();
      await assertBudget();
      const executionId = crypto.randomUUID();
      const startedAt = new Date();
      await AgentRun.create({
        clientId,
        agentName: "newsletter-writer",
        executionId,
        workflowRunId,
        task: "Write research newsletter",
        status: "running",
        startedAt,
        inputSummary: `${sources.length} research stories`,
        automated: isAutomatedContext(),
        costTracked: true,
      });
      await recordLiveEvent({
        ...base,
        executionId,
        from: "ingestion",
        to: "newsletter-writer",
        status: "running",
        model,
        summary: sources.map((source) => source.title).join("; "),
      });
      const costs = createCostContext("newsletter-writer", executionId);
      try {
        const override = getLlmCompleteOverride();
        const raw = await withCostContext(costs, () =>
          meteredCompletion(provider, model, request, () =>
            override ? override({ ...request, model }) : completeWithProvider(provider, model, request),
          ),
        );
        const costUsd = contextCost(costs);
        await AgentRun.updateOne(
          { executionId },
          {
            $set: {
              model,
              provider,
              tokenUsage: raw.usage,
              estimatedCostUsd: costUsd,
            },
          },
        );
        const stories = validateNewsletter(extractJsonObject(raw.text), sources);
        const completedAt = new Date();
        await AgentRun.updateOne(
          { executionId },
          {
            $set: {
              status: "completed",
              completedAt,
              durationMs: completedAt.getTime() - startedAt.getTime(),
              outputSummary: stories.map((story) => story.title).join("; ").slice(0, 500),
            },
          },
        );
        const newsletter = await Newsletter.create({
          clientId,
          date,
          key,
          workflowRunId,
          title: `AI Risk Desk research newsletter — ${date}`,
          stories,
          model,
          provider,
          costUsd,
        });
        await recordLiveEvent({
          ...base,
          executionId,
          from: "ingestion",
          to: "newsletter-writer",
          status: "completed",
          model,
          costUsd,
          durationMs: completedAt.getTime() - startedAt.getTime(),
          summary: stories.map((story) => story.title).join("; "),
        });
        await recordLiveEvent({
          ...base,
          from: "newsletter-writer",
          to: "telegram",
          status: "waiting",
          summary: `Newsletter prepared with ${stories.length} stories`,
        });
        await WorkflowRun.updateOne(
          { _id: workflow._id },
          { $set: { status: "completed", currentStage: "completed", completedAt: new Date(), estimatedCostUsd: costUsd } },
        );
        return newsletter;
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : "Newsletter generation failed";
        await AgentRun.updateOne(
          { executionId },
          { $set: { status: "failed", completedAt: new Date(), error: message, estimatedCostUsd: contextCost(costs) } },
        );
        await recordLiveEvent({
          ...base,
          executionId,
          from: "ingestion",
          to: "newsletter-writer",
          status: "failed",
          model,
          summary: "Newsletter generation failed",
          error: message,
        });
        if (isNonRetryableCostError(error)) throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Newsletter generation failed");
  } catch (error) {
    await WorkflowRun.updateOne(
      { _id: workflow._id },
      {
        $set: {
          status: "failed",
          error: error instanceof Error ? error.message : "Newsletter generation failed",
          completedAt: new Date(),
        },
      },
    );
    throw error;
  }
}
