import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { runWriter } from "@/agents/writers/writer";
import { runFactCheckAgent } from "@/agents/fact-checker/agent";
import { runSafetyAgent } from "@/agents/safety/agent";
import { runQualityAgent } from "@/agents/quality/agent";
import { canSubmitForApproval, validatePublicationStructure } from "@/lib/content/quality";
import { POST_LENGTH_LIMITS } from "@/lib/clients/profile";
import type { ClientProfile, Platform, QualityScores } from "@/types";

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
  clientId: string;
  profile: ClientProfile;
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
        sources: state.sources,
        revisionInstructions: state.instructions,
      });
      return { content: draft.content, hashtags: draft.hashtags };
    })
    .addNode("review", async (state) => {
      const [fact, safety] = await Promise.all([
        runFactCheckAgent({
          clientId: state.clientId,
          workflowRunId: state.workflowRunId,
          platform: state.platform,
          content: state.content,
          facts: state.facts,
          evidenceText: state.evidenceText,
        }),
        runSafetyAgent({
          clientId: state.clientId,
          workflowRunId: state.workflowRunId,
          platform: state.platform,
          content: state.content,
        }),
      ]);
      const quality = await runQualityAgent({
        clientId: state.clientId,
        workflowRunId: state.workflowRunId,
        platform: state.platform,
        content: state.content,
        factCheckPassed: fact.passed,
        safetyPassed: safety.passed,
      });
      const limits = POST_LENGTH_LIMITS[state.profile.postLength] ?? POST_LENGTH_LIMITS.medium;
      const structure = validatePublicationStructure(state.platform, state.content, state.sourceUrls, {
        bannedPhrases: state.profile.bannedPhrases,
        minLength: limits.min,
        maxLength: limits.max,
      });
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
          minimumScore: state.profile.qualityMinimumScore,
        }),
      };
    })
    .addEdge(START, "rewrite")
    .addEdge("rewrite", "review")
    .addEdge("review", END)
    .compile();

  return graph.invoke(input);
}
