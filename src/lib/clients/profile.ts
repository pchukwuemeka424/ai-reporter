import type { ClientDocument } from "@/models/Client";
import type { ClientProfile, Platform } from "@/types";

export function profileFromClient(client: ClientDocument): ClientProfile {
  const platforms = (client.platforms?.length ? client.platforms : ["facebook", "linkedin"]) as Platform[];
  return {
    clientId: String(client._id),
    name: client.name,
    timezone: client.timezone || "Europe/London",
    brandVoice: client.brandVoice || "professional and educational",
    audience: client.audience || "business leaders and everyday users",
    bannedPhrases: client.bannedPhrases ?? [],
    callToAction: client.callToAction || "",
    pillarKeys: client.pillarKeys ?? [],
    platforms,
    approvers: client.approvers ?? [],
    dailyTopicCount: client.dailyTopicCount ?? 1,
    topicRepeatDays: client.topicRepeatDays ?? 90,
    regionalRelevance: client.regionalRelevance || "global",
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
