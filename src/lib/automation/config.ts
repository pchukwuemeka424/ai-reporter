export const SCHEDULE_KEYS = [
  "research",
  "generatePosts",
  "generateNewsletter",
  "sendPosts",
  "sendNewsletter",
] as const;

export type ScheduleKey = (typeof SCHEDULE_KEYS)[number];

export interface ScheduleSetting {
  enabled: boolean;
  time: string;
  /** Occurrences before the latest schedule change are not triggered retroactively. */
  since?: string;
}

export interface AutomationSettings {
  enabled: boolean;
  timezone: string;
  schedules: Record<ScheduleKey, ScheduleSetting>;
  newsletterProvider: "cheapinference" | "openrouter" | "openai" | "anthropic" | "ollama" | "custom";
  newsletterModel: string;
  telegramRecipient: string;
  dailyBudgetUsd: number;
  activatedAt?: string;
}

export const SCHEDULE_LABELS: Record<ScheduleKey, string> = {
  research: "Refresh research feeds",
  generatePosts: "Generate daily posts",
  generateNewsletter: "Prepare research newsletter",
  sendPosts: "Send posts to Telegram",
  sendNewsletter: "Send newsletter to Telegram",
};

export const DEFAULT_SCHEDULES: Record<ScheduleKey, ScheduleSetting> = {
  research: { enabled: true, time: "00:00" },
  generatePosts: { enabled: true, time: "06:00" },
  generateNewsletter: { enabled: true, time: "07:00" },
  sendPosts: { enabled: true, time: "08:00" },
  sendNewsletter: { enabled: true, time: "08:15" },
};

export function cronPattern(key: ScheduleKey, time: string): string {
  const [hour, minute] = time.split(":").map(Number);
  if (key === "research") {
    const hours = [0, 4, 8, 12, 16, 20].map((offset) => (hour + offset) % 24).sort((a, b) => a - b);
    return `${minute} ${hours.join(",")} * * *`;
  }
  return `${minute} ${hour} * * *`;
}
