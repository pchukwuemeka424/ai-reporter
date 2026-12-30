import { PILLAR_REFERENCES, type PillarReference } from "@/config/defaults";
import { UserError } from "@/lib/errors";
import { isCostLimitError } from "@/lib/llm/budget-error";
import { logger } from "@/lib/logging/logger";
import { getLlmCompleteOverride } from "@/lib/llm/client";
import { hashContent } from "@/lib/rag/extract";
import { fetchReadableDocument } from "@/lib/research/fetch";
import { topicMatchScore } from "@/lib/topics/scoring";
import { classifyReliability } from "@/lib/verification/sources";
import { ResearchSource } from "@/models/ResearchSource";
import { loadRecentIntelligence } from "@/services/research/ingestion.service";
import { retrieveRelevantChunks } from "@/lib/rag/retrieve";
import type { ConfirmedFact, EvidenceRecord, RetrievedChunk, SourceReliability } from "@/types";

const MIN_TEXT_LENGTH = 40;
const EXCERPT_LENGTH = 3000;
/** Topics a person typed search this far back, not just the last few days. */
export const MANUAL_LOOKBACK_DAYS = 90;
const MANUAL_STORY_LIMIT = 4;
const REFERENCE_LIMIT = 3;
const KNOWLEDGE_LIMIT = 3;
const REFERENCE_REFRESH_MS = 30 * 24 * 60 * 60 * 1000;
export const USER_LINK_KEY = "user-link";

interface TopicSources {
  clientId?: unknown;
  title?: string;
  description?: string;
  sourceIds?: unknown[];
  cveIds?: string[];
}

export interface StoredSource {
  _id: unknown;
  url: string;
  title: string;
  publisher: string;
  publishedAt?: Date | null;
  retrievedAt: Date;
  extractedContent?: string;
  reliability?: string;
}

function toEvidence(sources: StoredSource[]): EvidenceRecord[] {
  return sources
    .filter((source) => (source.extractedContent ?? "").trim().length > MIN_TEXT_LENGTH)
    .map((source, index) => ({
      ref: `S${index + 1}`,
      sourceId: String(source._id),
      sourceUrl: source.url,
      sourceTitle: source.title,
      publisher: source.publisher,
      publicationDate: source.publishedAt?.toISOString(),
      retrievalDate: source.retrievedAt.toISOString(),
      extractedText: (source.extractedContent ?? "").slice(0, EXCERPT_LENGTH),
      reliability: (source.reliability ?? "unverified") as SourceReliability,
      claimsSupported: [],
    }));
}

/** Evidence for one assignment: the sources attached to it, never the rest of the day's intelligence. */
export async function loadTopicEvidence(topic: TopicSources): Promise<EvidenceRecord[]> {
  const ids = topic.sourceIds ?? [];
  const primary = ids.length ? await ResearchSource.find({ _id: { $in: ids } }).lean<StoredSource[]>() : [];
  const records = toEvidence(primary);
  if (records.length > 0) return records;

  if (topic.clientId && topic.title) {
    const chunks = await retrieveRelevantChunks(`${topic.title} ${topic.description ?? ""}`, {
      clientId: String(topic.clientId),
      }).catch((error: unknown) => {
      if (isCostLimitError(error)) throw error;
      return [];
    });
    return evidenceFromChunks(chunks);
  }
  return [];
}

interface GatherInput extends TopicSources {
  clientId: string;
  title: string;
  kind?: string;
  origin?: string;
  pillarKey: string;
  seedTopic?: string;
}

/**
 * Evidence for a run. Desk assignments keep to the sources chosen for them.
 * Topics a person entered also search older stories, standing guidance and the
 * knowledge base.
 */
