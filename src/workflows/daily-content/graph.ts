import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runResearchAgent } from "@/agents/research/agent";
import { runVerificationAgent } from "@/agents/verification/agent";
import { runRiskAnalysisAgent } from "@/agents/risk-analysis/agent";
import { runStrategyAgent, type PostStructure } from "@/agents/strategy/agent";
import { availableFormats } from "@/lib/content/editorial";
import { humanise } from "@/lib/content/humanise";
import { findGenericPhrase } from "@/lib/content/quality";
import { allowedRegionsFor, regionsIn, unexpectedRegions } from "@/lib/content/regions";
import { recentPostShapes } from "@/services/content/duplicate.service";
import { getSettings } from "@/services/settings/settings.service";
import type { ClientProfile, EvidenceRecord } from "@/types";
import { getWorkflowTrace, setTraceSource, traceStorage, withTrace } from "@/lib/live/context";
import { recordLiveEvent } from "@/lib/live/events";
import { reviewPost, writePost, type PostBrief, type ReviewedPost } from "@/workflows/daily-content/review";

/** Rewrites inside one attempt. The daily job adds its own bounded retries. */
const MAX_REWRITES = 2;

const field = <T,>(initial: () => T) => Annotation<T>({ reducer: (_, next) => next, default: initial });

const DailyState = Annotation.Root({
  clientId: Annotation<string>,
  profile: Annotation<ClientProfile>,
  workflowRunId: Annotation<string>,
  topicId: Annotation<string>,
  topicTitle: Annotation<string>,
  topicDescription: Annotation<string>,
  pillarKey: Annotation<string>,
  breaking: field(() => false),
  evidence: field<EvidenceRecord[]>(() => []),
  researchSummary: field(() => ""),
  verified: field(() => false),
  confirmedFacts: field<string[]>(() => []),
  analysisText: field(() => ""),
  angle: field(() => ""),
  discussionQuestion: field(() => ""),
  hook: field(() => ""),
  exampleScenario: field(() => ""),
  takeaway: field(() => ""),
  audience: field(() => ""),
  structure: field<PostStructure>(() => ({ format: "", opening: "", closing: "" })),
  allowedRegions: field<string[]>(() => []),
  avoid: field<string[]>(() => []),
  lockedHook: field(() => ""),
  lockedQuestion: field(() => ""),
  draft: field<ReviewedPost | null>(() => null),
  revisionAttempt: field(() => 0),
  failureReason: field(() => ""),
});

export type DailyGraphState = typeof DailyState.State;

function evidenceText(state: DailyGraphState): string {
  return state.evidence.map((item) => `${item.sourceTitle}\n${item.extractedText}`).join("\n\n");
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
    breaking: state.breaking,
  });
  if (!verification.verified) {
    return { verified: false, failureReason: verification.evidenceNotes || "Verification failed" };
  }
  return { verified: true, confirmedFacts: verification.confirmedFacts, evidence: verification.citedEvidence };
}

async function analyseNode(state: DailyGraphState) {
  const analysis = await runRiskAnalysisAgent({
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    topicTitle: state.topicTitle,
    confirmedFacts: state.confirmedFacts,
    audience: state.profile.audience,
    pillarKey: state.pillarKey,
    technicalDepth: state.profile.technicalDepth,
  });
  const parts: Array<[string, string]> = [
    ["Key insight", analysis.keyInsight],
    ["Mechanism", analysis.mechanism],
    ["Why it matters", analysis.whyItMatters],
    ["Business impact", analysis.businessImpact],
    ["Risks", analysis.risks],
    ["Opportunities", analysis.opportunities],
    ["Trade-offs", analysis.tradeOffs],
    ["Implementation challenges", analysis.implementationChallenges],
    ["Recommended practice", analysis.recommendedPractices.join("; ")],
  ];
  return {
    analysisText: parts
      .filter(([, text]) => text.trim())
      .map(([name, text]) => `${name}: ${text.trim()}`)
      .join("\n"),
  };
}

async function strategyNode(state: DailyGraphState) {
  const recent = await recentPostShapes(state.clientId);
  const scope = {
    chosenRegion: state.profile.regionalRelevance,
    topicText: `${state.topicTitle} ${state.topicDescription}`,
    evidenceText: `${state.confirmedFacts.join("\n")}\n${evidenceText(state)}`,
  };
  const chosenRegions = regionsIn(state.profile.regionalRelevance);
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
    recentStructures: recent.structures,
    recentOpenings: recent.openings,
    breaking: state.breaking,
    chosenRegions,
    candidateRegions: allowedRegionsFor(scope).filter((region) => !chosenRegions.includes(region)),
  });
  const allowedRegions = allowedRegionsFor({ ...scope, proposed: strategy.requiredRegions });
  // A chosen line that breaks the writing rules is offered as a suggestion only.
  const usable = (text: string) => !findGenericPhrase(text) && unexpectedRegions(text, allowedRegions).length === 0;
  const lockedHook = strategy.chosenHookUnsupported || !usable(state.lockedHook) ? "" : state.lockedHook;
  const lockedQuestion = usable(state.lockedQuestion) ? state.lockedQuestion : "";
  return {
    angle: strategy.angle.trim() || state.topicTitle,
    audience: strategy.audience.trim(),
    lockedHook,
    lockedQuestion,
    discussionQuestion: lockedQuestion || humanise(strategy.discussionQuestion),
    hook: lockedHook || humanise(strategy.hook.trim() || state.hook),
    exampleScenario: humanise(strategy.exampleScenario.trim()),
    takeaway: strategy.takeaway.trim(),
    structure: strategy.structure,
    allowedRegions,
    avoid: recent.summaries,
  };
}

