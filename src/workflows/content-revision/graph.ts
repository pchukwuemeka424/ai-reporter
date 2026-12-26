import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runFacebookWriter } from "@/agents/writers/facebook";
import { runLinkedInWriter } from "@/agents/writers/linkedin";
import { runFactCheckAgent } from "@/agents/fact-checker/agent";
import { runSafetyAgent } from "@/agents/safety/agent";
import { runQualityAgent } from "@/agents/quality/agent";
import { canSubmitForApproval, validatePublicationStructure } from "@/lib/content/quality";
import { getSettings } from "@/services/settings/settings.service";
import type { Platform, QualityScores } from "@/types";

const RevisionState = Annotation.Root({
  workflowRunId: Annotation<string>,
  platform: Annotation<Platform>,
  topicTitle: Annotation<string>,
  facts: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  analysis: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  angle: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  question: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  sources: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  sourceUrls: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  evidenceText: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  instructions: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  content: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  hashtags: Annotation<string[]>({ reducer: (_, next) => next, default: () => [] }),
  factCheckPassed: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  safetyPassed: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
  quality: Annotation<QualityScores | null>({ reducer: (_, next) => next, default: () => null }),
  notes: Annotation<string>({ reducer: (_, next) => next, default: () => "" }),
  ready: Annotation<boolean>({ reducer: (_, next) => next, default: () => false }),
});

export async function runRevisionGraph(input: {
  workflowRunId: string;
  platform: Platform;
  topicTitle: string;
  facts: string[];
  analysis: string;
  angle: string;
  question: string;
  sources: string[];
  sourceUrls: string[];
  evidenceText: string;
  instructions: string;
}) {
  const graph = new StateGraph(RevisionState)
    .addNode("rewrite", async (state) => {
      const writer = state.platform === "facebook" ? runFacebookWriter : runLinkedInWriter;
      const draft = await writer({
        workflowRunId: state.workflowRunId,
        topicTitle: state.topicTitle,
        facts: state.facts,
        analysis: state.analysis,
        angle: state.angle,
        question: state.question,
        sources: state.sources,
        revisionInstructions: state.instructions,
      });
      return { content: draft.content, hashtags: draft.hashtags };
    })
    .addNode("review", async (state) => {
      const [fact, safety] = await Promise.all([
        runFactCheckAgent({
          workflowRunId: state.workflowRunId,
          platform: state.platform,
          content: state.content,
          facts: state.facts,
          evidenceText: state.evidenceText,
        }),
        runSafetyAgent({
          workflowRunId: state.workflowRunId,
          platform: state.platform,
          content: state.content,
        }),
      ]);
      const quality = await runQualityAgent({
        workflowRunId: state.workflowRunId,
        platform: state.platform,
        content: state.content,
        factCheckPassed: fact.passed,
        safetyPassed: safety.passed,
      });
      const settings = await getSettings();
      const structure = validatePublicationStructure(state.platform, state.content, state.sourceUrls);
      const factCheckPassed = fact.passed && structure.length === 0;
      return {
        factCheckPassed,
        safetyPassed: safety.passed,
        quality,
        notes: [fact.correctedNotes, safety.issues.join("; "), quality.notes, structure.join("; ")].filter(Boolean).join(" | "),
        ready: canSubmitForApproval({
          factCheckPassed,
          safetyPassed: safety.passed,
          qualityTotal: quality.total,
          minimumScore: settings.qualityMinimumScore ?? 80,
        }),
      };
    })
    .addEdge(START, "rewrite")
    .addEdge("rewrite", "review")
    .addEdge("review", END)
    .compile();

  return graph.invoke(input);
}
