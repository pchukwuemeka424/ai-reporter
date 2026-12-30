import { displayStatus, EDITORIAL_VERSION } from "@/lib/content/post-state";
import { fingerprintPostText, normalisePostText } from "@/lib/content/post-text";
import { connectDatabase } from "@/lib/database/connection";
import { UserError } from "@/lib/errors";
import { embedTexts, getLlmCompleteOverride, hasEmbedOverride } from "@/lib/llm/client";
import { logger } from "@/lib/logging/logger";
import { cosineSimilarity } from "@/lib/rag/chunk";
import { ContentDraft } from "@/models/ContentDraft";

export interface StructureInfo {
  format: string;
  opening: string;
  closing: string;
}

export interface DuplicateCheck {
  duplicate: boolean;
  reason: string;
  fingerprint: string;
  embedding?: number[];
  embeddingModel?: string;
  /** An earlier post close enough for the reviewer to judge. */
  borderline?: { content: string; similarity: number };
}

export interface DuplicateOptions {
  clientId: string;
  content: string;
  structure?: Partial<StructureInfo>;
  /** The post being revised. Its own earlier text is compared separately. */
  revisionOf?: { id: string; previous: string; mode: "regenerate" | "edit" | "improve" };
  /** Reuse the embedding computed before review. */
  cached?: Pick<DuplicateCheck, "fingerprint" | "embedding" | "embeddingModel">;
  /** A shared call to action appears in every post and is ignored. */
  ignore?: string;
}

export const DUPLICATE_LIMITS = {
  lexical: 0.3,
  lexicalApproved: 0.24,
  lexicalStrict: 0.22,
  vocabulary: 0.6,
  vocabularyStrict: 0.5,
  semantic: 0.9,
  semanticApproved: 0.88,
  borderline: 0.8,
  edge: 0.6,
};

const SEMANTIC_WINDOW = 300;
const BACKFILL_LIMIT = 20;
const RECENT_WINDOW = 30;

const STOP = new Set(
  "a an and are as at be been but by can could do does for from had has have how if in into is it its may more most not of on or our should so than that the their them then there these they this those to was we were what when where which who why will with would you your about also because before being between each many much often only other over some such through under while without".split(" "),
);

function words(text: string): string[] {
  return normalisePostText(text).split(" ").filter(Boolean);
}

function shingles(tokens: string[], size = 3): Set<string> {
  const set = new Set<string>();
  if (tokens.length < size) return new Set(tokens);
  for (let i = 0; i + size <= tokens.length; i += 1) set.add(tokens.slice(i, i + size).join(" "));
  return set;
}

function overlap(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  const shared = overlap(a, b);
  return shared / (a.size + b.size - shared);
}

function vocabulary(tokens: string[]): Set<string> {
  return new Set(tokens.filter((token) => token.length > 2 && !STOP.has(token)).map((token) => token.replace(/(?:ing|ed|es|s)$/, "")));
}

/** Share of three-word sequences the shorter text has in common with the other. */
export function lexicalSimilarity(a: string, b: string): number {
  const left = shingles(words(a));
  const right = shingles(words(b));
  const smaller = Math.min(left.size, right.size);
  return smaller ? overlap(left, right) / smaller : 0;
}

export function vocabularySimilarity(a: string, b: string): number {
  return jaccard(vocabulary(words(a)), vocabulary(words(b)));
}

