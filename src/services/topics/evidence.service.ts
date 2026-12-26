import { ResearchSource } from "@/models/ResearchSource";
import type { ConfirmedFact, EvidenceRecord, RetrievedChunk, SourceReliability } from "@/types";

const MAX_RELATED = 6;
const MIN_TEXT_LENGTH = 40;
const EXCERPT_LENGTH = 2500;

interface TopicSources {
  sourceIds?: unknown[];
  cveIds?: string[];
}

interface StoredSource {
  _id: unknown;
  url: string;
  title: string;
  publisher: string;
  publishedAt?: Date | null;
  retrievedAt: Date;
  extractedContent?: string;
  reliability?: string;
}

/**
 * Evidence for one topic: the sources it was discovered from, plus sources that
 * report on the same CVE. Never the rest of the day's intelligence.
 */
export async function loadTopicEvidence(topic: TopicSources): Promise<EvidenceRecord[]> {
  const ids = topic.sourceIds ?? [];
  const primary = ids.length ? await ResearchSource.find({ _id: { $in: ids } }).lean<StoredSource[]>() : [];
  const related = topic.cveIds?.length
    ? await ResearchSource.find({ _id: { $nin: ids }, cveIds: { $in: topic.cveIds } })
        .sort({ retrievedAt: -1 })
        .limit(MAX_RELATED)
        .lean<StoredSource[]>()
    : [];

  return [...primary, ...related]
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

/** Evergreen topics come from the knowledge base. Only documents with a public link can be cited. */
export function evidenceFromChunks(chunks: RetrievedChunk[]): EvidenceRecord[] {
  const byUrl = new Map<string, RetrievedChunk[]>();
  for (const chunk of chunks) {
    if (!chunk.sourceUrl) continue;
    byUrl.set(chunk.sourceUrl, [...(byUrl.get(chunk.sourceUrl) ?? []), chunk]);
  }
  return [...byUrl.entries()].map(([url, group], index) => ({
    ref: `S${index + 1}`,
    sourceUrl: url,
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
      // With a single source there is no ambiguity about where an unlabelled fact came from.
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
