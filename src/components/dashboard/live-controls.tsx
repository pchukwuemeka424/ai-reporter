"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLive } from "@/components/dashboard/live-context";
import { apiGet, apiSend } from "@/lib/api/client";
import { nodeLabel } from "@/lib/live/types";

export function AutomationToggle({ large = false }: { large?: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["automation", "state"],
    queryFn: () => apiGet<{ enabled: boolean }>("/api/automation/state"),
  });
  const mutation = useMutation({
    mutationFn: (enabled: boolean) => apiSend<{ enabled: boolean }>("/api/automation/state", "POST", { enabled }),
    onSuccess: (data) => {
      queryClient.setQueryData(["automation", "state"], data);
      void queryClient.invalidateQueries({ queryKey: ["automation"] });
    },
  });
  const enabled = query.data?.enabled;
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant={enabled === false ? "default" : "outline"}
        size={large ? "default" : "sm"}
        disabled={enabled === undefined || mutation.isPending}
        onClick={() => mutation.mutate(!enabled)}
        title={enabled ? "Stop all automated research, generation, delivery, and publishing" : "Run automation"}
      >
        {enabled === false ? <Play className="size-4" /> : <Pause className="size-4" />}
        <span className={large ? "" : "hidden sm:inline"}>
          {enabled === undefined ? "Automation" : enabled ? "Stop automation" : "Run automation"}
        </span>
        {!large && <span className="sr-only sm:hidden">{enabled ? "Stop automation" : "Run automation"}</span>}
      </Button>
      {mutation.error && <span role="alert" className="text-xs text-red-600">{mutation.error.message}</span>}
    </div>
  );
}

export function LiveStatus() {
  const { connection, events } = useLive();
  const latest = events[events.length - 1];
  const label = connection === "connected" ? "Live" : connection === "connecting" ? "Connecting" : "Reconnecting";
  return (
    <Link
      href="/dashboard/live"
      className="flex min-w-0 items-center gap-2 rounded-full border px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted"
      title={latest ? `${nodeLabel(latest.from)} → ${nodeLabel(latest.to)}: ${latest.summary}` : "Open live agent communication"}
    >
      <span
        className={`size-2 shrink-0 rounded-full ${
          connection === "connected" ? "bg-emerald-500" : connection === "connecting" ? "bg-amber-500" : "bg-red-500"
        }`}
      />
      <span className="hidden sm:inline">{label}</span>
      <span className="sr-only sm:hidden">{label}</span>
      {latest && <span className="hidden max-w-40 truncate xl:inline">· {nodeLabel(latest.to)}</span>}
    </Link>
  );
}
