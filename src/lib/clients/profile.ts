import { DEFAULT_BRAND_VOICE, DEFAULT_COUNTRY, LEGACY_BRAND_VOICE } from "@/config/defaults";
import type { ClientDocument } from "@/models/Client";
import type { ClientProfile, Platform } from "@/types";

function regionOf(value: string | null | undefined): string {
  const region = value?.trim();
  return !region || region.toLowerCase() === "global" ? DEFAULT_COUNTRY : region;
}

function voiceOf(value: string | null | undefined): string {
  const voice = value?.trim();
  return !voice || voice === LEGACY_BRAND_VOICE ? DEFAULT_BRAND_VOICE : voice;
}

/** A topic can name its own country and audience. Everything else stays the client's. */
export function profileForTopic(
  profile: ClientProfile,
  topic: { country?: string | null; audience?: string | null },
): ClientProfile {
  return {
    ...profile,
    regionalRelevance: topic.country?.trim() || profile.regionalRelevance,
    audience: topic.audience?.trim() || profile.audience,
  };
}

export function profileFromClient(client: ClientDocument): ClientProfile {
  const platforms = (client.platforms?.length ? client.platforms : ["facebook", "linkedin"]) as Platform[];
  return {
    clientId: String(client._id),
    name: client.name,
    timezone: client.timezone || "Europe/London",
    brandVoice: voiceOf(client.brandVoice),
    audience: client.audience || "business leaders, security-aware professionals, parents, and educators",
    bannedPhrases: client.bannedPhrases ?? [],
    callToAction: client.callToAction || "",
    pillarKeys: client.pillarKeys ?? [],
    platforms,
    approvers: client.approvers ?? [],
    dailyTopicCount: client.dailyTopicCount ?? 1,
    topicRepeatDays: client.topicRepeatDays ?? 90,
    regionalRelevance: regionOf(client.regionalRelevance),
    technicalDepth: client.technicalDepth || "accessible",
    postLength: client.postLength || "medium",
    hashtags: client.hashtags ?? [],
    qualityMinimumScore: client.qualityMinimumScore ?? 80,
    generationHour: client.generationHour ?? 6,
    generationMinute: client.generationMinute ?? 0,
    active: client.active !== false,
    publishingPaused: Boolean(client.publishingPaused),
  };
}

export const POST_LENGTH_LIMITS = {
  short: { min: 280, max: 1200 },
  medium: { min: 280, max: 2500 },
  long: { min: 400, max: 5000 },
} as const;
