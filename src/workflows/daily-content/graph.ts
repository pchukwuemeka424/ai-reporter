import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runResearchAgent } from "@/agents/research/agent";
import { runVerificationAgent } from "@/agents/verification/agent";
import { runRiskAnalysisAgent } from "@/agents/risk-analysis/agent";
import { runStrategyAgent } from "@/agents/strategy/agent";
import { runWriter } from "@/agents/writers/writer";
import { runFactCheckAgent } from "@/agents/fact-checker/agent";
import { runSafetyAgent } from "@/agents/safety/agent";
import { runQualityAgent } from "@/agents/quality/agent";
import { canSubmitForApproval, validatePublicationStructure } from "@/lib/content/quality";
import { POST_LENGTH_LIMITS } from "@/lib/clients/profile";
import { getSettings } from "@/services/settings/settings.service";
import type { ClientProfile, EvidenceRecord, Platform, QualityScores } from "@/types";

export interface PlatformDraft {
  content: string;
  hashtags: string[];
  factCheck: boolean;
  safety: boolean;
  quality: QualityScores | null;
  notes: string;
  ready: boolean;
}

const DailyState = Annotation.Root({
  clientId: Annotation<string>,
  profile: Annotation<ClientProfile>,
  workflowRunId: Annotation<string>,
  topicId: Annotation<string>,
  topicTitle: Annotation<string>,
  topicDescription: Annotation<string>,
  pillarKey: Annotation<string>,
  evidence: Annotation<EvidenceRecord[]>({ reducer: (_, next) => next, default: () => [] }),
  researchSummary: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  verified: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  confirmedFacts: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  analysisText: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  angle: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  discussionQuestion: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  drafts: Annotation<Partial<Record<Platform, PlatformDraft>>>({ reducer: (_, next) => next, default: () => ({}) }),
  revisionAttempt: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  failureReason: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
});

export type DailyGraphState = typeof DailyState.State;

function structureRules(profile: ClientProfile) {
  const limits = POST_LENGTH_LIMITS[profile.postLength] ?? POST_LENGTH_LIMITS.medium;
  return { bannedPhrases: profile.bannedPhrases, minLength: limits.min, maxLength: limits.max };
}

async function researchNode(state: DailyGraphState) {
  const research = await runResearchAgent({
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    topicTitle: state.topicTitle,
    topicDescription: state.topicDescription,
    evidence: state.evidence,
  });
  return { researchSummary: research.summary };
}

async function verifyNode(state: DailyGraphState) {
  const verification = await runVerificationAgent({
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    topicTitle: state.topicTitle,
    evidence: state.evidence,
    findingsSummary: state.researchSummary,
  });
  if (!verification.verified) {
    return { verified: false, failureReason: verification.evidenceNotes || "Verification failed" };
  }
  return {
    verified: true,
    confirmedFacts: verification.confirmedFacts,
    evidence: verification.citedEvidence,
  };
}

async function analyseNode(state: DailyGraphState) {
  const analysis = await runRiskAnalysisAgent({
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    topicTitle: state.topicTitle,
    confirmedFacts: state.confirmedFacts,
  });
  return {
    analysisText: [
      analysis.plainLanguageExplanation,
      analysis.technicalImpact,
      analysis.businessImpact,
      analysis.privacyImpact,
      ...analysis.recommendedPractices,
    ].join("\n"),
  };
}

async function strategyNode(state: DailyGraphState) {
  const strategy = await runStrategyAgent({
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    topicTitle: state.topicTitle,
    pillarKey: state.pillarKey,
    riskSummary: state.analysisText,
    profile: state.profile,
  });
  return { angle: strategy.angle, discussionQuestion: strategy.discussionQuestion };
}

async function writePlatform(state: DailyGraphState, platform: Platform, revisionInstructions?: string) {
  const sources = state.evidence.map((item) => `${item.sourceTitle} — ${item.sourceUrl}`);
  return runWriter({
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    platform,
    profile: state.profile,
    topicTitle: state.topicTitle,
    facts: state.confirmedFacts,
    analysis: state.analysisText,
    angle: state.angle,
    question: state.discussionQuestion,
    sources,
    revisionInstructions,
  });
}

