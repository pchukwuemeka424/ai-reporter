import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runResearchAgent } from "@/agents/research/agent";
import { runVerificationAgent } from "@/agents/verification/agent";
import { runRiskAnalysisAgent } from "@/agents/risk-analysis/agent";
import { runStrategyAgent } from "@/agents/strategy/agent";
import { runFacebookWriter } from "@/agents/writers/facebook";
import { runLinkedInWriter } from "@/agents/writers/linkedin";
import { runFactCheckAgent } from "@/agents/fact-checker/agent";
import { runSafetyAgent } from "@/agents/safety/agent";
import { runQualityAgent } from "@/agents/quality/agent";
import { canSubmitForApproval, validatePublicationStructure } from "@/lib/content/quality";
import { getSettings } from "@/services/settings/settings.service";
import type { EvidenceRecord, QualityScores } from "@/types";

const DailyState = Annotation.Root({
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
  facebookContent: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  facebookHashtags: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  linkedinContent: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  linkedinHashtags: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  facebookFactCheck: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  linkedinFactCheck: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  facebookSafety: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  linkedinSafety: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  facebookQuality: Annotation<QualityScores | null>({ reducer: (_, next) => next, default: () => null }),
  linkedinQuality: Annotation<QualityScores | null>({ reducer: (_, next) => next, default: () => null }),
  facebookNotes: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  linkedinNotes: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  revisionAttempt: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  facebookReady: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  linkedinReady: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  failureReason: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
});

export type DailyGraphState = typeof DailyState.State;

async function researchNode(state: DailyGraphState) {
  const research = await runResearchAgent({
    workflowRunId: state.workflowRunId,
    topicTitle: state.topicTitle,
    topicDescription: state.topicDescription,
    evidence: state.evidence,
  });
  return {
    researchSummary: research.summary,
  };
}

async function verifyNode(state: DailyGraphState) {
  const verification = await runVerificationAgent({
    workflowRunId: state.workflowRunId,
    topicTitle: state.topicTitle,
    evidence: state.evidence,
    findingsSummary: state.researchSummary,
  });
  if (!verification.verified) {
    return {
      verified: false,
      failureReason: verification.evidenceNotes || "Verification failed",
    };
  }
  return {
    verified: true,
    confirmedFacts: verification.confirmedFacts,
    // From here on, only sources that support a confirmed fact exist.
    evidence: verification.citedEvidence,
  };
}

async function analyseNode(state: DailyGraphState) {
  const analysis = await runRiskAnalysisAgent({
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
    workflowRunId: state.workflowRunId,
    topicTitle: state.topicTitle,
    pillarKey: state.pillarKey,
    riskSummary: state.analysisText,
  });
  return {
    angle: strategy.angle,
    discussionQuestion: strategy.discussionQuestion,
  };
}

async function writeNode(state: DailyGraphState) {
  const sources = state.evidence.map((item) => `${item.sourceTitle} — ${item.sourceUrl}`);
  const [facebook, linkedin] = await Promise.all([
    runFacebookWriter({
      workflowRunId: state.workflowRunId,
      topicTitle: state.topicTitle,
      facts: state.confirmedFacts,
      analysis: state.analysisText,
      angle: state.angle,
      question: state.discussionQuestion,
      sources,
    }),
    runLinkedInWriter({
      workflowRunId: state.workflowRunId,
      topicTitle: state.topicTitle,
      facts: state.confirmedFacts,
      analysis: state.analysisText,
      angle: state.angle,
      question: state.discussionQuestion,
      sources,
    }),
  ]);
  return {
    facebookContent: facebook.content,
    facebookHashtags: facebook.hashtags,
    linkedinContent: linkedin.content,
    linkedinHashtags: linkedin.hashtags,
  };
}