export async function gatherTopicEvidence(topic: GatherInput): Promise<EvidenceRecord[]> {
  const manual = topic.origin === "manual";
  const query = [topic.seedTopic, topic.title, topic.description].filter(Boolean).join(" ");
  const needsReferences = manual || (topic.kind === "evergreen" && !topic.sourceIds?.length);
  const references = needsReferences ? await loadPillarReferences(topic.pillarKey, query) : [];

  if (!manual && references.length === 0) {
    if (topic.kind === "evergreen" && !topic.sourceIds?.length) {
      return evidenceFromChunks(await retrieveRelevantChunks(topic.title, { clientId: topic.clientId }));
    }
    return loadTopicEvidence(topic);
  }

  const attached = topic.sourceIds?.length
    ? await ResearchSource.find({ _id: { $in: topic.sourceIds } }).lean<StoredSource[]>()
    : [];
  const stories = manual ? await findStoredStories(query) : [];
  const seen = new Set<string>();
  const sources = [...attached, ...stories, ...references].filter((source) => {
    if (seen.has(source.url)) return false;
    seen.add(source.url);
    return true;
  });
  const chunks = manual
    ? await retrieveRelevantChunks(query, { clientId: topic.clientId }).catch((error) => {
        if (isCostLimitError(error)) throw error;
        logger.warn({ err: error }, "Knowledge base search was skipped");
        return [];
      })
    : [];
  return [...toEvidence(sources), ...evidenceFromChunks(chunks).slice(0, KNOWLEDGE_LIMIT)].map((record, index) => ({
    ...record,
    ref: `S${index + 1}`,
  }));
}

