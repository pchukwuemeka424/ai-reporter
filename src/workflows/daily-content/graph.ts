import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runResearchAgent } from "@/agents/research/agent";
import { runVerificationAgent } from "@/agents/verification/agent";
import { runRiskAnalysisAgent } from "@/agents/risk-analysis/agent";
import { runStrategyAgent } from "@/agents/strategy/agent";
import { runWriter } from "@/agents/writers/writer";
import { runCopyEditor } from "@/agents/copy-editor/agent";
import { runFactCheckAgent } from "@/agents/fact-checker/agent";
import { runSafetyAgent } from "@/agents/safety/agent";
import { runQualityAgent } from "@/agents/quality/agent";
import { canSubmitForApproval, writingPassed, linksIn, reviewNotes, validatePublicationStructure } from "@/lib/content/quality";
import { humanise } from "@/lib/content/humanise";
import { POST_LENGTH_LIMITS } from "@/lib/clients/profile";
import { getSettings } from "@/services/settings/settings.service";
import type { ClientProfile, EvidenceRecord, Platform, QualityScores } from "@/types";
import { getWorkflowTrace, setTraceSource, traceStorage, withPlatformBranch, withTrace } from "@/lib/live/context";
import { recordLiveEvent } from "@/lib/live/events";

export interface PlatformPlan {
  audience: string;
  hook: string;
  exampleScenario: string;
  discussionQuestion: string;
}

export interface PlatformDraft {
  content: string;
  title?: string;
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
  hook: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  exampleScenario: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  platformPlans: Annotation<Partial<Record<Platform, PlatformPlan>>>({ reducer: (_, next) => next, default: () => ({}) }),
  lockedHook: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  lockedQuestion: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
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
    audience: state.profile.audience,
    pillarKey: state.pillarKey,
  });
  const schoolRelevant =
    state.pillarKey === "schools-and-children" ||
    /\b(parents?|teachers?|schools?|children|child|educators?|pupils?|families)\b/i.test(state.profile.audience);
  return {
    analysisText: [
      analysis.plainLanguageExplanation,
      analysis.attackerPattern,
      analysis.technicalImpact,
      analysis.businessImpact,
      analysis.privacyImpact,
      schoolRelevant ? analysis.schoolOrChildImpact : "",
      ...analysis.recommendedPractices,
    ]
      .filter((part) => part && part.trim())
      .join("\n"),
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
    chosenHook: state.lockedHook,
    chosenQuestion: state.lockedQuestion,
    suggestedQuestion: state.lockedQuestion ? "" : state.discussionQuestion,
  });
  const lockedHook = strategy.chosenHookUnsupported ? "" : state.lockedHook;
  const shared: PlatformPlan = {
    audience: strategy.audience.trim() || state.profile.audience,
    discussionQuestion: state.lockedQuestion || strategy.discussionQuestion.trim() || state.discussionQuestion,
    hook: lockedHook || humanise(strategy.hook.trim() || state.hook),
    exampleScenario: humanise(strategy.exampleScenario.trim()),
  };
  const platformPlans: Partial<Record<Platform, PlatformPlan>> = {};
  for (const platform of state.profile.platforms) {
    const plan = platform === "linkedin" ? strategy.linkedinPlan : strategy.facebookPlan;
    platformPlans[platform] = {
      audience: plan?.audience.trim() || shared.audience,
      hook: lockedHook || humanise(plan?.hook.trim() || "") || shared.hook,
      exampleScenario: humanise(plan?.exampleScenario.trim() || "") || shared.exampleScenario,
      discussionQuestion: state.lockedQuestion || plan?.discussionQuestion.trim() || shared.discussionQuestion,
    };
  }
  return {
    angle: strategy.angle,
    lockedHook,
    discussionQuestion: shared.discussionQuestion,
    hook: shared.hook,
    exampleScenario: shared.exampleScenario,
    platformPlans,
  };
}

