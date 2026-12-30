import { LEGACY_BRAND_VOICES } from "@/config/defaults";
import type { ClientProfile } from "@/types";

export const MIN_WRITING_SCORE = 8;
/** Below this, a post is too shallow to publish whatever its other scores. */
export const MIN_DEPTH_SCORE = 65;

export const POST_STYLE =
  "Write one post that will be published unchanged on both LinkedIn and Facebook. It should read like an experienced consultant explaining something to another professional: measured, specific and conversational. Make the technical substance understandable to a capable non-specialist without oversimplifying it.";

/** Ways a post can be built. The strategist picks one that recent posts did not use. */
export const POST_FORMATS: Record<string, string> = {
  "mechanism-explained": "Start from a surprising behaviour, explain the mechanism behind it, then draw out what it means in practice.",
  "trade-off": "Set out a real decision between two defensible options, compare their costs, and say which conditions favour each.",
  "common-misconception": "State a widely held assumption, show where it breaks down, and offer a more accurate way to think about it.",
  "decision-guide": "Frame a decision the reader faces and walk through the few criteria that should settle it.",
  "implementation-lesson": "Describe where implementations usually go wrong, why that happens, and what experienced teams do differently.",
  "development-analysis": "Briefly state a verified current development, then spend most of the post on its implications and who should act.",
  "argued-position": "Take a clear, defensible position, support it with reasoning, acknowledge the strongest objection, and conclude.",
  "diagnostic": "Describe the observable signs of a problem and how a reader can check whether it applies to them.",
};

export const OPENING_STYLES = ["observation", "question", "technical-insight", "problem", "claim", "verified-fact"] as const;
export const CLOSING_STYLES = ["question", "takeaway", "recommendation", "implication"] as const;

/** Records whether the finished text really ends with a question, since a rewrite may drop or add one. */
export function actualStructure<T extends { closing?: string | null }>(structure: T, content: string, callToAction = ""): T {
  const body = (callToAction ? content.replace(callToAction, "") : content).trim();
  const asks = /\?["'”’)]*$/.test(body.split(/\n\s*\n/).at(-1)?.trim() ?? "");
  if (asks) return { ...structure, closing: "question" };
  return structure.closing === "question" ? { ...structure, closing: "takeaway" } : structure;
}

export const EDITORIAL_GUIDE = `Editorial standards.
Write grammatically correct, natural English that a senior practitioner would publish under their own name.
Develop one specific idea. Explain why it matters and how it works, using a practical example, a technical explanation or a concrete implication. Where relevant, cover trade-offs, risks, opportunities, implementation challenges or business impact.
Be measured. No hype, exaggerated claims, artificial enthusiasm, motivational language or exclamation marks.
Prefer precise, ordinary words. Keep necessary technical terms and make their meaning clear from context.
Let the structure follow the idea. Vary paragraph and sentence length, and connect paragraphs into one argument.
Avoid generic scene-setting introductions and conclusions that merely restate the post.
A discussion question is optional. Use one only when it invites a substantive answer from the reader's experience.
Include a statistic only when it appears in the supplied facts and directly supports the point.`;

export const PUBLICATION_RULES = `Never use a dash as punctuation: no em dash, en dash, or hyphen with spaces around it. Use a full stop, comma, or colon.
Do not use stock phrases or predictable AI expressions, or close substitutes for them. Examples: "Imagine a world", "Picture yourself", "In today's fast-paced digital world", "ever-evolving landscape", "The future is here", "Let's dive in", "Unlock the power", "game changer", "It's important to note", "At the end of the day", "not a question of if but when", "Embrace the future", "The possibilities are endless", "Here's what you need to know", "Let that sink in", "Think about it", "In conclusion", "Stay ahead of the curve", "delve", "leverage", "navigate the complexities", "it's not just X, it's Y", "The bottom line", "Thoughts?".
Write in prose. No title, headings, bold or markdown, and no emojis. Use a short list only when the content truly is a list, with at most four items.
Vendors, products and international standards may be named when relevant. Do not paste source links into the post. Sources are stored separately.
Use at most three hashtags, or none.`;

export const TITLE_RULES =
  "Write a specific, grammatically correct title that names the subject plainly. Avoid clickbait, vague labels and awkward compressed phrases.";

export function describeBrandVoice(voice: string): string {
  const key = voice.trim().toLowerCase();
  if (!key || LEGACY_BRAND_VOICES.includes(key) || key === "professional educational") {
    return "An experienced technology and cybersecurity consultant: analytical, measured and practical.";
  }
  return voice;
}

export function spellingRule(profile: Pick<ClientProfile, "regionalRelevance">): string {
  const region = profile.regionalRelevance?.trim().toLowerCase() ?? "";
  if (["united states", "usa", "us"].includes(region)) return "Use American spelling consistently.";
  if (["united kingdom", "uk", "ireland", "australia"].includes(region)) return "Use British spelling consistently.";
  return "Use one spelling convention consistently throughout the post.";
}

/** The geographic scope for one piece. */
export function regionRule(allowed: readonly string[] = []): string {
  if (allowed.length) {
    return `Geographic scope: this subject may refer to ${allowed.join(", ")} where relevant. Do not bring in any other country, national law, regulator or currency.`;
  }
  return "Geographic scope: global. Do not name a country, nationality, city, currency, national or regional law, regulator or government agency, even if the source material does. Keep the underlying point in internationally applicable terms. International standards and well-known vendors or products are fine.";
}

export function lengthRule(length: ClientProfile["postLength"]): string {
  if (length === "short") return "Short: about 100 to 170 words, under 1200 characters.";
  if (length === "long") return "Long: about 320 to 430 words, strictly under 2900 characters.";
  return "Medium: about 180 to 300 words, under 2400 characters.";
}

/** Formats available for the next post, excluding those used most recently. */
export function availableFormats(recent: readonly string[], breaking = false): string[] {
  const all = Object.keys(POST_FORMATS).filter((format) => breaking || format !== "development-analysis");
  const avoid = new Set(recent.slice(0, 3));
  const fresh = all.filter((format) => !avoid.has(format));
  return fresh.length ? fresh : all;
}
