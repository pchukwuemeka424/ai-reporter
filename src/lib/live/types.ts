export const LIVE_CHANNEL = "ai-risk-desk:live";

export interface LiveEvent {
  id: string;
  clientId?: string;
  workflowRunId?: string;
  executionId?: string;
  from?: string;
  to: string;
  status: "running" | "completed" | "failed" | "skipped" | "paused" | "waiting";
  workflowType?: string;
  topic?: string;
  platform?: string;
  summary: string;
  model?: string;
  durationMs?: number;
  costUsd?: number;
  error?: string;
  createdAt: string;
}

export type LiveMessage =
  | { type: "agent"; event: LiveEvent }
  | { type: "change"; model: string; clientId?: string }
  | { type: "ready" }
  | { type: "ping" };

export const NODE_LABELS: Record<string, string> = {
  scheduler: "Scheduler",
  ingestion: "Research Feeds",
  "assignment-editor": "Assignment Editor",
  "topic-strategist": "Topic Strategist",
  "desk-research": "Desk Research",
  "research-verification": "Research Verification",
  "risk-analysis": "Technology Analyst",
  "editorial-standards": "Editorial Standards",
  "professional-desk": "Consultant Writer",
  "natural-voice": "Facebook Writer (retired)",
  "copy-editor": "Copy Editor",
  "fact-checker": "Fact Checker",
  "safety-compliance": "Safety & Compliance",
  "editorial-quality": "Editorial Quality",
  telegram: "Telegram",
  publishing: "Social Publishing",
  "newsletter-writer": "Newsletter Writer",
  editor: "Editor",
  halt: "Stopped Topic",
};

export function nodeLabel(key?: string): string {
  if (!key) return "";
  return NODE_LABELS[key] ?? key;
}