/** Stored stories that genuinely match a typed topic, best first. */
export async function findStoredStories(query: string): Promise<StoredSource[]> {
  const stories = await loadRecentIntelligence(MANUAL_LOOKBACK_DAYS, "posts");
  const ids = stories
    .map((story) => ({ story, score: topicMatchScore(query, story.title, story.summary) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MANUAL_STORY_LIMIT)
    .map((row) => row.story.sourceId);
  if (!ids.length) return [];
  const sources = await ResearchSource.find({ _id: { $in: ids } }).lean<StoredSource[]>();
  return sources.sort((a, b) => ids.indexOf(String(a._id)) - ids.indexOf(String(b._id)));
}

/**
 * Stores a page outside the daily feed pull. lastSeenAt stays unset so one
 * client's link never becomes another client's daily story.
 */
async function storePage(input: {
  url: string;
  title: string;
  publisher: string;
  sourceKey: string;
  reliability: SourceReliability;
  text: string;
  publishedAt?: Date;
}): Promise<StoredSource> {
  const contentHash = hashContent(`${input.url}:${input.text}`);
  const stored = await ResearchSource.findOneAndUpdate(
    { contentHash },
    {
      $setOnInsert: {
        url: input.url,
        canonicalUrl: input.url,
        publisher: input.publisher,
        title: input.title,
        sourceKey: input.sourceKey,
        publishedAt: input.publishedAt,
        extractedContent: input.text.slice(0, 20_000),
        contentHash,
        verificationStatus: "unverified",
        reliability: input.reliability,
      },
      $set: { retrievedAt: new Date() },
    },
    { upsert: true, returnDocument: "after" },
  ).lean<StoredSource>();
  return stored as StoredSource;
}

/** Reads a link a person supplied. The fetcher refuses private and unsafe addresses. */
export async function attachSourceLink(url: string): Promise<StoredSource> {
  try {
    const page = await fetchReadableDocument(url);
    if (page.text.length < 200) throw new Error("The page has too little readable text");
    const publisher = page.publisher || new URL(page.finalUrl).hostname.replace(/^www\./, "");
    return await storePage({
      url: page.finalUrl,
      title: page.title.slice(0, 300),
      publisher,
      sourceKey: USER_LINK_KEY,
      reliability: classifyReliability(publisher, page.finalUrl),
      text: page.text,
      publishedAt: page.publishedAt,
    });
  } catch (error) {
    logger.warn({ err: error, url }, "Supplied source link could not be read");
    throw new UserError("That source link could not be read. Check that it opens without signing in, or try another page.");
  }
}

let referenceFetcher: ((url: string) => Promise<{ text: string }>) | null = null;

export function setReferenceFetcher(fetcher: typeof referenceFetcher): void {
  referenceFetcher = fetcher;
}

async function loadReference(reference: PillarReference): Promise<StoredSource | null> {
  const stored = await ResearchSource.findOne({ sourceKey: reference.key }).sort({ retrievedAt: -1 }).lean<StoredSource>();
  if (stored && Date.now() - new Date(stored.retrievedAt).getTime() < REFERENCE_REFRESH_MS) return stored;
  // Runs against a stubbed model stay offline.
  if (!referenceFetcher && (getLlmCompleteOverride() || process.env.NODE_ENV === "test")) return stored ?? null;
  try {
    const page = await (referenceFetcher ?? fetchReadableDocument)(reference.url);
    const start = reference.startAt ? page.text.indexOf(reference.startAt) : 0;
    if (start < 0) throw new Error("The expected section is missing from the page");
    const text = page.text.slice(start);
    if (text.length < 500) throw new Error("The reference page has too little readable text");
    return await storePage({ ...reference, sourceKey: reference.key, text });
  } catch (error) {
    logger.warn({ err: error, url: reference.url }, "Pillar reference could not be refreshed");
    return stored ?? null;
  }
}

/** Every standing reference for a category. Refreshed monthly, and a stored copy survives a failed refresh. */
export async function loadAllPillarReferences(pillarKey: string): Promise<StoredSource[]> {
  const loaded = await Promise.all((PILLAR_REFERENCES[pillarKey] ?? []).map(loadReference));
  return loaded.filter((source): source is StoredSource => source !== null);
}

/** Standing guidance for a category, most relevant first. */
async function loadPillarReferences(pillarKey: string, query: string): Promise<StoredSource[]> {
  const loaded = await loadAllPillarReferences(pillarKey);
  return loaded
    .map((source, index) => ({ source, index, score: topicMatchScore(query, source.title, source.extractedContent ?? "") }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, REFERENCE_LIMIT)
    .map((row) => row.source);
}

/** Knowledge-base evidence. Documents without a public link can still support a claim. */
export function evidenceFromChunks(chunks: RetrievedChunk[]): EvidenceRecord[] {
  const byKey = new Map<string, RetrievedChunk[]>();
  for (const chunk of chunks) {
    const key = chunk.sourceUrl || `knowledge:${chunk.documentId}`;
    byKey.set(key, [...(byKey.get(key) ?? []), chunk]);
  }
  return [...byKey.entries()].map(([url, group], index) => ({
    ref: `S${index + 1}`,
    sourceUrl: url.startsWith("knowledge:") ? "" : url,
    sourceTitle: group[0].title,
    publisher: group[0].publisher ?? "Knowledge base",
    retrievalDate: new Date().toISOString(),
    extractedText: group.map((chunk) => chunk.text).join("\n\n").slice(0, EXCERPT_LENGTH),
    reliability: "secondary" as const,
    claimsSupported: [],
  }));
}

/**
 * Keeps only facts that point at a real source, and only sources that support a
 * kept fact. The result is what a post is allowed to state and cite.
 */
export function linkFactsToSources(facts: ConfirmedFact[], evidence: EvidenceRecord[]) {
  const known = new Set(evidence.map((item) => item.ref));
  const only = evidence.length === 1 ? evidence[0].ref : undefined;
  const supported = facts
    .map((item) => ({
      fact: item.fact.trim(),
      sources: item.sources.length === 0 && only ? [only] : item.sources.filter((ref) => known.has(ref)),
    }))
    .filter((item) => item.fact && item.sources.length > 0);

  const cited = evidence
    .map((item) => ({
      ...item,
      claimsSupported: supported.filter((fact) => fact.sources.includes(item.ref)).map((fact) => fact.fact),
    }))
    .filter((item) => item.claimsSupported.length > 0);

  return { facts: supported.map((item) => item.fact), cited };
}
