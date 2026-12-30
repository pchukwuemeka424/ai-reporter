interface MetricsRecord {
  draftId: unknown;
  platform?: string | null;
  publishedAt: Date;
  reactions?: number;
  comments?: number;
  shares?: number;
  impressions?: number;
  reach?: number;
  engagementRate?: number;
  createdAt?: Date;
}

const timeOf = (record: MetricsRecord) => record.createdAt?.getTime() ?? record.publishedAt.getTime();

/** The latest metrics for each post on each platform, keyed by `${draftId}:${platform}`. */
export function latestByPlatform<T extends MetricsRecord>(records: T[]): Map<string, T> {
  const latest = new Map<string, T>();
  for (const record of records) {
    const key = `${String(record.draftId)}:${record.platform ?? ""}`;
    const current = latest.get(key);
    if (!current || timeOf(record) >= timeOf(current)) latest.set(key, record);
  }
  return latest;
}

/** The latest metrics for each post, summed across the platforms it was published on. */
export function latestMetricsByDraft<T extends MetricsRecord>(records: T[]): Map<string, T> {
  const totals = new Map<string, T>();
  for (const record of latestByPlatform(records).values()) {
    const key = String(record.draftId);
    const current = totals.get(key);
    if (!current) {
      totals.set(key, record);
      continue;
    }
    const sum = (field: "reactions" | "comments" | "shares" | "impressions" | "reach") => (current[field] ?? 0) + (record[field] ?? 0);
    const impressions = sum("impressions");
    const engagement = sum("reactions") + sum("comments") + sum("shares");
    totals.set(key, {
      ...current,
      reactions: sum("reactions"),
      comments: sum("comments"),
      shares: sum("shares"),
      impressions,
      reach: sum("reach"),
      engagementRate: impressions > 0 ? (engagement / impressions) * 100 : 0,
    });
  }
  return totals;
}
