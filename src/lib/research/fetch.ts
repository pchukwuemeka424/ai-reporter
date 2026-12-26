import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import Parser from "rss-parser";
import { getEnv } from "@/config/env";
import { fetchWithTimeout } from "@/lib/llm/http";
import { assertSafeUrl } from "@/lib/security/ssrf";
import { hashContent } from "@/lib/rag/extract";
import { cleanText } from "@/lib/rag/chunk";

const MAX_BYTES = 1_500_000;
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

async function readLimited(response: Response): Promise<string> {
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error("Remote document exceeded size limit");
  }
  return buffer.toString("utf8");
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
          "User-Agent": "CyberShieldIntelligence/1.0 (research; educational)",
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
        "User-Agent": "CyberShieldIntelligence/1.0 (research; educational)",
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

export async function fetchRssItems(url: string) {
  const { response, finalUrl } = await safeFetch(url);
  const xml = await readLimited(response);
  const feed = await rssParser.parseString(xml);
  return {
    finalUrl,
    items: (feed.items ?? []).slice(0, 20).map((item) => ({
      title: item.title ?? "Untitled",
      url: item.link ?? finalUrl,
      publishedAt: item.isoDate ? new Date(item.isoDate) : undefined,
      summary: cleanText(item.contentSnippet ?? item.content ?? item.summary ?? ""),
      publisher: feed.title,
    })),
  };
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
