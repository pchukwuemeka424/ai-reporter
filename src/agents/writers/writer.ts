import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { writerOutputSchema } from "@/agents/schemas";
import type { ClientProfile, Platform } from "@/types";

const STYLE: Record<Platform, string> = {
  facebook:
    "Write a conversational educational Facebook post. Include a hook, short paragraphs, a practical scenario, implications, recommendations, a closing question, hashtags, and source references. Avoid excessive emojis. Do not copy a LinkedIn post.",
  linkedin:
    "Write an independently composed professional LinkedIn post. Include a professional hook, scenario, technical explanation, business implications, recommendations, discussion question, hashtags, and references. Do not copy a Facebook post.",
};

export async function runWriter(input: {
  clientId: string;
  workflowRunId: string;
  platform: Platform;
  profile: ClientProfile;
  topicTitle: string;
  facts: string[];
  analysis: string;
  angle: string;
  question: string;
  sources: string[];
  revisionInstructions?: string;
}) {
  const { profile } = input;
  const result = await runTrackedAgent({
    agentName: input.platform === "facebook" ? "facebook-writer" : "linkedin-writer",
    role: "writing",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Write ${input.platform} post: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} State only the supplied facts and link only to URLs listed under SOURCES. ${STYLE[input.platform]}`,
    user: [
      `Client: ${profile.name}`,
      `Topic: ${input.topicTitle}`,
      `Brand voice: ${profile.brandVoice}`,
      `Audience: ${profile.audience}`,
      `Technical depth: ${profile.technicalDepth}`,
      `Post length: ${profile.postLength}`,
      `Preferred hashtags: ${profile.hashtags.join(" ") || "choose relevant ones"}`,
      profile.callToAction ? `Call to action: ${profile.callToAction}` : "",
      profile.bannedPhrases.length ? `Never use these phrases: ${profile.bannedPhrases.join("; ")}` : "",
      `Angle: ${input.angle}`,
      `Required question: ${input.question}`,
      input.revisionInstructions ? `Revision instructions: ${input.revisionInstructions}` : "",
      wrapUntrustedContent("FACTS", input.facts.join("\n")),
      wrapUntrustedContent("ANALYSIS", input.analysis),
      wrapUntrustedContent("SOURCES", input.sources.join("\n")),
      'Return JSON: {"content":"","hashtags":[],"hook":""}',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => writerOutputSchema.parse(value),
  });
  return result.data;
}