async function reviewNode(state: DailyGraphState) {
  const evidenceText = state.evidence.map((item) => item.extractedText).join("\n\n");
  const settings = await getSettings();
  const minimum = settings.qualityMinimumScore ?? 80;

  const [fbFact, liFact, fbSafe, liSafe] = await Promise.all([
    runFactCheckAgent({
      workflowRunId: state.workflowRunId,
      platform: "facebook",
      content: state.facebookContent,
      facts: state.confirmedFacts,
      evidenceText,
    }),
    runFactCheckAgent({
      workflowRunId: state.workflowRunId,
      platform: "linkedin",
      content: state.linkedinContent,
      facts: state.confirmedFacts,
      evidenceText,
    }),
    runSafetyAgent({
      workflowRunId: state.workflowRunId,
      platform: "facebook",
      content: state.facebookContent,
    }),
    runSafetyAgent({
      workflowRunId: state.workflowRunId,
      platform: "linkedin",
      content: state.linkedinContent,
    }),
  ]);

  const [fbQuality, liQuality] = await Promise.all([
    runQualityAgent({
      workflowRunId: state.workflowRunId,
      platform: "facebook",
      content: state.facebookContent,
      factCheckPassed: fbFact.passed,
      safetyPassed: fbSafe.passed,
    }),
    runQualityAgent({
      workflowRunId: state.workflowRunId,
      platform: "linkedin",
      content: state.linkedinContent,
      factCheckPassed: liFact.passed,
      safetyPassed: liSafe.passed,
    }),
  ]);

  const urls = state.evidence.map((item) => item.sourceUrl);
  const fbStructure = validatePublicationStructure("facebook", state.facebookContent, urls);
  const liStructure = validatePublicationStructure("linkedin", state.linkedinContent, urls);

  return {
    facebookFactCheck: fbFact.passed && fbStructure.length === 0,
    linkedinFactCheck: liFact.passed && liStructure.length === 0,
    facebookSafety: fbSafe.passed,
    linkedinSafety: liSafe.passed,
    facebookQuality: fbQuality,
    linkedinQuality: liQuality,
    facebookNotes: [fbFact.correctedNotes, fbSafe.issues.join("; "), fbQuality.notes, fbStructure.join("; ")]
      .filter(Boolean)
      .join(" | "),
    linkedinNotes: [liFact.correctedNotes, liSafe.issues.join("; "), liQuality.notes, liStructure.join("; ")]
      .filter(Boolean)
      .join(" | "),
    facebookReady: canSubmitForApproval({
      factCheckPassed: fbFact.passed && fbStructure.length === 0,
      safetyPassed: fbSafe.passed,
      qualityTotal: fbQuality.total,
      minimumScore: minimum,
    }),
    linkedinReady: canSubmitForApproval({
      factCheckPassed: liFact.passed && liStructure.length === 0,
      safetyPassed: liSafe.passed,
      qualityTotal: liQuality.total,
      minimumScore: minimum,
    }),
  };
}

async function reviseNode(state: DailyGraphState) {
  const sources = state.evidence.map((item) => `${item.sourceTitle} — ${item.sourceUrl}`);
  const updates: Partial<DailyGraphState> = { revisionAttempt: state.revisionAttempt + 1 };

  if (!state.facebookReady) {
    const facebook = await runFacebookWriter({
      workflowRunId: state.workflowRunId,
      topicTitle: state.topicTitle,
      facts: state.confirmedFacts,
      analysis: state.analysisText,
      angle: state.angle,
      question: state.discussionQuestion,
      sources,
      revisionInstructions: `Revise the Facebook draft. Notes: ${state.facebookNotes}`,
    });
    updates.facebookContent = facebook.content;
    updates.facebookHashtags = facebook.hashtags;
  }

  if (!state.linkedinReady) {
    const linkedin = await runLinkedInWriter({
      workflowRunId: state.workflowRunId,
      topicTitle: state.topicTitle,
      facts: state.confirmedFacts,
      analysis: state.analysisText,
      angle: state.angle,
      question: state.discussionQuestion,
      sources,
      revisionInstructions: `Revise the LinkedIn draft independently. Notes: ${state.linkedinNotes}`,
    });
    updates.linkedinContent = linkedin.content;
    updates.linkedinHashtags = linkedin.hashtags;
  }

  return updates;
}

function afterVerify(state: DailyGraphState) {
  return state.verified ? "analyse" : "halt";
}

async function afterReview(state: DailyGraphState) {
  const settings = await getSettings();
  const maxAttempts = settings.maxRevisionAttempts ?? 3;
  if (state.facebookReady && state.linkedinReady) return "done";
  if (state.revisionAttempt >= maxAttempts) return "done";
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
  workflowRunId: string;
  topicId: string;
  topicTitle: string;
  topicDescription: string;
  pillarKey: string;
  evidence: EvidenceRecord[];
}) {
  const graph = buildDailyContentGraph();
  return graph.invoke({
    workflowRunId: input.workflowRunId,
    topicId: input.topicId,
    topicTitle: input.topicTitle,
    topicDescription: input.topicDescription,
    pillarKey: input.pillarKey,
    evidence: input.evidence,
  });
}
