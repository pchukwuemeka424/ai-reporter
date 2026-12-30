"use client";

import { format } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, Clock3, Loader2, X } from "lucide-react";
import { displayStatus, platformsLabel, postPlatforms, type DisplayStatus } from "@/lib/content/post-state";
import { cn } from "@/lib/utils";

export interface PostStateFields {
  status: string;
  scheduledDate?: string | null;
  approvalStatus?: string | null;
  approvalSource?: string | null;
  approvedAt?: string | null;
  publishingStatus?: string | null;
  generationStatus?: string | null;
  error?: string | null;
  platform?: string | null;
  platforms?: string[] | null;
}

export const STATUS_STYLES: Record<DisplayStatus, { label: string; badge: string; card: string; icon: typeof Check }> = {
  pending: { label: "Pending", badge: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200", card: "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40", icon: Clock3 },
  approved: { label: "Approved", badge: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200", card: "border-blue-300 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/40", icon: Check },
  rejected: { label: "Rejected", badge: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200", card: "border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/40", icon: X },
  published: { label: "Published", badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200", card: "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40", icon: CheckCircle2 },
};

export const FAILED_STATUSES = ["fact_check_failed", "safety_failed", "quality_failed"];

export function isRevising(status?: string | null) {
  return status === "regenerating" || status === "revision_requested";
}

export function formatPostDate(date?: string | null, pattern = "EEE d MMM yyyy") {
  return date ? format(new Date(`${date}T12:00:00`), pattern) : "No date";
}

export function sourceLabel(source?: string | null) {
  return source === "telegram" ? "Telegram" : source === "dashboard" ? "Dashboard" : "";
}

export function platformLabel(platform: string) {
  return platform === "linkedin" ? "LinkedIn" : platform === "facebook" ? "Facebook" : platform;
}

export function StatusBadge({ post, compact }: { post: PostStateFields; compact?: boolean }) {
  const style = STATUS_STYLES[displayStatus(post)];
  const revising = isRevising(post.status);
  const Icon = revising ? Loader2 : style.icon;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full font-medium whitespace-nowrap", compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-xs", style.badge)}>
      <Icon className={cn(compact ? "size-2.5" : "size-3", revising && "animate-spin")} />
      {revising ? (post.status === "regenerating" ? "Regenerating" : "Rewriting") : FAILED_STATUSES.includes(post.status) ? "Failed review" : style.label}
    </span>
  );
}

export function PlatformMarks({ post }: { post: { platform?: string | null; platforms?: string[] | null } }) {
  return (
    <span className="inline-flex items-center gap-0.5" title={platformsLabel(post)} aria-label={platformsLabel(post)}>
      {postPlatforms(post).map((platform) => (
        <span
          key={platform}
          aria-hidden
          className={cn("inline-flex size-4 items-center justify-center rounded-full text-[8px] font-bold text-white", platform === "linkedin" ? "bg-[#0a66c2]" : "bg-[#1877f2]")}
        >
          {platform === "linkedin" ? "in" : "f"}
        </span>
      ))}
    </span>
  );
}

/** Date, status, platforms and where the approval came from. */
export function PostMeta({ post }: { post: PostStateFields }) {
  const shown = displayStatus(post);
  const source = shown === "approved" || shown === "published" ? sourceLabel(post.approvalSource) : "";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
      <StatusBadge post={post} />
      <span className="font-medium text-foreground">{formatPostDate(post.scheduledDate)}</span>
      <span className="inline-flex items-center gap-1.5">
        <PlatformMarks post={post} />
        {platformsLabel(post)}
      </span>
      {source ? (
        <span>
          Approved via {source}
          {post.approvedAt ? ` on ${format(new Date(post.approvedAt), "d MMM, HH:mm")}` : ""}
        </span>
      ) : null}
      {shown === "approved" && post.publishingStatus === "scheduled" ? <span>Scheduled to publish</span> : null}
      {post.publishingStatus === "failed" ? <span className="text-destructive">Publishing failed</span> : null}
    </div>
  );
}

export function PostError({ error }: { error?: string | null }) {
  if (!error) return null;
  return <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm break-words">{error}</p>;
}

const POST_QUERIES = ["calendar", "jobs", "drafts", "draft", "approvals-board", "approvals-count", "overview", "post-scores", "post-improvement", "publications", "search-drafts", "report", "analytics"];

/** Refreshes every view that shows posts. */
export function useRefreshPosts(clientId: string) {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all(POST_QUERIES.map((key) => queryClient.invalidateQueries({ queryKey: [key, clientId] })));
  };
}
