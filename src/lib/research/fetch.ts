import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import Parser from "rss-parser";
import { getEnv } from "@/config/env";
import { fetchWithTimeout } from "@/lib/llm/http";
import { assertSafeUrl } from "@/lib/security/ssrf";
import { hashContent } from "@/lib/rag/extract";
import { cleanText } from "@/lib/rag/chunk";

const MAX_BYTES = 1_500_000;
/** Feeds that carry full articles are far larger than one page. CISA's is about 3 MB. */
const MAX_FEED_BYTES = 10_000_000;
const MAX_FEED_ITEMS = 20;
const MAX_REDIRECTS = 3;
const rssParser = new Parser({ timeout: 15_000 });

export interface FetchedDocument {
  url: string;
  finalUrl: string;
  title: string;
  publisher?: string;
  publishedAt?: Date;
  text: string;
  contentHash: string;
  contentType: string;
}

async function readLimited(response: Response, limit = MAX_BYTES): Promise<string> {
  if (!response.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Stops downloading as soon as the limit is passed.
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > limit) throw new Error("Remote document exceeded size limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function safeFetch(url: string, timeoutMs = 15_000): Promise<{ response: Response; finalUrl: string }> {
  let current = url;
  for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
    await assertSafeUrl(current);
    const response = await fetchWithTimeout(
      current,
      {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": "AIRiskDesk/1.0 (research; editorial)",
          Accept: "text/html,application/json,application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8",
        },
      },
      timeoutMs,
    );

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) throw new Error("Redirect missing Location header");
      current = new URL(location, current).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`Fetch failed with status ${response.status}`);
    }
    return { response, finalUrl: current };
  }
  throw new Error("Too many redirects");
}

export async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  await assertSafeUrl(url);
  const env = getEnv();
  const response = await fetchWithTimeout(
    url,
    {
      method: "GET",
      headers: {
        "User-Agent": "AIRiskDesk/1.0 (research; editorial)",
        Accept: "application/json",
        ...headers,
        ...(env.NVD_API_KEY && url.includes("nvd.nist.gov") ? { apiKey: env.NVD_API_KEY } : {}),
      },
    },
    20_000,
  );
  if (!response.ok) {
    throw new Error(`JSON fetch failed with status ${response.status}`);
  }
  return (await response.json()) as T;
}

const ZONE_OFFSETS: Record<string, string> = { CET: "+0100", CEST: "+0200", BST: "+0100" };

/** Some feeds use zone names JavaScript cannot parse, such as "CET". */
export function parseFeedDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const normalised = value.trim().replace(/\b(CEST|CET|BST)$/, (zone) => ZONE_OFFSETS[zone]);
  const parsed = new Date(normalised);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

export async function fetchRssItems(url: string) {
  const { response, finalUrl } = await safeFetch(url);
  const xml = await readLimited(response, MAX_FEED_BYTES);
  const feed = await rssParser.parseString(xml);
  const items = (feed.items ?? []).map((item) => ({
    title: item.title ?? "Untitled",
    url: item.link?.trim() || finalUrl,
    publishedAt: parseFeedDate(item.isoDate ?? item.pubDate),
    summary: cleanText(item.contentSnippet ?? item.content ?? item.summary ?? ""),
    publisher: feed.title,
  }));
  items.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  return { finalUrl, items: items.slice(0, MAX_FEED_ITEMS) };
}

export async function fetchReadableDocument(url: string): Promise<FetchedDocument> {
  const { response, finalUrl } = await safeFetch(url);
  const contentType = response.headers.get("content-type") ?? "text/html";
  const body = await readLimited(response);

  if (contentType.includes("application/json")) {
    const text = cleanText(body);
    return {
      url,
      finalUrl,
      title: finalUrl,
      text,
      contentHash: hashContent(text),
      contentType,
    };
  }

  const dom = new JSDOM(body, { url: finalUrl });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();
  const title = article?.title || dom.window.document.title || finalUrl;
  const text = cleanText(article?.textContent || dom.window.document.body?.textContent || "");
  if (!text) {
    throw new Error("No readable text extracted");
  }

  return {
    url,
    finalUrl,
    title,
    text,
    contentHash: hashContent(text),
    contentType,
  };
}

/** Reads article links from a news listing page that has no feed, such as ENISA's. */
export function parseNewsListing(html: string, baseUrl: string) {
  const { document } = new JSDOM(html, { url: baseUrl }).window;
  const seen = new Set<string>();
  const items: Array<{ title: string; url: string; publishedAt?: Date; summary: string; publisher?: string }> = [];
  for (const link of document.querySelectorAll("h2 a[href], h3 a[href]")) {
    const href = link.getAttribute("href")?.trim();
    const title = cleanText(link.textContent ?? "");
    if (!href || !title) continue;
    const url = new URL(href, baseUrl);
    const base = new URL(baseUrl);
    if (url.hostname !== base.hostname || !url.pathname.startsWith(`${base.pathname.replace(/\/$/, "")}/`)) continue;
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const block = link.closest("article, .publication-content, .views-row, li") ?? link.parentElement?.parentElement;
    const time = block?.querySelector("time");
    items.push({
      title,
      url: url.href,
      publishedAt: parseFeedDate(time?.getAttribute("datetime") ?? time?.textContent ?? undefined),
      summary: cleanText(block?.querySelector(".content, p:not(.metadata)")?.textContent ?? ""),
    });
  }
  items.sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
  return items.slice(0, MAX_FEED_ITEMS);
}

export async function fetchListingItems(url: string) {
  const { response, finalUrl } = await safeFetch(url);
  const items = parseNewsListing(await readLimited(response), finalUrl);
  if (!items.length) throw new Error("No articles found on the listing page");
  return { finalUrl, items };
}