async function writePlatform(state: DailyGraphState, platform: Platform, revisionInstructions?: string) {
  const sources = state.evidence.map((item) => `${item.sourceTitle}: ${item.sourceUrl}`);
  const plan = state.platformPlans?.[platform];
  const audience = plan?.audience || state.profile.audience;
  const profile = {
    ...state.profile,
    audience: audience === state.profile.audience ? audience : `${audience} (selected from: ${state.profile.audience})`,
  };
  const title = state.drafts[platform]?.title || state.topicTitle;
  const written = await runWriter({
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    platform,
    profile,
    topicTitle: title,
    facts: state.confirmedFacts,
    analysis: state.analysisText,
    angle: state.angle,
    question: plan?.discussionQuestion || state.discussionQuestion,
    hook: plan?.hook || state.hook,
    exampleScenario: plan?.exampleScenario || state.exampleScenario,
    sources,
    revisionInstructions,
    lockedHook: Boolean(state.lockedHook),
    lockedQuestion: Boolean(state.lockedQuestion),
  });
  const edited = await runCopyEditor({
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    platform,
    profile,
    topicTitle: title,
    content: written.content,
    facts: state.confirmedFacts,
    audience,
    lockedHook: state.lockedHook,
    lockedQuestion: state.lockedQuestion,
    revisionInstructions,
  });
  return { ...written, content: edited.content, title: edited.title };
}

async function writeNode(state: DailyGraphState) {
  const drafts: Partial<Record<Platform, PlatformDraft>> = { ...state.drafts };
  await Promise.all(
    state.profile.platforms.map((platform) => withPlatformBranch(state.workflowRunId, platform, "editorial-standards", async () => {
      const written = await writePlatform(state, platform);
      drafts[platform] = {
        content: written.content,
        title: written.title,
        hashtags: written.hashtags,
        factCheck: false,
        safety: false,
        quality: null,
        notes: "",
        ready: false,
      };
    })),
  );
  return { drafts };
}

async function reviewNode(state: DailyGraphState) {
  const evidenceText = state.evidence.map((item) => item.extractedText).join("\n\n");
  const urls = [...state.evidence.map((item) => item.sourceUrl), ...linksIn(state.profile.callToAction)];
  const minimum = state.profile.qualityMinimumScore;
  const drafts: Partial<Record<Platform, PlatformDraft>> = {};

  await Promise.all(
    state.profile.platforms.map((platform) => withPlatformBranch(state.workflowRunId, platform, "copy-editor", async () => {
      const draft = state.drafts[platform];
      if (!draft) return;
      const [fact, safety] = await Promise.all([
        withPlatformBranch(state.workflowRunId, platform, "copy-editor", () => runFactCheckAgent({
          clientId: state.clientId,
          workflowRunId: state.workflowRunId,
          platform,
          content: draft.content,
          facts: state.confirmedFacts,
          evidenceText,
          callToAction: state.profile.callToAction,
        })),
        withPlatformBranch(state.workflowRunId, platform, "copy-editor", () => runSafetyAgent({
          clientId: state.clientId,
          workflowRunId: state.workflowRunId,
          platform,
          content: draft.content,
        })),
      ]);
      setTraceSource(
        state.workflowRunId,
        "fact-checker",
        `Fact check: ${fact.passed ? "passed" : "failed"}. Safety: ${safety.passed ? "passed" : "failed"}.`,
      );
      await recordLiveEvent({
        clientId: state.clientId,
        workflowRunId: state.workflowRunId,
        from: "safety-compliance",
        to: "editorial-quality",
        platform,
        status: "completed",
        summary: `Safety review ${safety.passed ? "passed" : "failed"}`,
      });
      const quality = await runQualityAgent({
        clientId: state.clientId,
        workflowRunId: state.workflowRunId,
        platform,
        content: draft.content,
        factCheckPassed: fact.passed,
        safetyPassed: safety.passed,
        facts: state.confirmedFacts,
        sources: state.evidence.map((item) => `${item.publisher}: ${item.sourceTitle}`),
        profile: state.profile,
        title: draft.title || state.topicTitle,
        audience: state.platformPlans?.[platform]?.audience,
      });
      const structure = validatePublicationStructure(platform, draft.content, urls, structureRules(state.profile));
      const factCheck = fact.passed && structure.length === 0;
      drafts[platform] = {
        ...draft,
        factCheck,
        safety: safety.passed,
        quality,
        notes: reviewNotes({ fact, safety, quality: quality.notes, structure }),
        ready: canSubmitForApproval({
          factCheckPassed: factCheck,
          safetyPassed: safety.passed,
          qualityTotal: quality.total,
          minimumScore: minimum,
          writingPassed: writingPassed(quality),
        }),
      };
    })),
  );
  return { drafts };
}

