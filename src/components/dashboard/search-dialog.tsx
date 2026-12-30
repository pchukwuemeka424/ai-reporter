"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { DASHBOARD_NAV } from "@/components/dashboard/nav";
import { useClient, withClientId } from "@/components/dashboard/client-context";
import { apiGet } from "@/lib/api/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function SearchDialog() {
  const router = useRouter();
  const { clientId } = useClient();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const topics = useQuery({
    queryKey: ["search-topics", clientId],
    enabled: open && Boolean(clientId),
    queryFn: () => apiGet<{ items: Array<{ _id: string; title: string; description: string }> }>(withClientId("/api/topics?limit=40", clientId)),
  });
  const drafts = useQuery({
    queryKey: ["search-drafts", clientId],
    enabled: open && Boolean(clientId),
    queryFn: () =>
      apiGet<{ items: Array<{ _id: string; fullContent: string; scheduledDate?: string; topicId?: { title?: string } }> }>(
        withClientId("/api/content?limit=40", clientId),
      ),
  });

  const needle = query.trim().toLowerCase();
  const pages = useMemo(
    () =>
      DASHBOARD_NAV.flatMap((group) =>
        group.items
          .filter((item) => !needle || item.label.toLowerCase().includes(needle) || (group.label ?? "").toLowerCase().includes(needle))
          .map((item) => ({ ...item, group: group.label ?? "Menu" })),
      ),
    [needle],
  );
  const topicHits = (topics.data?.items ?? []).filter(
    (item) => needle && (item.title.toLowerCase().includes(needle) || item.description.toLowerCase().includes(needle)),
  );
  const draftHits = (drafts.data?.items ?? []).filter(
    (item) =>
      needle &&
      (item.fullContent.toLowerCase().includes(needle) || (item.topicId?.title ?? "").toLowerCase().includes(needle)),
  );

  function go(href: string) {
    setOpen(false);
    setQuery("");
    router.push(href);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hidden h-10 w-full max-w-xl items-center gap-2 rounded-full border border-[#e4ebf3] bg-white px-4 text-sm text-muted-foreground shadow-xs sm:flex dark:bg-card"
      >
        <Search className="size-4" />
        <span className="flex-1 text-left">Search topics, content, sources...</span>
        <kbd className="rounded-md border bg-muted px-1.5 py-0.5 text-[10px] font-medium">⌘ K</kbd>
      </button>
      <button
        type="button"
        className="inline-flex size-9 items-center justify-center rounded-full border bg-white sm:hidden"
        onClick={() => setOpen(true)}
        aria-label="Search"
      >
        <Search className="size-4" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-3 p-4 sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Search</DialogTitle>
            <DialogDescription>Find pages, topics, and draft content.</DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search topics, content, sources..."
          />
          <div className="max-h-80 space-y-3 overflow-y-auto">
            <ul className="space-y-1">
              {pages.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted"
                      onClick={() => go(item.href)}
                    >
                      <Icon className="size-4 text-muted-foreground" />
                      <span className="flex-1">{item.label}</span>
                      <span className="text-xs text-muted-foreground">{item.group}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {topicHits.length > 0 ? (
              <div>
                <div className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Topics</div>
                <ul className="space-y-1">
                  {topicHits.slice(0, 6).map((item) => (
                    <li key={item._id}>
                      <button
                        type="button"
                        className="flex w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => go("/dashboard/pillars")}
                      >
                        {item.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {draftHits.length > 0 ? (
              <div>
                <div className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Content</div>
                <ul className="space-y-1">
                  {draftHits.slice(0, 6).map((item) => (
                    <li key={item._id}>
                      <button
                        type="button"
                        className="flex w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => go(`/dashboard/studio?post=${item._id}`)}
                      >
                        <span className="line-clamp-2">{item.scheduledDate ? `${item.scheduledDate} · ` : ""}{item.topicId?.title ?? item.fullContent}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {pages.length === 0 && topicHits.length === 0 && draftHits.length === 0 ? (
              <p className="px-2 py-4 text-sm text-muted-foreground">No matching results.</p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
