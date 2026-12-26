import { fetchJson, fetchReadableDocument, fetchRssItems } from "@/lib/research/fetch";
import { ResearchSource } from "@/models/ResearchSource";
import { ResearchSourceRegistry } from "@/models/ResearchSourceRegistry";
import { hashContent } from "@/lib/rag/extract";
import { logger } from "@/lib/logging/logger";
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
}

function extractCves(text: string): string[] {
  return [...new Set((text.match(/CVE-\d{4}-\d{4,7}/gi) ?? []).map((item) => item.toUpperCase()))];
}

async function persistSource(item: IntelligenceItem, extractedContent: string, workflowRunId?: string) {
  const contentHash = hashContent(`${item.url}:${extractedContent}`);
  await ResearchSource.updateOne(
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
    },
    { upsert: true },
  );
}

async function ingestNvd(): Promise<IntelligenceItem[]> {
  const since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const url = `https://services.nvd.nist.gov/rest/json/cves/2.0?pubStartDate=${encodeURIComponent(since)}&resultsPerPage=20`;
  const payload = await fetchJson<{
    vulnerabilities?: Array<{
      cve?: {
        id?: string;
        published?: string;
        descriptions?: Array<{ lang?: string; value?: string }>;
      };
    }>;
  }>(url);

  return (payload.vulnerabilities ?? []).flatMap((entry) => {
    const id = entry.cve?.id;
    if (!id) return [];
    const description =
      entry.cve?.descriptions?.find((item) => item.lang === "en")?.value ??
      entry.cve?.descriptions?.[0]?.value ??
      "";
    return [
      {
        title: id,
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

async function ingestCisaKev(): Promise<IntelligenceItem[]> {
  const payload = await fetchJson<{
    vulnerabilities?: Array<{
      cveID?: string;
      vendorProject?: string;
      product?: string;
      vulnerabilityName?: string;
      dateAdded?: string;
      shortDescription?: string;
      requiredAction?: string;
    }>;
  }>("https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json");

  return (payload.vulnerabilities ?? [])
    .slice(-25)
    .reverse()
    .flatMap((entry) => {
      if (!entry.cveID) return [];
      const summary = [entry.shortDescription, entry.requiredAction].filter(Boolean).join(" ");
      return [
        {
          title: `${entry.cveID}: ${entry.vulnerabilityName ?? entry.product ?? "Known exploited vulnerability"}`,
          url: `https://www.cisa.gov/known-exploited-vulnerabilities-catalog`,
          publisher: "CISA",
          summary,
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
  const registries = await ResearchSourceRegistry.find({ enabled: true }).lean();
  const items: IntelligenceItem[] = [];

  for (const source of registries) {
    try {
      if (source.type === "nvd") {
        const nvdItems = await ingestNvd();
        for (const item of nvdItems) {
          await persistSource(item, item.summary, workflowRunId);
        }
        items.push(...nvdItems);
      } else if (source.type === "cisa-kev") {
        const kevItems = await ingestCisaKev();
        for (const item of kevItems) {
          await persistSource(item, item.summary, workflowRunId);
        }
        items.push(...kevItems);
      } else if (source.type === "rss") {
        const feed = await fetchRssItems(source.url);
        for (const entry of feed.items) {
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
            await persistSource(item, text, workflowRunId);
            items.push(item);
          }
        }
      }

      await ResearchSourceRegistry.updateOne(
        { _id: source._id },
        { $set: { lastFetchedAt: new Date(), lastError: undefined } },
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
