import { addDays } from "date-fns";
import { formatInTimeZone, fromZonedTime, toZonedTime } from "date-fns-tz";

export interface PostingSlot {
  platform?: string | null;
  weekday: number;
  time: string;
}

/** Next free slot for this platform, at least two minutes from now, in the client's timezone. */
export function nextPostingSlot(
  slots: PostingSlot[],
  platform: string,
  timezone: string,
  taken: Date[],
  now = new Date(),
): Date | null {
  const relevant = slots.filter((slot) => !slot.platform || slot.platform === platform);
  if (relevant.length === 0) return null;
  const takenKeys = new Set(taken.map((date) => date.toISOString()));
  const earliest = now.getTime() + 2 * 60 * 1000;

  for (let offset = 0; offset < 21; offset += 1) {
    const day = addDays(now, offset);
    const localDate = formatInTimeZone(day, timezone, "yyyy-MM-dd");
    const weekday = toZonedTime(fromZonedTime(`${localDate}T12:00:00`, timezone), timezone).getDay();
    for (const slot of relevant
      .filter((item) => item.weekday === weekday)
      .sort((a, b) => a.time.localeCompare(b.time))) {
      const instant = fromZonedTime(`${localDate}T${slot.time}:00`, timezone);
      if (instant.getTime() < earliest) continue;
      if (takenKeys.has(instant.toISOString())) continue;
      return instant;
    }
  }
  return null;
}

export const DEFAULT_PUBLISH_TIME = "09:00";

/**
 * When to publish on the post's own date. Uses a configured slot for that
 * weekday or the default time. If that time has passed today, publishes
 * shortly. Returns null when the date itself has passed.
 */
export function publishTimeOn(
  date: string,
  slots: PostingSlot[],
  platform: string,
  timezone: string,
  now = new Date(),
): Date | null {
  const today = formatInTimeZone(now, timezone, "yyyy-MM-dd");
  if (date < today) return null;
  const earliest = new Date(now.getTime() + 2 * 60 * 1000);
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const times = slots
    .filter((slot) => slot.weekday === weekday && (!slot.platform || slot.platform === platform))
    .map((slot) => slot.time)
    .sort();
  for (const time of times.length ? times : [DEFAULT_PUBLISH_TIME]) {
    const instant = fromZonedTime(`${date}T${time}:00`, timezone);
    if (instant >= earliest) return instant;
  }
  return earliest;
}
