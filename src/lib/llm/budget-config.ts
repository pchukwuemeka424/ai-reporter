import { DESK_AGENTS } from "@/config/defaults";

export const COST_AGENTS: Array<{ key: string; label: string }> = [
  ...DESK_AGENTS.map(({ key, label }) => ({ key, label })),
  { key: "newsletter-writer", label: "Newsletter Writer" },
  { key: "embeddings", label: "Knowledge Base Embeddings" },
  { key: "other", label: "Other AI Calls" },
];

export type CostPeriod = "daily" | "monthly";

export interface ModelPrice {
  model: string;
  inputPerMillion: number;
  outputPerMillion: number;
}

export interface AgentCostLimit {
  limitUsd: number;
  period: CostPeriod;
}

export interface CostSettings {
  dailyLimitUsd: number | null;
  monthlyLimitUsd: number | null;
  agentLimits: Record<string, AgentCostLimit>;
  modelPrices: ModelPrice[];
}

export interface CostOverview {
  settings: CostSettings;
  timezone: string;
  dailySpentUsd: number;
  monthlySpentUsd: number;
  reservedUsd: number;
  automationLimitUsd: number;
  automationSpentUsd: number;
  agents: Array<{ key: string; label: string; dailySpentUsd: number; monthlySpentUsd: number; reservedUsd: number }>;
  models: Array<{ model: string; inputPerMillion: number; outputPerMillion: number }>;
}

export function defaultCostSettings(): CostSettings {
  return { dailyLimitUsd: null, monthlyLimitUsd: null, agentLimits: {}, modelPrices: [] };
}
