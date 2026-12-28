import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type { ScheduleKey } from "@/lib/automation/config";

export function localDate(now: Date, timezone: string): string {
  return formatInTimeZone(now, timezone, "yyyy-MM-dd");
}

export function atLocalTime(date: string, time: string, timezone: string): Date {
  return fromZonedTime(`${date}T${time}:00`, timezone);
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function occurrences(key: ScheduleKey, time: string, timezone: string, now: Date): Date[] {
  const today = localDate(now, timezone);
  const [hour, minute] = time.split(":").map(Number);
  const times =
    key === "research"
      ? [0, 4, 8, 12, 16, 20].map(
          (offset) => `${String((hour + offset) % 24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
        )
      : [time];
  const result: Date[] = [];
  for (const offset of [-1, 0, 1, 2]) {
    for (const item of times) result.push(atLocalTime(shiftDate(today, offset), item, timezone));
  }
  return result.sort((a, b) => a.getTime() - b.getTime());
}

export function latestOccurrence(key: ScheduleKey, time: string, timezone: string, now = new Date()): Date | null {
  const past = occurrences(key, time, timezone, now).filter((date) => date.getTime() <= now.getTime());
  const latest = past.at(-1) ?? null;
  if (!latest) return null;
  // Daily work only catches up within the current local day.
  if (key !== "research" && localDate(latest, timezone) !== localDate(now, timezone)) return null;
  return latest;
}

export function nextOccurrence(key: ScheduleKey, time: string, timezone: string, now = new Date()): Date | null {
  return occurrences(key, time, timezone, now).find((date) => date.getTime() > now.getTime()) ?? null;
}

export function isDue(occurrence: Date | null, activatedAt?: string): boolean {
  if (!occurrence || !activatedAt) return false;
  return occurrence.getTime() >= new Date(activatedAt).getTime();
}
