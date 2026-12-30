import { createHash } from "node:crypto";

/** The exact text a person approves and the publisher sends. */
export function composePostText(draft: { fullContent: string }): string {
  return draft.fullContent.replace(/\s+$/g, "");
}

export function hashPostText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Case, punctuation, spacing and typography do not make a post different. */
export function normalisePostText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, "")
    .replace(/[^\p{L}\p{N}%]+/gu, " ")
    .trim();
}

export function fingerprintPostText(text: string): string {
  return hashPostText(normalisePostText(text));
}
