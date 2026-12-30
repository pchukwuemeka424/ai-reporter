"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useClient } from "@/components/dashboard/client-context";
import type { LiveEvent, LiveMessage } from "@/lib/live/types";

type Connection = "connecting" | "connected" | "disconnected";

let liveConnected = false;

/** Polling is used only while the WebSocket is unavailable. */
export function fallbackPolling<T extends number | false>(interval: T): T | false {
  return liveConnected ? false : interval;
}

interface LiveContextValue {
  connection: Connection;
  events: LiveEvent[];
  syncVersion: number;
}

const LiveContext = createContext<LiveContextValue>({ connection: "connecting", events: [], syncVersion: 0 });

const MODEL_QUERIES: Record<string, string[]> = {
  AgentRun: ["agents", "overview", "report", "costs"],
  LlmUsage: ["costs", "automation"],
  CostControl: ["costs"],
  WorkflowRun: ["agents", "overview", "automation", "calendar"],
  ScheduledJob: ["agents", "overview", "automation", "topic-job", "calendar", "jobs"],
  ContentDraft: ["jobs", "drafts", "draft", "approvals-board", "approvals-count", "overview", "post-scores", "post-improvement", "calendar", "search-drafts", "report", "analytics", "pillars-board"],
  ContentApproval: ["approvals-board", "approvals-count", "drafts", "draft"],
  Topic: ["overview", "calendar", "research", "pillars-board", "search-topics", "topics", "topic-ideas"],
  Publication: ["publications", "calendar", "overview", "drafts", "draft", "analytics", "report"],
  ResearchSource: ["research", "overview"],
  ResearchSourceRegistry: ["research"],
  IngestionRun: ["research", "overview", "automation"],
  ResearchDocument: ["research", "knowledge"],
  KnowledgeDocument: ["knowledge", "knowledge-document"],
  ContentPillar: ["pillars", "pillars-board"],
  ContentAnalytics: ["analytics", "report", "overview"],
  EditorialFeedback: ["draft", "drafts"],
  SystemSettings: ["settings", "automation", "health", "overview", "costs"],
  Client: ["clients", "client", "team", "overview", "automation"],
  SocialAccount: ["social", "integrations"],
  AuditLog: ["audit"],
  AutomationJob: ["automation"],
  AutomationDelivery: ["automation"],
  Newsletter: ["automation", "live"],
  SignOffLink: ["draft", "drafts"],
  Worker: ["health", "worker-health", "automation"],
};

export function LiveProvider({ children }: { children: ReactNode }) {
  const { clientId } = useClient();
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<Connection>("connecting");
  const [eventState, setEventState] = useState<{ clientId: string; events: LiveEvent[] }>({ clientId: "", events: [] });
  const [syncVersion, setSyncVersion] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Set<string>>(new Set());
  const all = useRef(false);

  const flush = useCallback(() => {
    timer.current = null;
    const models = new Set(pending.current);
    const refreshAll = all.current;
    pending.current.clear();
    all.current = false;
    const keys = new Set<string>();
    let unknown = false;
    for (const model of models) {
      const mapped = MODEL_QUERIES[model];
      if (mapped) mapped.forEach((key) => keys.add(key));
      else unknown = true;
    }
    void queryClient.invalidateQueries({
      predicate: (query) => {
        const key = String(query.queryKey[0] ?? "");
        if (key === "llm-models") return models.has("SystemSettings") && refreshAll;
        if (key === "live") return refreshAll || models.has("WorkflowRun");
        if (refreshAll || unknown) return true;
        return keys.has(key);
      },
    });
  }, [queryClient]);

  useEffect(() => {
    if (!clientId) return;
    let disposed = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let lastMessage = Date.now();

    const schedule = (model?: string) => {
      if (model) pending.current.add(model);
      else all.current = true;
      if (!timer.current) timer.current = setTimeout(flush, 1200);
    };

    const setStatus = (status: Connection) => {
      liveConnected = status === "connected";
      if (!disposed) setConnection(status);
    };

    const pendingChanges = pending.current;
    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live?clientId=${encodeURIComponent(clientId)}`);
      socket = ws;
      lastMessage = Date.now();

      ws.onmessage = (message) => {
        if (disposed) return;
        lastMessage = Date.now();
        let data: LiveMessage;
        try {
          data = JSON.parse(String(message.data)) as LiveMessage;
        } catch {
          return;
        }
        if (data.type === "ready") {
          attempts = 0;
          setStatus("connected");
          schedule();
          setSyncVersion((value) => value + 1);
        } else if (data.type === "change") {
          schedule(data.model);
        } else if (data.type === "agent") {
          const event = data.event;
          if (event.clientId && event.clientId !== clientId) return;
          setEventState((previous) => {
            const existing = previous.clientId === clientId ? previous.events : [];
            if (existing.some((item) => item.id === event.id)) return previous;
            return { clientId, events: [...existing.slice(-499), event] };
          });
        }
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => {
        if (disposed || socket !== ws) return;
        setStatus("disconnected");
        const delay = Math.min(15_000, 1000 * 2 ** attempts) + Math.random() * 300;
        attempts += 1;
        retry = setTimeout(connect, delay);
      };
    };

    setStatus("connecting");
    connect();

    const watchdog = setInterval(() => {
      if (socket && Date.now() - lastMessage > 70_000) {
        lastMessage = Date.now();
        socket.close();
      }
    }, 15_000);

    const polling = setInterval(() => {
      if (!liveConnected && document.visibilityState === "visible") schedule();
    }, 10_000);

    const online = () => {
      if (!liveConnected && !disposed) {
        if (retry) clearTimeout(retry);
        retry = null;
        if (!socket || socket.readyState === WebSocket.CLOSED) connect();
      }
    };
    window.addEventListener("online", online);

    return () => {
      disposed = true;
      liveConnected = false;
      if (retry) clearTimeout(retry);
      clearInterval(watchdog);
      clearInterval(polling);
      window.removeEventListener("online", online);
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      pendingChanges.clear();
      all.current = false;
      socket?.close();
    };
  }, [clientId, flush]);

  return (
    <LiveContext.Provider
      value={{
        connection,
        events: eventState.clientId === clientId ? eventState.events : [],
        syncVersion,
      }}
    >
      {children}
    </LiveContext.Provider>
  );
}

export function useLive() {
  return useContext(LiveContext);
}
