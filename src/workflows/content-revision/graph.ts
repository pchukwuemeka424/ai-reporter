import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { withTrace } from "@/lib/live/context";
import { recordLiveEvent } from "@/lib/live/events";
import { reviewPost, writePost, type PostBrief, type ReviewedPost } from "@/workflows/daily-content/review";

export type RevisionInput = Omit<PostBrief, "allowedRegions"> & {
  instructions: string;
  allowedRegions?: string[];
  /** Extra attempts when the first rewrite fails review. */
  retries?: number;
};

const RevisionState = Annotation.Root({
  brief: Annotation<PostBrief>,
  instructions: Annotation<string>,
  retries: Annotation<number>,
  attempt: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  result: Annotation<ReviewedPost | null>({ reducer: (_, next) => next, default: () => null }),
});

const graph = new StateGraph(RevisionState)
  .addNode("rewrite", async (state) => {
    const previous = state.result;
    const instructions = previous
      ? `${state.instructions}\n\nThe last attempt was rejected: ${previous.notes}\nRejected attempt:\n${previous.content}`
      : state.instructions;
    const brief = previous?.duplicate ? { ...state.brief, lockedHook: "", lockedQuestion: "" } : state.brief;
    const result = await reviewPost(brief, await writePost(brief, instructions));
    return { result, attempt: state.attempt + 1 };
  })
  .addEdge(START, "rewrite")
  .addConditionalEdges(
    "rewrite",
    (state) => (state.result?.ready || state.attempt > state.retries ? "done" : "again"),
    { again: "rewrite", done: END },
  )
  .compile();

export async function runRevisionGraph(input: RevisionInput): Promise<ReviewedPost> {
  const { instructions, retries = 0, allowedRegions = [], ...rest } = input;
  return withTrace(
    {
      workflowRunId: input.workflowRunId,
      workflowType: "content-revision",
      topic: input.topicTitle,
      current: { from: "editor", summary: instructions },
    },
    async () => {
      const output = await graph.invoke({ brief: { ...rest, allowedRegions }, instructions, retries });
      const result = output.result as ReviewedPost;
      await recordLiveEvent({
        clientId: input.clientId,
        workflowRunId: input.workflowRunId,
        from: "editorial-quality",
        to: result.ready ? "telegram" : "halt",
        status: result.ready ? "waiting" : "skipped",
        summary: result.ready ? "Revised post passed all checks" : `Revised post did not pass review: ${result.notes}`,
      });
      return result;
    },
  );
}
