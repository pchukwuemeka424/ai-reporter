import { createHash } from "node:crypto";

/** The exact text a person approves and the publisher sends. */
export function composePostText(draft: { fullContent: string }): string {
  return draft.fullContent.replace(/\s+$/g, "");
}

export function hashPostText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
