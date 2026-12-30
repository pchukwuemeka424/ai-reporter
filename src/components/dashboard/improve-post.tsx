"use client";

import { fallbackPolling } from "@/components/dashboard/live-context";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, WandSparkles } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { withClientId } from "@/components/dashboard/client-context";
import { Button } from "@/components/ui/button";
import type { ImprovementState } from "@/lib/content/improvement";
import { cn } from "@/lib/utils";

export function ImprovePost({
  clientId,
  draftId,
  state: suppliedState,
  disabled = false,
  disabledReason,
  onCompleted,
  onStarted,
  className,
}: {
  clientId: string;
  draftId: string;
  state?: ImprovementState;
  disabled?: boolean;
  disabledReason?: string;
  onCompleted?: (resultDraftId: string) => void | Promise<void>;
  onStarted?: (draftId: string) => void;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const url = withClientId(`/api/content/${draftId}/improve`, clientId);
  const query = useQuery({
    queryKey: ["post-improvement", clientId, draftId],
    enabled: Boolean(clientId && draftId && !suppliedState),
    queryFn: () => apiGet<ImprovementState>(url),
    refetchInterval: (current) => fallbackPolling(current.state.data?.status === "running" ? 3000 : false),
  });
  const state = suppliedState ?? query.data;
  const previous = useRef<{ draftId: string; status: string } | null>(null);
  const completed = useRef(onCompleted);

  useEffect(() => {
    completed.current = onCompleted;
  }, [onCompleted]);

  useEffect(() => {
    if (!state) return;
    const before = previous.current;
    previous.current = { draftId, status: state.status };
    if (before?.draftId === draftId && before.status === "running" && state.status !== "running") {
      void Promise.all(
        ["post-scores", "drafts", "draft", "approvals-board", "approvals-count", "publications", "calendar", "overview"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key, clientId] }),
        ),
      );
      if (state.status === "completed" && state.resultDraftId) {
        void completed.current?.(state.resultDraftId);
      }
    }
  }, [state, draftId, clientId, queryClient]);

  async function start() {
    if (!state || starting) return;
    if (
      state.postStatus === "approved" &&
      !window.confirm(
        "Improve this approved post? If the improvement succeeds, its scheduled publication will be cancelled and the new version will wait for your approval.",
      )
    ) {
      return;
    }
    setStarting(true);
    setError("");
    try {
      await apiSend(url, "POST");
      onStarted?.(draftId);
      previous.current = { draftId, status: "running" };
      queryClient.setQueryData<ImprovementState>(["post-improvement", clientId, draftId], {
        ...state,
        status: "running",
        canImprove: false,
        message: "Improving the post using the reviewer's feedback…",
      });
      if (suppliedState) {
        await queryClient.invalidateQueries({ queryKey: ["post-scores", clientId] });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start improving this post.");
    } finally {
      setStarting(false);
    }
  }

  if (!state) {
    return query.error ? <p className="text-xs text-destructive">Could not load the improvement option.</p> : null;
  }

  const running = starting || state.status === "running";
  if (!running && !state.canImprove && state.status === "idle") return null;

  return (
    <div className={cn("space-y-2", className)}>
      {running || state.canImprove ? (
        <Button
          type="button"
          variant="outline"
          className="border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8] hover:bg-[#dbeafe] dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200"
          disabled={disabled || running || !state.canImprove}
          onClick={() => void start()}
          title="Rewrite this post using the reviewer's feedback and score the new version"
        >
          {running ? <Loader2 className="animate-spin" /> : <WandSparkles />}
          {running ? "Improving…" : "Improve post"}
        </Button>
      ) : null}
      {disabled && disabledReason ? <p className="text-xs text-muted-foreground">{disabledReason}</p> : null}
      {state.message ? (
        <p
          role="status"
          className={cn(
            "text-xs break-words",
            state.status === "failed" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
          )}
        >
          {state.message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Keeps tracking an improvement when the original post disappears from the current view. */
export function ImprovementTracker({
  clientId,
  draftId,
  onCompleted,
  onFinished,
}: {
  clientId: string;
  draftId: string;
  onCompleted: (resultDraftId: string) => void | Promise<void>;
  onFinished: () => void;
}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["post-improvement", clientId, draftId],
    enabled: Boolean(clientId && draftId),
    queryFn: () => apiGet<ImprovementState>(withClientId(`/api/content/${draftId}/improve`, clientId)),
    refetchInterval: () => fallbackPolling(3000),
  });
  const callbacks = useRef({ onCompleted, onFinished });
  useEffect(() => {
    callbacks.current = { onCompleted, onFinished };
  });
  const handled = useRef("");
  const state = query.data;

  useEffect(() => {
    if (!state || state.status === "running" || state.status === "idle") return;
    const key = `${draftId}:${state.status}:${state.resultDraftId ?? ""}`;
    if (handled.current === key) return;
    handled.current = key;
    void (async () => {
      await Promise.all(
        ["post-scores", "drafts", "draft", "approvals-board", "approvals-count", "publications", "calendar", "overview"].map((name) =>
          queryClient.invalidateQueries({ queryKey: [name, clientId] }),
        ),
      );
      if (state.status === "completed" && state.resultDraftId) {
        await callbacks.current.onCompleted(state.resultDraftId);
      }
      callbacks.current.onFinished();
    })();
  }, [state, draftId, clientId, queryClient]);

  return null;
}
