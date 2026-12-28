export interface CalendarEventLike {
  title: string;
  date: string;
  status?: string;
  publications?: unknown[];
}

const STATUS_RANK: Record<string, number> = {
  published: 4,
  scheduled: 3,
  pending: 2,
  planned: 1,
};

export function normalizeCalendarTitle(title: string) {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

function eventScore(event: CalendarEventLike) {
  return (STATUS_RANK[event.status ?? "planned"] ?? 0) * 10 + (event.publications?.length ? 1 : 0);
}

function preferEvent<T extends CalendarEventLike>(current: T, candidate: T): T {
  const scoreDiff = eventScore(candidate) - eventScore(current);
  if (scoreDiff > 0) return candidate;
  if (scoreDiff < 0) return current;
  if (candidate.date < current.date) return candidate;
  return current;
}

/** Keep one calendar item per title, preferring the copy that is furthest along. */
export function uniqueCalendarEvents<T extends CalendarEventLike>(events: T[]): T[] {
  const kept = new Map<string, T>();
  for (const event of events) {
    const key = normalizeCalendarTitle(event.title);
    if (!key) continue;
    const current = kept.get(key);
    kept.set(key, current ? preferEvent(current, event) : event);
  }
  return [...kept.values()].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}
