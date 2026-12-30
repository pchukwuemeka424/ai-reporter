"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarClock, Check, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { displayStatus, MAX_POST_LENGTH, shiftDate } from "@/lib/content/post-state";
import { withClientId } from "@/components/dashboard/client-context";
import { fallbackPolling } from "@/components/dashboard/live-context";
import { WritingBadge } from "@/components/dashboard/writing-score";
import {
  FAILED_STATUSES,
  formatPostDate,
  isRevising,
  platformLabel,
  PostError,
  PostMeta,
  useRefreshPosts,
  type PostStateFields,
} from "@/components/dashboard/post-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

interface PanelPost extends PostStateFields {
  _id: string;
  title?: string;
  topicId?: { title?: string } | null;
  fullContent: string;
  hashtags?: string[];
  revisionNumber?: number;
  editorialNotes?: string;
  sourceReferences?: Array<{ title?: string; url?: string; publisher?: string }>;
  qualityScores?: { total?: number; depth?: number; writingScore?: number };
  scoring?: { outdated?: boolean };
}

interface PanelData {
  draft: PanelPost;
  publications: Array<{ _id: string; platform: string; status: string; scheduledFor: string; externalUrl?: string; error?: string }>;
}

export function CharCount({ text }: { text: string }) {
  const length = text.trimEnd().length;
  return (
    <span className={cn("text-xs tabular-nums", length > MAX_POST_LENGTH ? "font-medium text-destructive" : "text-muted-foreground")}>
      {length.toLocaleString("en")} / {MAX_POST_LENGTH.toLocaleString("en")} characters
    </span>
  );
}

