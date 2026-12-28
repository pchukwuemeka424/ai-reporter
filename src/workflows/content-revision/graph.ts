import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runWriter } from "@/agents/writers/writer";
import { runCopyEditor } from "@/agents/copy-editor/agent";
import { runFactCheckAgent } from "@/agents/fact-checker/agent";
import { runSafetyAgent } from "@/agents/safety/agent";
import { runQualityAgent } from "@/agents/quality/agent";
import { canSubmitForApproval, writingPassed, linksIn, reviewNotes, validatePublicationStructure } from "@/lib/content/quality";
import { POST_LENGTH_LIMITS } from "@/lib/clients/profile";
import type { ClientProfile, Platform, QualityScores } from "@/types";
import { setTraceSource, traceStorage, withTrace } from "@/lib/live/context";
import { recordLiveEvent } from "@/lib/live/events";

const RevisionState = Annotation.Root({
  clientId: Annotation<string>,
  profile: Annotation<ClientProfile>,
  workflowRunId: Annotation<string>,
  platform: Annotation<Platform>,
  topicTitle: Annotation<string>,
  facts: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  analysis: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  angle: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  question: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  hook: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  exampleScenario: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  sources: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  sourceUrls: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  evidenceText: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  instructions: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  content: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  title: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  lockedHook: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  lockedQuestion: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  hashtags: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  factCheckPassed: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  safetyPassed: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  quality: Annotation<QualityScores | null>({ reducer: (_, next) => next, default: () => null }),
  notes: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  ready: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
});

export async function runRevisionGraph(input: {
  clientId: string;
  profile: ClientProfile;
  workflowRunId: string;
  platform: Platform;
  topicTitle: string;
  facts: string[];
  analysis: string;
  angle: string;
  question: string;
  hook: string;
  exampleScenario: string;
  sources: string[];
  sourceUrls: string[];
  evidenceText: string;
  instructions: string;
  lockedHook?: string;
  lockedQuestion?: string;
}) {
  const graph = new StateGraph(RevisionState)
    .addNode("rewrite", async (state) => {
      const draft = await runWriter({
        clientId: state.clientId,
        workflowRunId: state.workflowRunId,
        platform: state.platform,
        profile: state.profile,
        topicTitle: state.topicTitle,
        facts: state.facts,
        analysis: state.analysis,
        angle: state.angle,
        question: state.question,
        hook: state.hook,
        exampleScenario: state.exampleScenario,
        sources: state.sources,
        revisionInstructions: `${state.instructions}\n\nRewrite the hook or example if it is weak or if the review notes identify a problem with it, unless the editor chose it.`,
      lockedHook: Boolean(state.lockedHook),
      lockedQuestion: Boolean(state.lockedQuestion),
      });
      const edited = await runCopyEditor({
        clientId: state.clientId,
        workflowRunId: state.workflowRunId,
        platform: state.platform,
        profile: state.profile,
        topicTitle: state.topicTitle,
        content: draft.content,
        facts: state.facts,
        lockedHook: state.lockedHook,
        lockedQuestion: state.lockedQuestion,
        revisionInstructions: state.instructions,
      });
      return { content: edited.content, title: edited.title, hashtags: draft.hashtags };
    })
    .addNode("review", async (state) => {
      const context = traceStorage.getStore();
      const parallel = <T,>(fn: () => Promise<T>): Promise<T> =>
        context ? traceStorage.run({ ...context }, fn) : fn();
      const [fact, safety] = await Promise.all([
        parallel(() => runFactCheckAgent({
          clientId: state.clientId,
          workflowRunId: state.workflowRunId,
          platform: state.platform,
          content: state.content,
          facts: state.facts,
          evidenceText: state.evidenceText,
          callToAction: state.profile.callToAction,
        })),
        parallel(() => runSafetyAgent({
          clientId: state.clientId,
          workflowRunId: state.workflowRunId,
          platform: state.platform,
          content: state.content,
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
        platform: state.platform,
        status: "completed",
        summary: `Safety review ${safety.passed ? "passed" : "failed"}`,
      });
      const quality = await runQualityAgent({
        clientId: state.clientId,
        workflowRunId: state.workflowRunId,
        platform: state.platform,
        content: state.content,
        factCheckPassed: fact.passed,
        safetyPassed: safety.passed,
        facts: state.facts,
        sources: state.sources,
        profile: state.profile,
        title: state.title || state.topicTitle,
      });
      const limits = POST_LENGTH_LIMITS[state.profile.postLength] ?? POST_LENGTH_LIMITS.medium;
      const structure = validatePublicationStructure(state.platform, state.content, [...state.sourceUrls, ...linksIn(state.profile.callToAction)], {
        bannedPhrases: state.profile.bannedPhrases,
        minLength: limits.min,
        maxLength: limits.max,
      });
      const factCheckPassed = fact.passed && structure.length === 0;
      return {
        factCheckPassed,
        safetyPassed: safety.passed,
        quality,
        notes: reviewNotes({ fact, safety, quality: quality.notes, structure }),
        ready: canSubmitForApproval({
          factCheckPassed,
          safetyPassed: safety.passed,
          qualityTotal: quality.total,
        minimumScore: state.profile.qualityMinimumScore,
        writingPassed: writingPassed(quality),
      }),
      };
    })
    .addEdge(START, "rewrite")
    .addEdge("rewrite", "review")
    .addEdge("review", END)
    .compile();

  return withTrace(
    {
      workflowRunId: input.workflowRunId,
      workflowType: "content-revision",
      topic: input.topicTitle,
      platform: input.platform,
      current: { from: "editor", summary: input.instructions },
    },
    async () => {
      const result = await graph.invoke(input);
      await recordLiveEvent({
        clientId: input.clientId,
        workflowRunId: input.workflowRunId,
        from: "editorial-quality",
        to: result.ready ? "telegram" : "halt",
        platform: input.platform,
        status: result.ready ? "waiting" : "skipped",
        summary: result.ready ? "Revised draft passed all checks" : `Revised draft did not pass review: ${result.notes}`,
      });
      return result;
    },
  );
}