async function writeNode(state: DailyGraphState) {
  const drafts: Partial<Record<Platform, PlatformDraft>> = { ...state.drafts };
  await Promise.all(
    state.profile.platforms.map(async (platform) => {
      const written = await writePlatform(state, platform);
      drafts[platform] = {
        content: written.content,
        hashtags: written.hashtags,
        factCheck: false,
        safety: false,
        quality: null,
        notes: "",
        ready: false,
      };
    }),
  );
  return { drafts };
}

async function reviewNode(state: DailyGraphState) {
  const evidenceText = state.evidence.map((item) => item.extractedText).join("\n\n");
  const urls = state.evidence.map((item) => item.sourceUrl);
  const minimum = state.profile.qualityMinimumScore;
  const drafts: Partial<Record<Platform, PlatformDraft>> = {};

  await Promise.all(
    state.profile.platforms.map(async (platform) => {
      const draft = state.drafts[platform];
      if (!draft) return;
      const [fact, safety] = await Promise.all([
        runFactCheckAgent({
          clientId: state.clientId,
          workflowRunId: state.workflowRunId,
          platform,
          content: draft.content,
          facts: state.confirmedFacts,
          evidenceText,
        }),
        runSafetyAgent({
          clientId: state.clientId,
          workflowRunId: state.workflowRunId,
          platform,
          content: draft.content,
        }),
      ]);
      const quality = await runQualityAgent({
        clientId: state.clientId,
        workflowRunId: state.workflowRunId,
        platform,
        content: draft.content,
        factCheckPassed: fact.passed,
        safetyPassed: safety.passed,
      });
      const structure = validatePublicationStructure(platform, draft.content, urls, structureRules(state.profile));
      const factCheck = fact.passed && structure.length === 0;
      drafts[platform] = {
        ...draft,
        factCheck,
        safety: safety.passed,
        quality,
        notes: [fact.correctedNotes, safety.issues.join("; "), quality.notes, structure.join("; ")].filter(Boolean).join(" | "),
        ready: canSubmitForApproval({
          factCheckPassed: factCheck,
          safetyPassed: safety.passed,
          qualityTotal: quality.total,
          minimumScore: minimum,
        }),
      };
    }),
  );
  return { drafts };
}

async function reviseNode(state: DailyGraphState) {
  const drafts: Partial<Record<Platform, PlatformDraft>> = { ...state.drafts };
  await Promise.all(
    state.profile.platforms.map(async (platform) => {
      const draft = drafts[platform];
      if (!draft || draft.ready) return;
      const written = await writePlatform(state, platform, `Revise the ${platform} draft. Notes: ${draft.notes}`);
      drafts[platform] = { ...draft, content: written.content, hashtags: written.hashtags };
    }),
  );
  return { drafts, revisionAttempt: state.revisionAttempt + 1 };
}

function afterVerify(state: DailyGraphState) {
  return state.verified ? "analyse" : "halt";
}

async function afterReview(state: DailyGraphState) {
  const settings = await getSettings();
  const maxAttempts = settings.maxRevisionAttempts ?? 3;
  const ready = state.profile.platforms.every((platform) => state.drafts[platform]?.ready);
  if (ready || state.revisionAttempt >= maxAttempts) return "done";
  return "revise";
}

export function buildDailyContentGraph() {
  return new StateGraph(DailyState)
    .addNode("research", researchNode)
    .addNode("verify", verifyNode)
    .addNode("analyse", analyseNode)
    .addNode("strategy", strategyNode)
    .addNode("write", writeNode)
    .addNode("review", reviewNode)
    .addNode("revise", reviseNode)
    .addNode("halt", async (state: DailyGraphState) => state)
    .addEdge(START, "research")
    .addEdge("research", "verify")
    .addConditionalEdges("verify", afterVerify, { analyse: "analyse", halt: "halt" })
    .addEdge("analyse", "strategy")
    .addEdge("strategy", "write")
    .addEdge("write", "review")
    .addConditionalEdges("review", afterReview, { revise: "revise", done: END })
    .addEdge("revise", "review")
    .addEdge("halt", END)
    .compile();
}

export async function runDailyContentGraph(input: {
  clientId: string;
  profile: ClientProfile;
  workflowRunId: string;
  topicId: string;
  topicTitle: string;
  topicDescription: string;
  pillarKey: string;
  evidence: EvidenceRecord[];
}) {
  return buildDailyContentGraph().invoke(input);
}
