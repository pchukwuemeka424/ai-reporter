import type { EvidenceRecord } from "@/types";

export function classifyReliability(publisher: string, url: string): EvidenceRecord["reliability"] {
  const haystack = `${publisher} ${url}`.toLowerCase();
  if (/(nvd.nist.gov|cisa.gov|ncsc.gov.uk|europa.eu)/.test(haystack)) return "official";
  if (/(microsoft.com|googleblog.com|blog.google|openai.com|anthropic.com)/.test(haystack)) return "official";
  if (/(bleepingcomputer|reuters|bbc|theguardian)/.test(haystack)) return "reputable";
  return "secondary";
}

export function publicationIsRecent(publishedAt: Date | undefined, maxAgeDays = 30): boolean {
  if (!publishedAt) return false;
  return Date.now() - publishedAt.getTime() <= maxAgeDays * 24 * 60 * 60 * 1000;
}

export function evidenceSupportsClaim(evidence: EvidenceRecord[], claim: string): boolean {
  const needle = claim.toLowerCase();
  return evidence.some((record) => record.extractedText.toLowerCase().includes(needle.slice(0, 40)));
}

export function verificationPassed(evidence: EvidenceRecord[]): boolean {
  const usable = evidence.filter((record) => record.extractedText.trim().length > 80);
  const independent = new Set(usable.map((record) => record.publisher.toLowerCase()));
  return usable.length >= 1 && independent.size >= 1;
}
