import type { ClientProfile, Platform } from "@/types";

export const MIN_WRITING_SCORE = 8;

export const PLATFORM_STYLE: Record<Platform, string> = {
  linkedin:
    "Write a LinkedIn post. Sound like an experienced professional talking to peers: informed, warm, and direct, never like a corporate briefing. Speak to decisions the reader makes at work.",
  facebook:
    "Write a Facebook post. Sound like a knowledgeable friend talking to a parent, teacher, or small business owner. Use everyday words and explain any technical term in a few words.",
};

export const EDITORIAL_GUIDE = `Editorial standards.
Write grammatically correct, natural English that a professional editor would publish. Every sentence must be complete and express a clear meaning.
Use everyday words and precise verbs. Make it clear who is doing each action, and make every pronoun refer to one clear noun.
Keep one primary audience, one main point, and a consistent point of view. The opening, example, advice, and closing question must all address that audience and fit together.
Explain any necessary technical term in plain words, or replace it with plain words. Give each paragraph one idea and connect paragraphs so the reader can follow the argument.
Remove repetition, vague claims, filler, and forced dramatic phrases. Use contractions where they sound natural.
Include a statistic only if it directly supports the main point and is understandable without naming its source. Otherwise leave it out.
Examples of corrections:
- "Your colleague's voice is no longer proof of your colleague." becomes "Hearing a familiar voice no longer proves who is calling."
- "A plausible story with urgency" becomes "a plausible, urgent request."
- "Confirm it out of band" becomes "Confirm it by calling a phone number you already trust."
- "The Familiar Voice Is No Longer Proof" becomes "Why a Familiar Voice Is No Longer Proof of Identity."`;

export const PUBLICATION_RULES = `Never use a dash as punctuation: no em dash, en dash, or hyphen with spaces around it. Use a full stop, comma, or colon.
Do not write "it's not just X, it's Y", lists of three for effect, rhetorical filler, or stock phrases such as "in today's digital landscape", "delve", "game changer", "ever-evolving", or "it's important to note".
Do not name a country, a city used to place the story in a country, a law tied to one country, a regulator, a public body, or any organisation. If the supplied material names one, keep the point and leave the name out. Write for any reader. Do not include source links or source names in the post. Sources are stored separately.
Do not recap a CVE bulletin or quote CVE numbers. Use at most three hashtags, or none.`;

export const TITLE_RULES =
  "Write a natural, grammatically correct title in plain English, using the words people normally use for the subject. Avoid awkward compressed phrases and vague labels.";

export function describeBrandVoice(voice: string): string {
  const key = voice.trim().toLowerCase();
  if (key === "professional-educational" || key === "professional educational") {
    return "Professional and educational: explain one useful idea accurately in plain, confident language, like an experienced specialist helping a colleague. Be warm and practical, and avoid jargon, lectures, and sales language.";
  }
  return voice;
}

export function spellingRule(profile: Pick<ClientProfile, "regionalRelevance">): string {
  const region = profile.regionalRelevance?.trim().toLowerCase() ?? "";
  return region === "united states" || region === "usa" || region === "us"
    ? "Use American spelling consistently."
    : "Use British spelling consistently.";
}

export function lengthRule(length: ClientProfile["postLength"]): string {
  if (length === "short") return "Short: about 90 to 160 words, between 280 and 1200 characters.";
  if (length === "long") return "Long: about 350 to 600 words, between 400 and 5000 characters.";
  return "Medium: about 180 to 320 words, between 280 and 2500 characters.";
}
