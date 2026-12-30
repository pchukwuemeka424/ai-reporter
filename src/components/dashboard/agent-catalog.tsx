"use client";

import type { CSSProperties } from "react";
import {
  Alarm,
  Binoculars,
  ChartLineUp,
  ClipboardText,
  Compass,
  LightbulbFilament,
  ListChecks,
  MagicWand,
  Medal,
  Newspaper,
  PenNib,
  Prohibit,
  Robot,
  RssSimple,
  SealCheck,
  ShareNetwork,
  ShieldCheck,
  TelegramLogo,
  UserCircleGear,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import type { LiveEvent } from "@/lib/live/types";

export type FlowKind = "daily" | "revision" | "newsletter";

export interface AgentInfo {
  icon: PhosphorIcon;
  color: string;
  category: string;
  description: string;
  input: string;
  output: string;
}

export const AGENT_INFO: Record<string, AgentInfo> = {
  scheduler: {
    icon: Alarm,
    color: "#f97316",
    category: "Trigger",
    description: "Starts one workflow per day at the scheduled time. Days that already have a post are skipped.",
    input: "Daily schedule",
    output: "Workflow start",
  },
  editor: {
    icon: UserCircleGear,
    color: "#f97316",
    category: "Manual trigger",
    description: "Starts a manual run for a free date or sends an existing post back with revision instructions.",
    input: "Editor request",
    output: "Topic or revision brief",
  },
  ingestion: {
    icon: RssSimple,
    color: "#0ea5e9",
    category: "Data collection",
    description: "Collects recent articles and source material from research feeds for the agents to examine.",
    input: "Research feeds",
    output: "Source material",
  },
  "assignment-editor": {
    icon: ClipboardText,
    color: "#8b5cf6",
    category: "AI agent",
    description: "Chooses one focused subject backed by evidence, rotating across technology, cybersecurity and AI categories.",
    input: "Recent research",
    output: "Topic assignment",
  },
  "topic-strategist": {
    icon: LightbulbFilament,
    color: "#eab308",
    category: "AI agent",
    description: "Turns a topic you provide into scored angles, so you can choose the direction for research.",
    input: "Your topic",
    output: "Scored angles",
  },
  "desk-research": {
    icon: Binoculars,
    color: "#3b82f6",
    category: "AI agent",
    description: "Extracts evidence from the collected sources and summarizes the findings for the assigned topic.",
    input: "Assignment and sources",
    output: "Research summary",
  },
  "research-verification": {
    icon: SealCheck,
    color: "#14b8a6",
    category: "Decision",
    description: "Confirms the research against its sources. Current news and vulnerabilities need a recent, reliable source. Unsupported topics stop here.",
    input: "Research and evidence",
    output: "Verified facts or stop",
  },
  "risk-analysis": {
    icon: ChartLineUp,
    color: "#6366f1",
    category: "AI agent",
    description: "Explains how the subject works, its trade-offs, opportunities, business impact and implementation challenges.",
    input: "Verified facts",
    output: "Technical analysis",
  },
  "editorial-standards": {
    icon: Compass,
    color: "#a855f7",
    category: "AI agent",
    description: "Picks one central idea and a structure that differs from recent posts.",
    input: "Analysis and audience",
    output: "Writing brief",
  },
  "professional-desk": {
    icon: PenNib,
    color: "#2563eb",
    category: "AI writer",
    description: "Writes one consultant-style post, shared by LinkedIn and Facebook.",
    input: "Facts and writing brief",
    output: "Draft post",
  },
  "copy-editor": {
    icon: MagicWand,
    color: "#ec4899",
    category: "AI editor",
    description: "Edits the draft for grammar, clarity and natural English while preserving its facts.",
    input: "Draft post",
    output: "Edited draft",
  },
  "fact-checker": {
    icon: ListChecks,
    color: "#10b981",
    category: "Quality check",
    description: "Rejects unsupported statistics, incidents, research and invented client stories. Established technical explanation is accepted.",
    input: "Edited draft and evidence",
    output: "Fact-check results",
  },
  "safety-compliance": {
    icon: ShieldCheck,
    color: "#f43f5e",
    category: "Quality check",
    description: "Reviews the draft alongside the fact checker and blocks unsafe, operational or exploitative content.",
    input: "Edited draft",
    output: "Safety results",
  },
  "editorial-quality": {
    icon: Medal,
    color: "#f59e0b",
    category: "Decision",
    description: "Scores depth, accuracy and originality, and flags generic phrasing, hype and mixed subjects. A post that passes is saved for approval; others return to the writer.",
    input: "Draft and review results",
    output: "Approval, revision or stop",
  },
  telegram: {
    icon: TelegramLogo,
    color: "#0891b2",
    category: "Human approval",
    description: "Delivers the saved post for human approval. The same decision can be made in the dashboard.",
    input: "Reviewed post",
    output: "Approval decision",
  },
  publishing: {
    icon: ShareNetwork,
    color: "#22c55e",
    category: "Output",
    description: "Publishes the same approved text to each connected LinkedIn and Facebook account on the post's date.",
    input: "Approved posts",
    output: "Published posts",
  },
  "newsletter-writer": {
    icon: Newspaper,
    color: "#7c3aed",
    category: "AI writer",
    description: "Turns recent research into a newsletter and sends it for review.",
    input: "Recent research",
    output: "Newsletter draft",
  },
  halt: {
    icon: Prohibit,
    color: "#64748b",
    category: "Stop",
    description: "Stops a topic when its evidence cannot be verified or a draft still fails review after the allowed revisions.",
    input: "Unverified or rejected content",
    output: "Reason for stopping",
  },
};

const FALLBACK: AgentInfo = {
  icon: Robot,
  color: "#475569",
  category: "Agent",
  description: "Processes the information received from the previous step and passes its result to the next agent.",
  input: "Previous agent output",
  output: "Processed result",
};

export function agentInfo(id: string): AgentInfo {
  return AGENT_INFO[id] ?? FALLBACK;
}

export type AgentMotion = "working" | "idle" | "failed" | "paused";

export function agentMotion(status?: string): AgentMotion {
  const value = (status ?? "").toLowerCase();
  if (value === "running" || value === "queued") return "working";
  if (value === "failed" || value === "timeout") return "failed";
  if (value === "paused") return "paused";
  return "idle";
}

export function AgentIcon({
  id,
  className = "size-9",
  iconClassName = "size-4",
  status,
}: {
  id: string;
  className?: string;
  iconClassName?: string;
  status?: string;
}) {
  const { icon: Icon, color } = agentInfo(id);
  return (
    <span
      aria-hidden="true"
      data-motion={status !== undefined ? agentMotion(status) : undefined}
      className={`ai-agent-icon inline-flex shrink-0 items-center justify-center rounded-xl ${className}`}
      style={{ "--agent-color": color } as CSSProperties}
    >
      <Icon className={iconClassName} weight="duotone" />
    </span>
  );
}

export const RUN_LABELS: Record<string, string> = {
  "daily-content": "Daily post",
  "manual-rerun": "Manual post",
  "manual-topic": "Chosen topic",
  "content-revision": "Revision",
  newsletter: "Newsletter",
  "research-ingestion": "Research",
};

export interface LivePayload {
  selected: string | null;
  selectedType: string | null;
  runs: Array<{
    id: string;
    type: string;
    status: string;
    startedAt: string;
    title: string;
    error: string | null;
  }>;
  events: LiveEvent[];
}

export function flowKind(type?: string | null): FlowKind {
  if (type === "content-revision") return "revision";
  if (type === "newsletter") return "newsletter";
  return "daily";
}

export interface GuideStep {
  nodes: string[];
  title: string;
  description: string;
}

const WRITING_STEPS: GuideStep[] = [
  {
    nodes: ["professional-desk"],
    title: "Write the post",
    description: AGENT_INFO["professional-desk"].description,
  },
  {
    nodes: ["copy-editor"],
    title: "Edit the draft",
    description: AGENT_INFO["copy-editor"].description,
  },
  {
    nodes: ["fact-checker", "safety-compliance"],
    title: "Check facts and safety",
    description: "After a duplicate check against earlier posts, the fact checker and safety reviewer examine the edited draft at the same time and pass their findings to editorial quality.",
  },
  {
    nodes: ["editorial-quality"],
    title: "Make the quality decision",
    description: AGENT_INFO["editorial-quality"].description,
  },
  {
    nodes: ["telegram"],
    title: "Request human approval",
    description: AGENT_INFO.telegram.description,
  },
  {
    nodes: ["publishing"],
    title: "Publish approved posts",
    description: AGENT_INFO.publishing.description,
  },
];

function step(id: string, title: string): GuideStep {
  return { nodes: [id], title, description: AGENT_INFO[id].description };
}

export const GUIDE_STEPS: Record<FlowKind, GuideStep[]> = {
  daily: [
    step("scheduler", "Start the workflow"),
    step("ingestion", "Collect research"),
    step("assignment-editor", "Choose a topic"),
    step("desk-research", "Research the topic"),
    step("research-verification", "Verify the evidence"),
    step("risk-analysis", "Analyse the subject"),
    step("editorial-standards", "Plan the editorial angle"),
    ...WRITING_STEPS,
  ],
  revision: [
    step("editor", "Request a revision"),
    {
      nodes: ["professional-desk"],
      title: "Rewrite the post",
      description: "The writer rewrites the post using the editor's instructions. A failed rewrite keeps the previous version.",
    },
    ...WRITING_STEPS.slice(1),
  ],
  newsletter: [
    step("scheduler", "Start the newsletter"),
    step("ingestion", "Collect research"),
    step("newsletter-writer", "Write the newsletter"),
    {
      nodes: ["telegram"],
      title: "Deliver the newsletter",
      description: "The finished newsletter is delivered through Telegram.",
    },
  ],
};

export function isTerminalRun(status?: string | null): boolean {
  return Boolean(status && ["completed", "failed", "cancelled", "canceled", "dead_letter"].includes(status));
}

export function executionKey(event: LiveEvent): string {
  return event.executionId ?? `${event.to}:${event.platform ?? ""}`;
}

export function deriveFlowState(events: LiveEvent[], runStatus?: string | null) {
  const latest = new Map<string, LiveEvent>();
  const active = new Map<string, LiveEvent>();
  for (const event of events) {
    latest.set(event.to, event);
    const key = executionKey(event);
    if (event.status === "running" || event.status === "paused") active.set(key, event);
    else active.delete(key);
    if (event.from && !latest.has(event.from)) {
      latest.set(event.from, { ...event, to: event.from, status: "completed", durationMs: undefined, model: undefined });
    }
  }
  if (isTerminalRun(runStatus)) {
    for (const [key, event] of active) {
      const current = latest.get(event.to);
      if (current && (current.status === "running" || current.status === "paused")) {
        latest.set(event.to, { ...current, status: runStatus === "failed" ? "failed" : "skipped" });
      }
      active.delete(key);
    }
  }
  const states = new Map<string, LiveEvent>(latest);
  for (const event of active.values()) states.set(event.to, event);
  return { states, active };
}

export const STATUS_LABELS: Record<string, string> = {
  idle: "Idle",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  skipped: "Skipped",
  paused: "Paused",
  waiting: "Waiting",
};

/** Turn structured agent output into readable text for the activity panels. */
export function readableSummary(summary: string): string {
  const text = summary.trim();
  const start = text.indexOf("{");
  if (start < 0) return text;

  const prefix = text.slice(0, start).trim();
  const json = text.slice(start);
  const parts: string[] = [];
  try {
    const parsed: unknown = JSON.parse(json);
    const visit = (value: unknown, key?: string) => {
      if (value == null || value === "") return;
      if (Array.isArray(value)) {
        if (value.length === 0) return;
        const items = value.map((item) => typeof item === "object" ? JSON.stringify(item) : String(item));
        parts.push(`${humanKey(key)}: ${items.join("; ")}`);
      } else if (typeof value === "object") {
        for (const [child, item] of Object.entries(value)) visit(item, child);
      } else {
        const formatted = typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
        parts.push(key ? `${humanKey(key)}: ${formatted}` : formatted);
      }
    };
    visit(parsed);
  } catch {
    // Stored summaries may be truncated in the middle of a JSON object.
    const pattern = /"([A-Za-z][\w]*)"\s*:\s*("(?:\\.|[^"\\])*(?:"|$)|true|false|null|-?\d+(?:\.\d+)?)/g;
    for (const match of json.matchAll(pattern)) {
      let value = match[2];
      if (value.startsWith('"')) {
        value = value.slice(1).replace(/"$/, "").replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      }
      if (!value || value === "null") continue;
      if (value === "true") value = "Yes";
      if (value === "false") value = "No";
      parts.push(`${humanKey(match[1])}: ${value}`);
    }
  }
  if (parts.length === 0) return text;
  return [prefix, parts.join(" · ")].filter(Boolean).join(" ");
}

function humanKey(key?: string): string {
  if (!key) return "";
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
