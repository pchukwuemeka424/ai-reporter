import type { ApprovalDecision, DraftStatus } from "@/types";

/** Failed drafts can be reworked or dropped, but never approved. */
const FAILED: DraftStatus[] = ["fact_check_failed", "safety_failed", "quality_failed"];

export function canApplyDecision(status: DraftStatus, decision: ApprovalDecision): boolean {
  if (decision === "view_sources") return true;
  if (status === "pending_approval") return true;
  // A rejected post stays rejected until someone asks for a new version.
  if (status === "rejected") return decision === "regenerate";
  return FAILED.includes(status) && decision !== "approve";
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
