export type Platform = "facebook" | "linkedin";

export type DraftStatus =
  | "generating"
  | "pending_review"
  | "fact_check_failed"
  | "safety_failed"
  | "quality_failed"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "revision_requested"
  | "regenerating"
  | "manually_published"
  | "published";

export type GenerationStatus = "generating" | "completed" | "failed";
export type ApprovalStatus = "pending" | "approved" | "rejected";
export type ApprovalSource = "telegram" | "dashboard";
export type PublishingStatus = "scheduled" | "published" | "failed" | "cancelled";

export type ApprovalDecision =
  | "approve"
  | "edit"
  | "regenerate"
  | "reject"
  | "view_sources";

export type WorkflowStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type AgentName =
  | "assignment-editor"
  | "topic-strategist"
  | "desk-research"
  | "research-verification"
  | "risk-analysis"
  | "editorial-standards"
  | "professional-desk"
  | "copy-editor"
  | "fact-checker"
  | "safety-compliance"
  | "editorial-quality";

export type LlmRole =
  | "research"
  | "analysis"
  | "writing"
  | "factChecking"
  | "editorial";

export type SourceReliability =
  | "primary"
  | "official"
  | "reputable"
  | "secondary"
  | "unverified";

export type TopicKind = "breaking" | "evergreen";

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Present when the provider reports the charge for this call. */
  costUsd?: number;
}

export interface QualityScores {
  factualAccuracy: number;
  timeliness: number;
  engagement: number;
  originality: number;
  clarity: number;
  sourceQuality: number;
  /** Analytical and technical substance. Older drafts do not have it. */
  depth?: number;
  total: number;
  /** Separate writing assessment out of 10. Older drafts do not have it. */
  writingScore?: number;
  grammarIssues?: string[];
  writingIssues?: string[];
}

export interface TopicScoreBreakdown {
  relevance: number;
  freshness: number;
  significance: number;
  audienceInterest: number;
  evidence: number;
  originality: number;
  total: number;
}

/** The strategist's editorial estimates, not measured post performance. */
export interface IdeaScores {
  hookStrength: number;
  discussionPotential: number;
  audienceRelevance: number;
  leadPotential: number;
  originality: number;
  total: number;
}

export interface EvidenceRecord {
  /** Short label the model uses to cite this record, e.g. "S1". */
  ref: string;
  sourceId?: string;
  sourceUrl: string;
  sourceTitle: string;
  publisher: string;
  publicationDate?: string;
  retrievalDate: string;
  extractedText: string;
  reliability: SourceReliability;
  claimsSupported: string[];
}

export interface ConfirmedFact {
  fact: string;
  sources: string[];
}

export interface RetrievedChunk {
  documentId: string;
  chunkId: string;
  title: string;
  text: string;
  score: number;
  sourceUrl?: string;
  publisher?: string;
  category?: string;
}

/** Everything a run needs to know about the client it is writing for. */
export interface ClientProfile {
  clientId: string;
  name: string;
  timezone: string;
  brandVoice: string;
  audience: string;
  bannedPhrases: string[];
  callToAction: string;
  pillarKeys: string[];
  platforms: Platform[];
  approvers: string[];
  dailyTopicCount: number;
  topicRepeatDays: number;
  regionalRelevance: string;
  technicalDepth: string;
  postLength: "short" | "medium" | "long";
  hashtags: string[];
  qualityMinimumScore: number;
  generationHour: number;
  generationMinute: number;
  active: boolean;
  publishingPaused: boolean;
}
