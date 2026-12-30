import { wrapUntrustedContent } from "@/lib/security/prompt";
import { logger } from "@/lib/logging/logger";
import { ContentDraft } from "@/models/ContentDraft";
import { EditorialFeedback } from "@/models/EditorialFeedback";
import { EDITORIAL_VERSION } from "@/lib/content/post-state";

const clip = (text: string | null | undefined, max: number) => (text ?? "").trim().slice(0, max);

/** Recent corrections and approved posts for this client, used only as guidance on style. */
export async function loadStyleMemory(clientId: string): Promise<string> {
  try {
    // Posts written before the consultant standard are not used as examples.
    const current = await ContentDraft.find({ clientId, editorialVersion: EDITORIAL_VERSION })
      .sort({ updatedAt: -1 })
      .limit(50)
      .select("_id")
      .lean();
    if (!current.length) return "";
    const [feedback, approved] = await Promise.all([
      EditorialFeedback.find({ clientId, status: "completed", draftId: { $in: current.map((item) => item._id) } })
        .sort({ createdAt: -1 })
        .limit(3)
        .select("originalContent revisedContent revisionInstructions reviewerFeedback")
        .lean(),
      ContentDraft.find({
        clientId,
        editorialVersion: EDITORIAL_VERSION,
        status: { $in: ["approved", "published", "manually_published"] },
      })
        .sort({ updatedAt: -1 })
        .limit(2)
        .select("fullContent")
        .lean(),
    ]);

    const parts: string[] = [];
    if (feedback.length) {
      parts.push(
        wrapUntrustedContent(
          "RECENT_EDITORIAL_FEEDBACK",
          feedback
            .map((item) =>
              [
                `Editor's instruction: ${clip(item.revisionInstructions, 600)}`,
                item.reviewerFeedback ? `Feedback: ${clip(item.reviewerFeedback, 400)}` : "",
                `Before: ${clip(item.originalContent, 1200)}`,
                item.revisedContent ? `After: ${clip(item.revisedContent, 1200)}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            )
            .join("\n\n"),
        ),
      );
    }
    if (approved.length) {
      parts.push(
        wrapUntrustedContent(
          "APPROVED_POSTS",
          approved.map((item) => clip(item.fullContent, 1800)).join("\n\n---\n\n"),
        ),
      );
    }
    if (!parts.length) return "";
    return [
      "Use the following previous work only to learn this client's preferred style. Do not copy its wording, reuse its facts, or repeat its opening, structure or argument. Current editorial standards take priority.",
      ...parts,
    ].join("\n\n");
  } catch (error) {
    logger.warn({ err: error, clientId }, "Could not load previous editorial feedback");
    return "";
  }
}
