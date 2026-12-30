import type { ApprovalStatus, GenerationStatus, Platform, PublishingStatus } from "@/types";

/** LinkedIn's limit applies to the shared post. */
export const MAX_POST_LENGTH = 3000;
/** Marks posts written under the consultant editorial standard. */
export const EDITORIAL_VERSION = 2;
export const ALL_PLATFORMS: Platform[] = ["linkedin", "facebook"];

export function dailyKeyFor(clientId: unknown, date: string): string {
  return `${String(clientId)}:${date}`;
}

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Platforms a post is meant for. Records from before shared posts carry one platform. */
export function postPlatforms(post: { platforms?: readonly string[] | null; platform?: string | null }): Platform[] {
  const list = (post.platforms?.length ? post.platforms : post.platform ? [post.platform] : ALL_PLATFORMS).filter(
    (item): item is Platform => item === "facebook" || item === "linkedin",
  );
  return list.length ? [...list] : [...ALL_PLATFORMS];
}

export function platformsLabel(post: { platforms?: readonly string[] | null; platform?: string | null }): string {
  return postPlatforms(post)
    .map((platform) => (platform === "linkedin" ? "LinkedIn" : "Facebook"))
    .join(" and ");
}

export interface PostStates {
  generationStatus?: GenerationStatus;
  approvalStatus?: ApprovalStatus;
  publishingStatus?: PublishingStatus;
}

/**
 * The separate generation, approval and publishing states that go with a
 * lifecycle status. Every status change is written through this mapping.
 */
export function statesFor(status: string): PostStates {
  switch (status) {
    case "generating":
    case "pending_review":
      return { generationStatus: "generating", approvalStatus: "pending" };
    case "fact_check_failed":
    case "safety_failed":
    case "quality_failed":
      return { generationStatus: "failed", approvalStatus: "pending" };
    case "pending_approval":
      return { generationStatus: "completed", approvalStatus: "pending" };
    case "revision_requested":
    case "regenerating":
      // The previous approval state stays until the new version is saved.
      return { generationStatus: "generating" };
    case "approved":
      return { generationStatus: "completed", approvalStatus: "approved" };
    case "rejected":
      return { generationStatus: "completed", approvalStatus: "rejected" };
    case "published":
    case "manually_published":
      return { generationStatus: "completed", approvalStatus: "approved", publishingStatus: "published" };
    default:
      return {};
  }
}

export type DisplayStatus = "pending" | "approved" | "rejected" | "published";

export function displayStatus(post: {
  status?: string | null;
  approvalStatus?: string | null;
  publishingStatus?: string | null;
}): DisplayStatus {
  if (post.publishingStatus === "published" || post.status === "published" || post.status === "manually_published") {
    return "published";
  }
  const approval = post.approvalStatus ?? statesFor(post.status ?? "").approvalStatus;
  if (approval === "approved") return "approved";
  if (approval === "rejected") return "rejected";
  return "pending";
}

/** Matches posts that no publisher is currently sending. */
export function notPublishing(now = new Date()) {
  return { publishLockUntil: { $not: { $gt: now } } };
}

export function notImproving(now = new Date()) {
  return {
    $or: [
      { "improvement.status": { $ne: "running" } },
      { "improvement.expiresAt": { $lte: now } },
      { "improvement.expiresAt": null },
    ],
  };
}

/** Platforms a post actually went out on. */
export function publishedPlatforms(post: {
  publishedPlatform?: string | null;
  platforms?: readonly string[] | null;
  platform?: string | null;
}): Platform[] {
  const listed = (post.publishedPlatform ?? "").split(",").filter((item): item is Platform => item === "facebook" || item === "linkedin");
  return listed.length ? listed : postPlatforms(post);
}