async function reviseNode(state: DailyGraphState) {
  const drafts: Partial<Record<Platform, PlatformDraft>> = { ...state.drafts };
  await Promise.all(
    state.profile.platforms.map((platform) => withPlatformBranch(state.workflowRunId, platform, "editorial-quality", async () => {
      const draft = drafts[platform];
      if (!draft || draft.ready) return;
      setTraceSource(state.workflowRunId, "editorial-quality", `Revision ${state.revisionAttempt + 1}: ${draft.notes}`);
      const written = await writePlatform(state, platform, `Improve this ${platform} draft. Fix every problem in the notes and keep what already works.\nPrevious draft:\n${draft.content}\n\nNotes: ${draft.notes}`);
      drafts[platform] = { ...draft, content: written.content, title: written.title, hashtags: written.hashtags };
    })),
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
    .addNode("halt", async (state: DailyGraphState) => {
      await recordLiveEvent({
        clientId: state.clientId,
        workflowRunId: state.workflowRunId,
        from: "research-verification",
        to: "halt",
        status: "skipped",
        summary: state.failureReason || "Verification failed",
      });
      return state;
    })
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
  /** Chosen by a person before the run. Empty for desk assignments. */
  hook?: string;
  discussionQuestion?: string;
  /** False when the supplied question was generated automatically. */
  questionChosen?: boolean;
}) {
  const { questionChosen, ...rest } = input;
  const parent = traceStorage.getStore() ?? getWorkflowTrace(input.workflowRunId);
  const assignment = parent?.shared.get("assignment-editor");
  return withTrace(
    {
      workflowRunId: input.workflowRunId,
      workflowType: parent?.workflowType ?? "daily-content",
      topic: input.topicTitle,
      current: assignment ?? { from: "editor", summary: input.topicTitle },
    },
    async () => {
      const context = traceStorage.getStore()!;
      for (const key of [...context.shared.keys()]) {
        if (key.startsWith("branch:")) context.shared.delete(key);
      }
      const result = await buildDailyContentGraph().invoke({
        ...rest,
        lockedHook: input.hook?.trim() || "",
        lockedQuestion: questionChosen === false ? "" : input.discussionQuestion?.trim() || "",
      });
      for (const platform of input.profile.platforms) {
        const draft = result.drafts?.[platform];
        if (!draft) continue;
        await recordLiveEvent({
          clientId: input.clientId,
          workflowRunId: input.workflowRunId,
          from: context.shared.get(`branch:${platform}`)?.from ?? "editorial-quality",
          to: draft.ready ? "telegram" : "halt",
          platform,
          status: draft.ready ? "waiting" : "skipped",
          summary: draft.ready
            ? `Draft passed all checks and is ready for Telegram: ${draft.title || input.topicTitle}`
            : `Draft did not pass review: ${draft.notes}`,
        });
      }
      if (parent) parent.current = { from: "editorial-quality", summary: input.topicTitle };
      return result;
    },
  );
}