function sentences(text: string): string[] {
  return text
    .replace(/(?:\s+#[\w-]+)+\s*$/, "")
    .split(/\n+|(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function openingOf(text: string): string {
  return sentences(text)[0] ?? "";
}

export function closingOf(text: string): string {
  return sentences(text).at(-1) ?? "";
}

function edgeRepeated(a: string, b: string): boolean {
  const left = words(a);
  const right = words(b);
  if (!left.length || !right.length) return false;
  if (left.join(" ") === right.join(" ")) return true;
  if (left.length >= 5 && right.length >= 5 && left.slice(0, 5).join(" ") === right.slice(0, 5).join(" ")) return true;
  const lv = vocabulary(left);
  const rv = vocabulary(right);
  return lv.size >= 3 && rv.size >= 3 && jaccard(lv, rv) >= DUPLICATE_LIMITS.edge;
}

/** The visible shape of a post: how many paragraphs, and whether it lists or asks. */
function shapeOf(text: string): string {
  const paragraphs = text.split(/\n\s*\n/).filter((part) => part.trim());
  const list = /^\s*(?:[•\-*]|\d[.)])\s/m.test(text);
  return [paragraphs.length, list, openingOf(text).endsWith("?"), closingOf(text).endsWith("?")].join(":");
}

interface StoredPost {
  _id: unknown;
  title?: string;
  fullContent: string;
  contentFingerprint?: string;
  status: string;
  approvalStatus?: string;
  publishingStatus?: string;
  scheduledDate?: string;
  embedding?: number[];
  embeddingModel?: string;
  structure?: Partial<StructureInfo>;
  editorialVersion?: number;
  revisions?: Array<{ fullContent?: string }>;
}

/** Naming deletedAt in the filter includes deleted posts. */
function allPosts(clientId: string) {
  return { clientId, deletedAt: { $not: { $lt: new Date(0) } } };
}

function label(post: StoredPost): string {
  const name = post.title || openingOf(post.fullContent).slice(0, 60);
  return post.scheduledDate ? `"${name}" (${post.scheduledDate})` : `"${name}"`;
}

async function embed(texts: string[]): Promise<{ vectors: number[][]; model: string } | null> {
  // A stubbed model must not reach a paid embedding service.
  if (getLlmCompleteOverride() && !hasEmbedOverride()) return null;
  try {
    const result = await embedTexts(texts);
    if (result.vectors.length !== texts.length || result.vectors.some((vector) => !vector?.length)) return null;
    return { vectors: result.vectors, model: `${result.provider}:${result.model}` };
  } catch (error) {
    if (error instanceof Error && error.name === "AutomationInterruptedError") throw error;
    logger.warn({ err: error }, "Embeddings unavailable; using stricter lexical duplicate checks");
    return null;
  }
}

export async function checkDuplicate(options: DuplicateOptions): Promise<DuplicateCheck> {
  await connectDatabase();
  const fingerprint = fingerprintPostText(options.content);
  const strip = (text: string) => (options.ignore?.trim() ? text.split(options.ignore.trim()).join(" ") : text);
  const content = strip(options.content);
  const reject = (reason: string): DuplicateCheck => ({ duplicate: true, reason, fingerprint });

  const stored = await ContentDraft.find(allPosts(options.clientId))
    .sort({ createdAt: -1 })
    .select("title fullContent contentFingerprint status approvalStatus publishingStatus scheduledDate structure editorialVersion revisions.fullContent")
    .lean<StoredPost[]>();
  const others = stored.filter((post) => String(post._id) !== options.revisionOf?.id && post.fullContent);

  for (const post of stored) {
    if ((post.contentFingerprint ?? fingerprintPostText(post.fullContent)) === fingerprint) {
      return reject(`Duplicate of ${label(post)}`);
    }
    if (post.revisions?.some((revision) => revision.fullContent && fingerprintPostText(revision.fullContent) === fingerprint)) {
      return reject(`Duplicate of an earlier version of ${label(post)}`);
    }
  }

  const revision = options.revisionOf;
  if (revision) {
    const same = lexicalSimilarity(content, strip(revision.previous));
    const limit = revision.mode === "regenerate" ? 0.4 : 0.9;
    if (same >= limit) return reject("The new version is too close to the previous version");
    if (revision.mode === "regenerate" && edgeRepeated(openingOf(content), openingOf(revision.previous))) {
      return reject("The new version repeats the opening of the previous version");
    }
  }

  let embedding = options.cached?.fingerprint === fingerprint ? options.cached.embedding : undefined;
  let embeddingModel = embedding ? options.cached?.embeddingModel : undefined;
  if (!embedding) {
    const fresh = await embed([options.content]);
    embedding = fresh?.vectors[0];
    embeddingModel = fresh?.model;
  }
  const result: DuplicateCheck = { duplicate: false, reason: "", fingerprint, embedding, embeddingModel };
  if (!others.length) return result;

  const isApproved = (post: StoredPost) => ["approved", "published"].includes(displayStatus(post));
  const opening = openingOf(content);
  const closing = closingOf(content);
  let closest: { post: StoredPost; score: number } | null = null;

  for (const [index, post] of others.entries()) {
    const earlier = strip(post.fullContent);
    const lexical = lexicalSimilarity(content, earlier);
    const vocab = vocabularySimilarity(content, earlier);
    const lexicalLimit = !embedding
      ? DUPLICATE_LIMITS.lexicalStrict - (isApproved(post) ? 0.04 : 0)
      : isApproved(post)
        ? DUPLICATE_LIMITS.lexicalApproved
        : DUPLICATE_LIMITS.lexical;
    const vocabLimit = (embedding ? DUPLICATE_LIMITS.vocabulary : DUPLICATE_LIMITS.vocabularyStrict) - (isApproved(post) ? 0.05 : 0);
    if (lexical >= lexicalLimit || vocab >= vocabLimit) {
      return reject(`Too similar in wording to ${label(post)}`);
    }
    if (edgeRepeated(opening, openingOf(earlier))) return reject(`Repeats the opening of ${label(post)}`);
    if (edgeRepeated(closing, closingOf(earlier))) return reject(`Repeats the conclusion of ${label(post)}`);

    const sameFormat = Boolean(options.structure?.format) && options.structure?.format === post.structure?.format;
    if (sameFormat && index < RECENT_WINDOW) {
      const sameEdges = options.structure?.opening === post.structure?.opening && options.structure?.closing === post.structure?.closing;
      if (sameEdges && shapeOf(content) === shapeOf(earlier) && vocab >= 0.2) {
        return reject(`Repeats the structure of ${label(post)}`);
      }
    }
    if (!embedding && vocab >= 0.3 && (!closest || vocab > closest.score)) closest = { post, score: vocab };
  }

  if (!embedding) {
    if (closest) result.borderline = { content: closest.post.fullContent, similarity: closest.score };
    return result;
  }

  const window = others.slice(0, SEMANTIC_WINDOW);
  const vectors = await ContentDraft.find({ ...allPosts(options.clientId), _id: { $in: window.map((post) => post._id) } })
    .select("+embedding embeddingModel")
    .lean<StoredPost[]>();
  const byId = new Map<string, number[]>();
  for (const item of vectors) {
    if (item.embedding?.length && item.embeddingModel === embeddingModel) byId.set(String(item._id), item.embedding);
  }
  const missing = window.filter((post) => !byId.has(String(post._id))).slice(0, BACKFILL_LIMIT);
  if (missing.length) {
    const filled = await embed(missing.map((post) => post.fullContent));
    if (filled && filled.model === embeddingModel) {
      await Promise.all(
        missing.map((post, index) => {
          byId.set(String(post._id), filled.vectors[index]);
          return ContentDraft.updateOne(
            { _id: post._id, ...allPosts(options.clientId), fullContent: post.fullContent },
            { $set: { embedding: filled.vectors[index], embeddingModel } },
            { timestamps: false },
          );
        }),
      );
    }
  }

  for (const post of window) {
    const vector = byId.get(String(post._id));
    if (!vector) continue;
    const score = cosineSimilarity(embedding, vector);
    if (score >= (isApproved(post) ? DUPLICATE_LIMITS.semanticApproved : DUPLICATE_LIMITS.semantic)) {
      return reject(`Too similar in meaning to ${label(post)}`);
    }
    if (score >= DUPLICATE_LIMITS.borderline && (!closest || score > closest.score)) closest = { post, score };
  }
  if (closest) result.borderline = { content: closest.post.fullContent, similarity: closest.score };
  return result;
}

/** Manual edits are only refused when the same text already exists. */
export async function assertNotExactDuplicate(clientId: string, draftId: string, content: string): Promise<string> {
  const fingerprint = fingerprintPostText(content);
  const clash = await ContentDraft.exists({ ...allPosts(clientId), _id: { $ne: draftId }, contentFingerprint: fingerprint });
  if (clash) throw new UserError("Another post already has exactly this text", 409);
  return fingerprint;
}

/** Recent structures and openings, newest first, so the next post can differ. */
export async function recentPostShapes(clientId: string, excludeId?: string) {
  const posts = await ContentDraft.find({
    clientId,
    editorialVersion: EDITORIAL_VERSION,
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(8)
    .select("title fullContent structure")
    .lean<StoredPost[]>();
  return {
    structures: posts.flatMap((post) =>
      post.structure?.format
        ? [{ format: post.structure.format, opening: post.structure.opening ?? "", closing: post.structure.closing ?? "" }]
        : [],
    ),
    openings: posts.map((post) => openingOf(post.fullContent)).filter(Boolean),
    summaries: posts.map((post) => `${post.title ?? ""}: ${openingOf(post.fullContent)} … ${closingOf(post.fullContent)}`),
  };
}
