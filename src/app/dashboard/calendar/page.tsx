"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  addDays,
  addMonths,
  addWeeks,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { apiGet, apiSend } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ErrorNote, LoadingNote, SuccessNote, useAction } from "@/components/ui/feedback";
import { useClient, withClientId } from "@/components/dashboard/client-context";

interface CalendarItem {
  _id: string;
  status: string;
  scheduledFor: string;
  platform: string;
  draft?: { fullContent: string; status: string } | null;
}

export default function CalendarPage() {
  const { clientId } = useClient();
  const [view, setView] = useState<"month" | "week">("month");
  const [cursor, setCursor] = useState(() => new Date());
  const range = useMemo(() => {
    const start = view === "month" ? startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 }) : startOfWeek(cursor, { weekStartsOn: 1 });
    const end = view === "month" ? endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 }) : endOfWeek(cursor, { weekStartsOn: 1 });
    return { start, end: addDays(end, 1), days: eachDayOfInterval({ start, end }) };
  }, [cursor, view]);

  const query = useQuery({
    queryKey: ["calendar", clientId, range.start.toISOString(), range.end.toISOString()],
    enabled: Boolean(clientId),
    queryFn: () =>
      apiGet<{ items: CalendarItem[]; waiting: Array<{ _id: string; platform: string; status: string; fullContent: string }> }>(
        withClientId(
          `/api/calendar?from=${encodeURIComponent(range.start.toISOString())}&to=${encodeURIComponent(range.end.toISOString())}`,
          clientId,
        ),
      ),
  });
  const action = useAction();

  function move(item: CalendarItem) {
    const next = window.prompt("New date and time (YYYY-MM-DD HH:MM)", format(new Date(item.scheduledFor), "yyyy-MM-dd HH:mm"));
    if (!next) return;
    const scheduledFor = new Date(next.replace(" ", "T"));
    if (Number.isNaN(scheduledFor.getTime())) return;
    void action.run("move", async () => {
      await apiSend(withClientId("/api/publications", clientId), "PATCH", {
        publicationId: item._id,
        scheduledFor: scheduledFor.toISOString(),
      });
      await query.refetch();
      return "Post moved.";
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Editorial Calendar</h1>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setCursor(view === "month" ? addMonths(cursor, -1) : addWeeks(cursor, -1))}>
            Previous
          </Button>
          <Button variant="secondary" onClick={() => setCursor(new Date())}>
            Today
          </Button>
          <Button variant="secondary" onClick={() => setCursor(view === "month" ? addMonths(cursor, 1) : addWeeks(cursor, 1))}>
            Next
          </Button>
          <Button variant={view === "month" ? "primary" : "secondary"} onClick={() => setView("month")}>
            Month
          </Button>
          <Button variant={view === "week" ? "primary" : "secondary"} onClick={() => setView("week")}>
            Week
          </Button>
        </div>
      </div>
      <ErrorNote error={query.error ?? action.error} />
      <SuccessNote message={action.message} />
      {query.isPending ? <LoadingNote label="Loading calendar…" /> : null}
      <p className="text-sm text-[#5b6b7c]">
        {view === "month" ? format(cursor, "MMMM yyyy") : `Week of ${format(range.start, "d MMMM yyyy")}`}
      </p>
      <div className={`grid gap-2 ${view === "month" ? "md:grid-cols-7" : "md:grid-cols-7"}`}>
        {range.days.map((day) => {
          const key = format(day, "yyyy-MM-dd");
          const items = (query.data?.items ?? []).filter((item) => format(new Date(item.scheduledFor), "yyyy-MM-dd") === key);
          return (
            <Card key={key} className="min-h-28 p-3">
              <div className="text-xs font-medium text-[#5b6b7c]">{format(day, "EEE d")}</div>
              <ul className="mt-2 space-y-2">
                {items.map((item) => (
                  <li key={item._id} className="rounded border border-[#d9e0e8] p-2 text-xs">
                    <div className="font-medium">
                      {format(new Date(item.scheduledFor), "HH:mm")} · {item.platform}
                    </div>
                    <div className="text-[#5b6b7c]">{item.status.replaceAll("_", " ")}</div>
                    <p className="mt-1 line-clamp-3">{item.draft?.fullContent}</p>
                    {item.status === "scheduled" ? (
                      <button className="mt-1 underline" onClick={() => move(item)}>
                        Reschedule
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>
      <Card>
        <CardTitle>Waiting for a slot or approval</CardTitle>
        <ul className="mt-3 space-y-2 text-sm">
          {(query.data?.waiting ?? []).map((draft) => (
            <li key={draft._id}>
              {draft.platform} · {draft.status.replaceAll("_", " ")} · {draft.fullContent.slice(0, 120)}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
