import { fetchJson, fetchListingItems, fetchReadableDocument, fetchRssItems } from "@/lib/research/fetch";
import { ResearchSource } from "@/models/ResearchSource";
import { ResearchSourceRegistry } from "@/models/ResearchSourceRegistry";
import { hashContent } from "@/lib/rag/extract";
import { logger } from "@/lib/logging/logger";
import { truncate } from "@/lib/utils";
import type { SourceReliability } from "@/types";

export interface IntelligenceItem {
  title: string;
  url: string;
  publisher: string;
  summary: string;
  publishedAt?: Date;
  reliability: SourceReliability;
  sourceKey: string;
  cveIds: string[];
  retrieved: boolean;
  /** Set once the item has been stored. */
  sourceId?: string;
}

interface NvdPayload {
  totalResults?: number;
  vulnerabilities?: Array<{
    cve?: {
      id?: string;
      published?: string;
      descriptions?: Array<{ lang?: string; value?: string }>;
    };
  }>;
}

interface KevPayload {
  vulnerabilities?: Array<{
    cveID?: string;
    vendorProject?: string;
    product?: string;
    vulnerabilityName?: string;
    dateAdded?: string;
    shortDescription?: string;
    requiredAction?: string;
  }>;
}

const KEV_LIMIT = 25;
const KEV_DAILY_LIMIT = 8;
/** Added feeds contribute fewer items so the daily pull stays quick. */
const EXTRA_FEED_LIMIT = 8;
const NVD_PAGE = 50;

export function extractCves(text: string): string[] {
  return [...new Set((text.match(/CVE-\d{4}-\d{4,7}/gi) ?? []).map((item) => item.toUpperCase()))];
}

async function persistSource(
  item: IntelligenceItem,
  extractedContent: string,
  workflowRunId?: string,
): Promise<IntelligenceItem> {
  const contentHash = hashContent(`${item.url}:${extractedContent}`);
  const stored = await ResearchSource.findOneAndUpdate(
    { contentHash },
    {
      $setOnInsert: {
        url: item.url,
        canonicalUrl: item.url,
        publisher: item.publisher,
        title: item.title,
        sourceKey: item.sourceKey,
        retrievedAt: new Date(),
        publishedAt: item.publishedAt,
        extractedContent: extractedContent.slice(0, 20_000),
        contentHash,
        verificationStatus: item.retrieved ? "unverified" : "failed",
        reliability: item.reliability,
        workflowRunId,
      },
      $set: { cveIds: item.cveIds, lastSeenAt: new Date() },
    },
    { upsert: true, returnDocument: "after" },
  );
  return { ...item, sourceId: String(stored._id) };
}

/** NVD rejects a start date without an end date. */
export function buildNvdUrl(now = new Date(), days = 3, startIndex = 0): string {
  const params = new URLSearchParams({
    pubStartDate: new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString(),
    pubEndDate: now.toISOString(),
    resultsPerPage: String(NVD_PAGE),
    startIndex: String(startIndex),
  });
  return `https://services.nvd.nist.gov/rest/json/cves/2.0?${params}`;
}

export function parseNvd(payload: NvdPayload): IntelligenceItem[] {
  return (payload.vulnerabilities ?? []).flatMap((entry) => {
    const id = entry.cve?.id;
    if (!id) return [];
    const description =
      entry.cve?.descriptions?.find((item) => item.lang === "en")?.value ??
      entry.cve?.descriptions?.[0]?.value ??
      "";
    return [
      {
        title: description ? `${id}: ${truncate(description.split(/(?<=\.)\s/)[0], 140)}` : id,
        url: `https://nvd.nist.gov/vuln/detail/${id}`,
        publisher: "NIST NVD",
        summary: description,
        publishedAt: entry.cve?.published ? new Date(entry.cve.published) : undefined,
        reliability: "official" as const,
        sourceKey: "nvd-cve",
        cveIds: [id],
        retrieved: true,
      },
    ];
  });
}

/** The catalogue's order is not guaranteed, so sort by date before taking the newest. */
export function parseKev(payload: KevPayload, limit = KEV_LIMIT): IntelligenceItem[] {
  return [...(payload.vulnerabilities ?? [])]
    .sort((a, b) => (b.dateAdded ?? "").localeCompare(a.dateAdded ?? ""))
    .slice(0, limit)
    .flatMap((entry) => {
      if (!entry.cveID) return [];
      return [
        {
          title: `${entry.cveID}: ${entry.vulnerabilityName ?? entry.product ?? "Known exploited vulnerability"}`,
          url: `https://www.cisa.gov/known-exploited-vulnerabilities-catalog?search_api_fulltext=${encodeURIComponent(entry.cveID)}`,
          publisher: "CISA",
          summary: [entry.shortDescription, entry.requiredAction].filter(Boolean).join(" "),
          publishedAt: entry.dateAdded ? new Date(entry.dateAdded) : undefined,
          reliability: "official" as const,
          sourceKey: "cisa-kev",
          cveIds: [entry.cveID],
          retrieved: true,
        },
      ];
    });
}

export async function ingestConfiguredSources(workflowRunId?: string): Promise<IntelligenceItem[]> {
  const { POST_ONLY_SOURCE_KEYS, RETIRED_SOURCE_KEYS } = await import("@/config/defaults");
  const registries = await ResearchSourceRegistry.find({ enabled: true, key: { $nin: RETIRED_SOURCE_KEYS } }).lean();
  const items: IntelligenceItem[] = [];

  for (const source of registries) {
    try {
      if (source.type === "nvd") {
        continue;
      }
      if (source.type === "cisa-kev") {
        for (const item of parseKev(await fetchJson<KevPayload>(source.url), KEV_DAILY_LIMIT)) {
          items.push(await persistSource(item, `${item.title}. ${item.summary}`, workflowRunId));
        }
      }
      if (source.type === "rss" || source.type === "html") {
        const feed = source.type === "html" ? await fetchListingItems(source.url) : await fetchRssItems(source.url);
        const extra = POST_ONLY_SOURCE_KEYS.includes(source.key);
        for (const entry of extra ? feed.items.slice(0, EXTRA_FEED_LIMIT) : feed.items) {
          if (extra) {
            const known = await ResearchSource.updateOne(
              { url: entry.url, sourceKey: source.key },
              { $set: { lastSeenAt: new Date() } },
            );
            if (known.matchedCount) continue;
          }
          let retrieved = false;
          let text = entry.summary;
          try {
            const document = await fetchReadableDocument(entry.url);
            text = document.text || entry.summary;
            retrieved = Boolean(document.text);
          } catch (error) {
            logger.warn({ err: error, url: entry.url }, "Article body could not be retrieved");
          }
          const item: IntelligenceItem = {
            title: entry.title,
            url: entry.url,
            publisher: source.publisher,
            summary: text.slice(0, 4000),
            publishedAt: entry.publishedAt,
            reliability: source.reliability as SourceReliability,
            sourceKey: source.key,
            cveIds: extractCves(`${entry.title} ${text}`),
            retrieved,
          };
          if (retrieved) {
            items.push(await persistSource(item, text, workflowRunId));
          }
        }
      }

      await ResearchSourceRegistry.updateOne(
        { _id: source._id },
        { $set: { lastFetchedAt: new Date() }, $unset: { lastError: 1 } },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Source ingestion failed";
      logger.error({ err: error, source: source.key }, "Research source failed");
      await ResearchSourceRegistry.updateOne(
        { _id: source._id },
        { $set: { lastError: message, lastFetchedAt: new Date() } },
      );
    }
  }

  return items;
}
