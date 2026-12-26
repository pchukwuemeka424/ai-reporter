import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { writerOutputSchema } from "@/agents/schemas";
import { getSettings } from "@/services/settings/settings.service";

export async function runFacebookWriter(input: {
  workflowRunId: string;
  topicTitle: string;
  facts: string[];
  analysis: string;
  angle: string;
  question: string;
  sources: string[];
  revisionInstructions?: string;
}) {
  const settings = await getSettings();
  const result = await runTrackedAgent({
    agentName: "facebook-writer",
    role: "writing",
    workflowRunId: input.workflowRunId,
    task: `Write Facebook post: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} State only the supplied facts and link only to URLs listed under SOURCES. Write a conversational educational Facebook post. Include a hook, short paragraphs, a practical scenario, implications, recommendations, a closing question, hashtags, and source references. Avoid excessive emojis.`,
    user: [
      `Topic: ${input.topicTitle}`,
      `Tone: ${settings.writingTone}`,
      `Audience: ${settings.audience}`,
      `Angle: ${input.angle}`,
      `Required question: ${input.question}`,
      input.revisionInstructions ? `Revision instructions: ${input.revisionInstructions}` : "",
      wrapUntrustedContent("FACTS", input.facts.join("\n")),
      wrapUntrustedContent("ANALYSIS", input.analysis),
      wrapUntrustedContent("SOURCES", input.sources.join("\n")),
      'Return JSON: {"content":"","hashtags":[],"hook":""}',
    ].join("\n\n"),
    parse: (value) => writerOutputSchema.parse(value),
  });
  return result.data;
}
