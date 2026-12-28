import { connectDatabase } from "@/lib/database/connection";
import { telegramApi } from "@/lib/telegram/client";
import { sendDraftForApproval } from "@/lib/telegram/bot";
import { recordLiveEvent, redact } from "@/lib/live/events";
import { AutomationDelivery, Newsletter } from "@/models/Automation";
import { ContentDraft } from "@/models/ContentDraft";
import { Client } from "@/models/Client";
import { getAuthorizedTelegramUserIds, resolveProviderSecret } from "@/services/settings/settings.service";
import { getAutomationSettings, waitForAutomation } from "@/services/automation/control";
import { splitTelegramMessage } from "@/services/automation/newsletter.service";

export async function automationRecipient(clientId: string): Promise<string> {
  const token = await resolveProviderSecret("telegram");
  if (!token) throw new Error("Telegram is not configured. Add a bot token in Integrations.");
  const settings = await getAutomationSettings();
  const authorized = await getAuthorizedTelegramUserIds();
  if (settings.telegramRecipient) {
    if (!authorized.includes(settings.telegramRecipient)) {
      throw new Error("The selected Telegram recipient is no longer authorized");
    }
    return settings.telegramRecipient;
  }
  if (authorized[0]) return authorized[0];
  const client = await Client.findById(clientId).select("approvers").lean();
  if (client?.approvers?.[0]) return client.approvers[0];
  throw new Error("No authorized Telegram recipient is configured");
}

function duplicate(error: unknown): boolean {
  return (error as { code?: number })?.code === 11000;
}

export async function deliver(input: {
  clientId: string;
  date: string;
  kind: "post" | "newsletter" | "notice";
  contentId: string;
  recipient: string;
  title: string;
  text?: string;
  workflowRunId?: string;
  platform?: string;
}): Promise<boolean> {
  await connectDatabase();
  const key = `${input.clientId}:${input.date}:${input.kind}:${input.contentId}:${input.recipient}`;
  try {
    await AutomationDelivery.updateOne(
      { key },
      {
        $setOnInsert: {
          key,
          clientId: input.clientId,
          date: input.date,
          kind: input.kind,
          contentId: input.contentId,
          recipient: input.recipient,
          title: input.title,
          status: "pending",
        },
      },
      { upsert: true },
    );
  } catch (error) {
    if (!duplicate(error)) throw error;
  }

  await waitForAutomation();
  const now = new Date();
  const claimed = await AutomationDelivery.findOneAndUpdate(
    {
      key,
      $or: [
        { status: { $in: ["pending", "failed"] } },
        { status: "sending", leaseUntil: { $lte: now } },
      ],
    },
    { $set: { status: "sending", leaseUntil: new Date(now.getTime() + 5 * 60_000) }, $inc: { attempts: 1 } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    const existing = await AutomationDelivery.findOne({ key }).lean();
    if (existing?.status === "sent") return false;
    throw new Error("This Telegram delivery is already being sent");
  }

  const renew = setInterval(() => {
    void AutomationDelivery.updateOne(
      { _id: claimed._id, status: "sending" },
      { $set: { leaseUntil: new Date(Date.now() + 5 * 60_000) } },
    ).catch(() => undefined);
  }, 30_000);
  renew.unref?.();

  const onPartSent = async (part: number, messageId: number) => {
    await AutomationDelivery.updateOne(
      { _id: claimed._id },
      { $set: { sentParts: part }, $push: { messageIds: messageId } },
    );
  };

  try {
    if (input.kind === "post") {
      await sendDraftForApproval(input.contentId, input.recipient, {
        startPart: claimed.sentParts ?? 0,
        onPartSent,
        beforeSend: () => waitForAutomation(),
      });
    } else {
      const parts = splitTelegramMessage(input.text ?? "");
      for (let index = claimed.sentParts ?? 0; index < parts.length; index += 1) {
        await waitForAutomation();
        const result = await telegramApi<{ message_id: number }>("sendMessage", {
          chat_id: input.recipient,
          text: parts[index],
          link_preview_options: { is_disabled: true },
        });
        await onPartSent(index + 1, result.message_id);
      }
    }
    await AutomationDelivery.updateOne(
      { _id: claimed._id },
      { $set: { status: "sent", sentAt: new Date() }, $unset: { error: "", leaseUntil: "" } },
    );
    if (input.kind === "newsletter") {
      await Newsletter.updateOne({ _id: input.contentId }, { $set: { sentAt: new Date() } });
    }
    await recordLiveEvent({
      clientId: input.clientId,
      workflowRunId: input.workflowRunId,
      workflowType: input.kind === "newsletter" ? "newsletter" : "daily-content",
      from: input.kind === "newsletter" ? "newsletter-writer" : "editorial-quality",
      to: "telegram",
      platform: input.platform,
      topic: input.title,
      status: "completed",
      summary: `Delivered to Telegram: ${input.title}`,
    });
    return true;
  } catch (error) {
    const message = redact(error instanceof Error ? error.message : "Telegram delivery failed");
    await AutomationDelivery.updateOne(
      { _id: claimed._id },
      { $set: { status: "failed", error: message }, $unset: { leaseUntil: "" } },
    );
    await recordLiveEvent({
      clientId: input.clientId,
      workflowRunId: input.workflowRunId,
      from: input.kind === "newsletter" ? "newsletter-writer" : "editorial-quality",
      to: "telegram",
      status: "failed",
      summary: `Telegram delivery failed: ${input.title}`,
      error: message,
    });
    throw error;
  } finally {
    clearInterval(renew);
  }
}

/** Uses the latest revision of each draft so superseded text is not delivered. */
export async function latestDrafts(clientId: string, topicIds: unknown[]) {
  const drafts = await ContentDraft.find({ clientId, topicId: { $in: topicIds } })
    .sort({ revisionNumber: -1 })
    .lean();
  const seen = new Set<string>();
  return drafts.filter((draft) => {
    const key = `${String(draft.topicId)}:${draft.platform}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
