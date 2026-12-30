"use client";

import { FormEvent, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Loader2 } from "lucide-react";
import { apiGet, apiSend } from "@/lib/api/client";
import { shiftDate } from "@/lib/content/post-state";
import { withClientId } from "@/components/dashboard/client-context";
import { formatPostDate, useRefreshPosts } from "@/components/dashboard/post-status";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorNote, useAction } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";

export interface QueuedJob {
  jobId: string;
  duplicate: boolean;
  status: string;
  date: string;
}

export function queuedMessage(job: QueuedJob) {
  return job.duplicate
    ? `A post for ${formatPostDate(job.date)} is already being generated.`
    : `Generating a post for ${formatPostDate(job.date)}. It appears once it passes review.`;
}

export function useNextFreeDate(clientId: string, enabled = true) {
  return useQuery({
    queryKey: ["jobs", clientId],
    enabled: Boolean(clientId) && enabled,
    queryFn: () => apiGet<{ nextFreeDate: string | null }>(withClientId("/api/jobs", clientId)),
  });
}

/** Starts generation for one free date, on a subject chosen by the desk or by the person. */
export function GeneratePostDialog({
  clientId,
  open,
  onOpenChange,
  date,
  today,
  pillars,
  onQueued,
}: {
  clientId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date?: string;
  today?: string;
  pillars: Array<{ key: string; name: string }>;
  onQueued: (message: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open ? (
          <GenerateForm
            clientId={clientId}
            initialDate={date}
            today={today || format(new Date(), "yyyy-MM-dd")}
            pillars={pillars}
            onCancel={() => onOpenChange(false)}
            onQueued={(message) => {
              onOpenChange(false);
              onQueued(message);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function GenerateForm({
  clientId,
  initialDate,
  today,
  pillars,
  onCancel,
  onQueued,
}: {
  clientId: string;
  initialDate?: string;
  today: string;
  pillars: Array<{ key: string; name: string }>;
  onCancel: () => void;
  onQueued: (message: string) => void;
}) {
  const free = useNextFreeDate(clientId, !initialDate);
  const refresh = useRefreshPosts(clientId);
  const action = useAction();
  const [chosen, setChosen] = useState(initialDate ?? "");
  const [custom, setCustom] = useState(false);
  const [form, setForm] = useState({ title: "", description: "", pillarKey: pillars[0]?.key ?? "", sourceUrl: "" });
  const date = chosen || free.data?.nextFreeDate || "";
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((current) => ({ ...current, [key]: event.target.value }));

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run("generate", async () => {
      let job: QueuedJob;
      if (custom) {
        const topic = await apiSend<{ _id: string }>(withClientId("/api/topics", clientId), "POST", {
          title: form.title,
          description: form.description,
          pillarKey: form.pillarKey,
        });
        job = await apiSend<QueuedJob>(withClientId(`/api/topics/${topic._id}/generate`, clientId), "POST", { date, sourceUrl: form.sourceUrl.trim() });
      } else {
        job = await apiSend<QueuedJob>(withClientId("/api/jobs", clientId), "POST", { date });
      }
      await refresh();
      onQueued(queuedMessage(job));
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Generate a post</DialogTitle>
        <DialogDescription>One post per day, shared by LinkedIn and Facebook. It is saved only after it passes review.</DialogDescription>
      </DialogHeader>
      <ErrorNote error={action.error} />
      <div className="grid gap-2">
        <Label htmlFor="generate-date">Date</Label>
        <Input id="generate-date" type="date" required min={today} max={shiftDate(today, 90)} value={date} onChange={(event) => setChosen(event.target.value)} />
        {!initialDate && free.data?.nextFreeDate && date === free.data.nextFreeDate ? <p className="text-xs text-muted-foreground">This is the next free date.</p> : null}
      </div>
      <div className="grid gap-2">
        <Label htmlFor="generate-mode">Subject</Label>
        <NativeSelect id="generate-mode" className="w-full" value={custom ? "custom" : "auto"} onChange={(event) => setCustom(event.target.value === "custom")}>
          <option value="auto">Let the desk choose</option>
          <option value="custom">I will choose the subject</option>
        </NativeSelect>
      </div>
      {custom ? (
        <>
          <div className="grid gap-2">
            <Label htmlFor="topic-title">Title</Label>
            <Input id="topic-title" value={form.title} onChange={set("title")} required minLength={4} maxLength={160} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="topic-description">What the post should cover</Label>
            <Textarea id="topic-description" value={form.description} onChange={set("description")} required minLength={8} maxLength={2000} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="topic-pillar">Category</Label>
            <NativeSelect id="topic-pillar" className="w-full" value={form.pillarKey} onChange={set("pillarKey")} required>
              {pillars.map((pillar) => (
                <option key={pillar.key} value={pillar.key}>
                  {pillar.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="topic-source">Source link (optional)</Label>
            <Input id="topic-source" type="url" placeholder="https://" value={form.sourceUrl} onChange={set("sourceUrl")} />
          </div>
        </>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={action.pending !== null || !date}>
          {action.pending ? <Loader2 className="animate-spin" /> : null}
          {action.pending ? "Starting…" : "Generate"}
        </Button>
      </DialogFooter>
    </form>
  );
}
