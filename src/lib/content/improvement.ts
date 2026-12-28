export interface ImprovementState {
  status: string;
  message: string;
  resultDraftId: string | null;
  canImprove: boolean;
  postStatus: string;
}

export const IMPROVABLE_STATUSES = [
  "pending_approval",
  "approved",
  "rejected",
  "fact_check_failed",
  "safety_failed",
  "quality_failed",
];

export function canImprovePost(status: string): boolean {
  return IMPROVABLE_STATUSES.includes(status);
}

export function isImproving(
  improvement?: { status?: string | null; expiresAt?: Date | string | null } | null,
): boolean {
  return (
    improvement?.status === "running" &&
    Boolean(improvement.expiresAt) &&
    new Date(improvement!.expiresAt!).getTime() > Date.now()
  );
}
