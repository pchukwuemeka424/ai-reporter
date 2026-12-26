import type { ApprovalDecision, DraftStatus } from "@/types";

const TERMINAL: DraftStatus[] = ["approved", "rejected", "manually_published"];

export function canApplyDecision(status: DraftStatus, decision: ApprovalDecision): boolean {
  if (decision === "view_sources") return true;
  if (status === "pending_approval") return true;
  if (status === "revision_requested" && decision === "edit") return true;
  if (TERMINAL.includes(status)) return false;
  return false;
}

export function nextStatusForDecision(decision: ApprovalDecision): DraftStatus | null {
  switch (decision) {
    case "approve":
      return "approved";
    case "reject":
      return "rejected";
    case "edit":
      return "revision_requested";
    case "regenerate":
      return "regenerating";
    default:
      return null;
  }
}

export function assertIndependentPlatforms(
  facebookStatus: DraftStatus,
  linkedinStatus: DraftStatus,
): boolean {
  return facebookStatus !== undefined && linkedinStatus !== undefined;
}
