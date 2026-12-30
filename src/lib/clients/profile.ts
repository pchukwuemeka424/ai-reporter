import {
  DEFAULT_AUDIENCE,
  DEFAULT_BRAND_VOICE,
  DEFAULT_REGION,
  DEFAULT_TECHNICAL_DEPTH,
  LEGACY_AUDIENCES,
  LEGACY_BRAND_VOICES,
} from "@/config/defaults";
import { MAX_POST_LENGTH } from "@/lib/content/post-state";
import type { ClientDocument } from "@/models/Client";
import type { ClientProfile, Platform } from "@/types";

export function isGlobalRegion(value: string | null | undefined): boolean {
  const region = value?.trim().toLowerCase();
  return !region || ["global", "worldwide", "international", "world", "anywhere", "none"].includes(region);
}

function regionOf(value: string | null | undefined): string {
  return isGlobalRegion(value) ? DEFAULT_REGION : value!.trim();
}

function voiceOf(value: string | null | undefined): string {
  const voice = value?.trim();
  return !voice || LEGACY_BRAND_VOICES.includes(voice) ? DEFAULT_BRAND_VOICE : voice;
}

function audienceOf(value: string | null | undefined): string {
  const audience = value?.trim();
  return !audience || LEGACY_AUDIENCES.includes(audience) ? DEFAULT_AUDIENCE : audience;
}

/** A topic can name its own country and audience. Everything else stays the client's. */
export function profileForTopic(
  profile: ClientProfile,
  topic: { country?: string | null; audience?: string | null },
): ClientProfile {
  return {
    ...profile,
    regionalRelevance: topic.country?.trim() ? regionOf(topic.country) : profile.regionalRelevance,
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
    audience: audienceOf(client.audience),
    bannedPhrases: client.bannedPhrases ?? [],
    callToAction: client.callToAction || "",
    pillarKeys: client.pillarKeys ?? [],
    platforms,
    approvers: client.approvers ?? [],
    dailyTopicCount: 1,
    topicRepeatDays: client.topicRepeatDays ?? 90,
    regionalRelevance: regionOf(client.regionalRelevance),
    technicalDepth: client.technicalDepth || DEFAULT_TECHNICAL_DEPTH,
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
  long: { min: 400, max: MAX_POST_LENGTH },
} as const;