export function DeletePostDialog({
  open,
  onOpenChange,
  date,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date?: string | null;
  pending: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete this post?</DialogTitle>
          <DialogDescription>
            The post for {formatPostDate(date)} will be removed and any scheduled publication cancelled. The date becomes free for a post you generate yourself. The daily scheduler will leave it empty.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Keep post
          </Button>
          <Button variant="destructive" disabled={pending} onClick={onConfirm}>
            {pending ? "Deleting…" : "Delete post"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PostPanel({
  clientId,
  postId,
  today,
  onClose,
  onDeleted,
}: {
  clientId: string;
  postId: string | null;
  today: string;
  onClose: () => void;
  onDeleted?: (message: string) => void;
}) {
  return (
    <Sheet open={Boolean(postId)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        {postId ? <PanelBody key={postId} clientId={clientId} postId={postId} today={today} onDeleted={onDeleted ?? onClose} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function PanelBody({ clientId, postId, today, onDeleted }: { clientId: string; postId: string; today: string; onDeleted: (message: string) => void }) {
  const url = withClientId(`/api/content/${postId}`, clientId);
  const refresh = useRefreshPosts(clientId);
  const action = useAction();
  const [editing, setEditing] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const query = useQuery({
    queryKey: ["draft", clientId, postId],
    queryFn: () => apiGet<PanelData>(url),
    refetchInterval: (current) => fallbackPolling(isRevising(current.state.data?.draft.status) ? 4000 : false),
  });
  const post = query.data?.draft;

  if (!post) {
    return (
      <SheetHeader className="gap-3 pr-12">
        <SheetTitle>Post</SheetTitle>
        <SheetDescription className="sr-only">Post details</SheetDescription>
        {query.error ? <ErrorNote error={query.error} /> : <LoadingNote label="Loading post…" />}
      </SheetHeader>
    );
  }

  const shown = displayStatus(post);
  const revising = isRevising(post.status);
  const failed = FAILED_STATUSES.includes(post.status);
  const reviewable = post.status === "pending_approval" || failed;
  const editable = reviewable || post.status === "approved";
  const busy = action.pending !== null;
  const publications = (query.data?.publications ?? []).filter((item) => item.status !== "cancelled");

  const decide = (decision: string, done: string) =>
    void action.run(decision, async () => {
      await apiSend(withClientId(`/api/content/${postId}/decision`, clientId), "POST", { decision });
      await refresh();
      return done;
    });

  return (
    <>
      <SheetHeader className="gap-3 border-b pr-12">
        <SheetTitle className="text-lg leading-snug">{post.title || post.topicId?.title || "Post"}</SheetTitle>
        <SheetDescription className="sr-only">Post for {formatPostDate(post.scheduledDate)}</SheetDescription>
        <PostMeta post={post} />
      </SheetHeader>

      <div className="flex flex-col gap-4 p-4">
        <ErrorNote error={action.error} />
        <SuccessNote message={action.message} />
        <PostError error={post.error} />
        {revising ? <LoadingNote label="Writing a new version. The current text stays until the new one passes review." /> : null}
        {failed ? <PostError error={`This post did not pass its checks and cannot be approved. ${post.editorialNotes ?? ""}`} /> : null}

        {editing !== null ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void action.run("edit", async () => {
                await apiSend(url, "PATCH", { fullContent: editing });
                setEditing(null);
                await refresh();
                return post.status === "approved" ? "Saved. The edited post needs approval again." : "Saved.";
              });
            }}
          >
            <Label htmlFor="panel-text">Post text</Label>
            <Textarea id="panel-text" className="min-h-80 leading-6" value={editing} onChange={(event) => setEditing(event.target.value)} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CharCount text={editing} />
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || editing.trimEnd().length > MAX_POST_LENGTH}>
                  {action.pending === "edit" ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </div>
            {post.status === "approved" ? <p className="text-xs text-muted-foreground">Saving an edit returns this post to pending approval.</p> : null}
          </form>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {post.status === "pending_approval" ? (
                <Button className="bg-emerald-600 text-white hover:bg-emerald-700" disabled={busy} onClick={() => decide("approve", "Approved.")}>
                  <Check />
                  {action.pending === "approve" ? "Approving…" : "Approve"}
                </Button>
              ) : null}
              {reviewable ? (
                <Button variant="outline" disabled={busy} onClick={() => decide("reject", "Rejected. You can regenerate it for a new version.")}>
                  <X />
                  Reject
                </Button>
              ) : null}
              {editable ? (
                <Button variant="outline" disabled={busy} onClick={() => setEditing(post.fullContent)}>
                  <Pencil />
                  Edit
                </Button>
              ) : null}
              {reviewable || post.status === "rejected" ? (
                <Button variant="outline" disabled={busy} onClick={() => decide("regenerate", "A new version is being written.")}>
                  <RefreshCw />
                  Regenerate
                </Button>
              ) : null}
              {shown !== "published" && !revising ? (
                <Button variant="outline" disabled={busy} onClick={() => setMoving(moving === null ? (post.scheduledDate && post.scheduledDate >= today ? post.scheduledDate : today) : null)}>
                  <CalendarClock />
                  Move
                </Button>
              ) : null}
              <Button variant="destructive" disabled={busy} onClick={() => setConfirmDelete(true)}>
                <Trash2 />
                Delete
              </Button>
            </div>

            {moving !== null ? (
              <form
                className="flex flex-wrap items-end gap-2 rounded-lg border p-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void action.run("move", async () => {
                    await apiSend(url, "PATCH", { scheduledDate: moving });
                    setMoving(null);
                    await refresh();
                    return `Moved to ${formatPostDate(moving)}.`;
                  });
                }}
              >
                <div className="grid gap-1.5">
                  <Label htmlFor="panel-date">New date</Label>
                  <Input id="panel-date" type="date" required min={today} max={today ? shiftDate(today, 90) : undefined} value={moving} onChange={(event) => setMoving(event.target.value)} />
                </div>
                <Button type="submit" disabled={busy || !moving || moving === post.scheduledDate}>
                  {action.pending === "move" ? "Moving…" : "Move post"}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setMoving(null)}>
                  Cancel
                </Button>
              </form>
            ) : null}

            <p className="text-sm leading-7 break-words whitespace-pre-wrap">{post.fullContent}</p>
            {post.hashtags?.length ? <p className="text-sm text-[#1d4ed8] dark:text-blue-300">{post.hashtags.join(" ")}</p> : null}
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              {typeof post.qualityScores?.total === "number" ? <span>Quality {Math.round(post.qualityScores.total)}/100</span> : null}
              {typeof post.qualityScores?.depth === "number" ? <span>Depth {Math.round(post.qualityScores.depth)}/100</span> : null}
              <WritingBadge score={post.qualityScores?.writingScore} outdated={post.scoring?.outdated} />
              <CharCount text={post.fullContent} />
              {(post.revisionNumber ?? 1) > 1 ? <span>Version {post.revisionNumber}</span> : null}
            </div>
          </>
        )}

        {publications.length ? (
          <section className="border-t pt-3">
            <h3 className="mb-2 text-sm font-medium">Publishing</h3>
            <ul className="space-y-1.5 text-sm">
              {publications.map((item) => (
                <li key={item._id}>
                  <span className="font-medium">{platformLabel(item.platform)}</span>: {item.status.replaceAll("_", " ")}, {format(new Date(item.scheduledFor), "d MMM, HH:mm")}
                  {item.externalUrl ? (
                    <a href={item.externalUrl} target="_blank" rel="noreferrer" className="ml-2 text-[#1d4ed8] underline">
                      View
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {post.sourceReferences?.length ? (
          <section className="border-t pt-3">
            <h3 className="mb-2 text-sm font-medium">Sources</h3>
            <ul className="space-y-1.5 text-sm">
              {post.sourceReferences.map((source, index) => (
                <li key={`${source.url}-${index}`}>
                  {source.url ? (
                    <a href={source.url} target="_blank" rel="noreferrer" className="text-[#1d4ed8] hover:underline dark:text-blue-300">
                      {source.title || source.url}
                    </a>
                  ) : (
                    source.title
                  )}
                  {source.publisher ? <span className="text-muted-foreground"> · {source.publisher}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <Link href={`/dashboard/studio?post=${postId}`} className="text-sm text-[#1d4ed8] hover:underline dark:text-blue-300">
          Open in Content Studio
        </Link>
      </div>

      <DeletePostDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        date={post.scheduledDate}
        pending={action.pending === "delete"}
        onConfirm={() =>
          void action.run("delete", async () => {
            try {
              await apiSend(url, "DELETE");
            } finally {
              setConfirmDelete(false);
            }
            onDeleted(`The post for ${formatPostDate(post.scheduledDate)} was deleted.`);
            await refresh();
          })
        }
      />
    </>
  );
}