function briefFor(state: DailyGraphState): PostBrief {
  const audience = state.audience;
  return {
    clientId: state.clientId,
    workflowRunId: state.workflowRunId,
    profile: {
      ...state.profile,
      audience: !audience || audience === state.profile.audience ? state.profile.audience : `${audience} (selected from: ${state.profile.audience})`,
    },
    topicTitle: state.topicTitle,
    facts: state.confirmedFacts,
    analysis: state.analysisText,
    angle: state.angle,
    question: state.discussionQuestion,
    hook: state.hook,
    exampleScenario: state.exampleScenario,
    takeaway: state.takeaway,
    structure: state.structure,
    allowedRegions: state.allowedRegions,
    avoid: state.avoid,
    sources: state.evidence.map((item) => `${item.publisher}: ${item.sourceTitle}`),
    sourceUrls: state.evidence.map((item) => item.sourceUrl),
    evidenceText: evidenceText(state),
    lockedHook: state.lockedHook,
    lockedQuestion: state.lockedQuestion,
  };
}

async function writeNode(state: DailyGraphState) {
  const brief = briefFor(state);
  return { draft: await reviewPost(brief, await writePost(brief)) };
}

async function reviseNode(state: DailyGraphState) {
  const draft = state.draft!;
  setTraceSource(state.workflowRunId, "editorial-quality", `Revision ${state.revisionAttempt + 1}: ${draft.notes}`);
  let next: DailyGraphState = state;
  if (draft.duplicate) {
    const [format] = availableFormats([state.structure.format], state.breaking);
    next = { ...state, structure: { ...state.structure, format }, lockedHook: "", lockedQuestion: "", hook: "" };
  }
  const brief = briefFor(next);
  const instructions = draft.duplicate
    ? `The previous attempt was rejected. ${draft.notes}\nDo not reuse this rejected text:\n${draft.content}`
    : `Improve this draft. Fix every problem in the notes and keep what already works.\nPrevious draft:\n${draft.content}\n\nNotes: ${draft.notes}`;
  return {
    draft: await reviewPost(brief, await writePost(brief, instructions)),
    structure: next.structure,
    lockedHook: next.lockedHook,
    lockedQuestion: next.lockedQuestion,
    revisionAttempt: state.revisionAttempt + 1,
  };
}

async function afterReview(state: DailyGraphState) {
  if (state.draft?.ready) return "done";
  const settings = await getSettings();
  const limit = Math.min(settings.maxRevisionAttempts ?? MAX_REWRITES, MAX_REWRITES);
  return state.revisionAttempt >= limit ? "done" : "revise";
}

export function buildDailyContentGraph() {
  return new StateGraph(DailyState)
    .addNode("research", researchNode)
    .addNode("verify", verifyNode)
    .addNode("analyse", analyseNode)
    .addNode("strategy", strategyNode)
    .addNode("write", writeNode)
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
      return {};
    })
    .addEdge(START, "research")
    .addEdge("research", "verify")
    .addConditionalEdges("verify", (state: DailyGraphState) => (state.verified ? "analyse" : "halt"), { analyse: "analyse", halt: "halt" })
    .addEdge("analyse", "strategy")
    .addEdge("strategy", "write")
    .addConditionalEdges("write", afterReview, { revise: "revise", done: END })
    .addConditionalEdges("revise", afterReview, { revise: "revise", done: END })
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
  breaking?: boolean;
  /** Chosen by a person before the run. Empty for desk assignments. */
  hook?: string;
  discussionQuestion?: string;
  /** False when the supplied question was generated automatically. */
  questionChosen?: boolean;
}): Promise<DailyGraphState> {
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
      const result = (await buildDailyContentGraph().invoke({
        ...rest,
        lockedHook: input.hook?.trim() || "",
        lockedQuestion: questionChosen === false ? "" : input.discussionQuestion?.trim() || "",
      })) as DailyGraphState;
      const draft = result.draft;
      if (draft) {
        await recordLiveEvent({
          clientId: input.clientId,
          workflowRunId: input.workflowRunId,
          from: context.current?.from ?? "editorial-quality",
          to: draft.ready ? "telegram" : "halt",
          status: draft.ready ? "waiting" : "skipped",
          summary: draft.ready
            ? `Post passed all checks and is ready for review: ${draft.title || input.topicTitle}`
            : `Post did not pass review and was discarded: ${draft.notes}`,
        });
      }
      if (parent) parent.current = { from: "editorial-quality", summary: input.topicTitle };
      return result;
    },
  );
}
