import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { humanise } from "@/lib/content/humanise";
import { describeBrandVoice, EDITORIAL_GUIDE, lengthRule, POST_FORMATS, POST_STYLE, PUBLICATION_RULES, regionRule, spellingRule } from "@/lib/content/editorial";
import { loadStyleMemory } from "@/lib/content/style-memory";
import { runTrackedAgent } from "@/agents/runtime";
import { writerOutputSchema } from "@/agents/schemas";
import type { ClientProfile } from "@/types";

const CRAFT = `Build the post around the central idea and follow the planned structure loosely. In general the post needs a strong, natural opening, a clear observation or argument, a practical explanation of the implications, and something useful the reader can take away. Do not label these parts or force them into a template.
Use only the facts and analysis that serve the central idea. You may explain established technical concepts in your own words. Any statistic, CVE identifier, incident, date or research finding must come from the supplied facts.
Do not claim personal experience, clients or engagements.
Include a call to action only if one is supplied, as a single low-key sentence.
Separate paragraphs with a blank line. Do not put a title or hashtags in the content; return hashtags separately.

${EDITORIAL_GUIDE}

${PUBLICATION_RULES}`;

export async function runWriter(input: {
  clientId: string;
  workflowRunId: string;
  profile: ClientProfile;
  topicTitle: string;
  facts: string[];
  analysis: string;
  angle: string;
  question: string;
  hook?: string;
  exampleScenario?: string;
  takeaway?: string;
  structure?: { format: string; opening: string; closing: string };
  allowedRegions?: string[];
  avoid?: string[];
  sources: string[];
  revisionInstructions?: string;
  lockedHook?: boolean;
  lockedQuestion?: boolean;
}) {
  const { profile } = input;
  const memory = await loadStyleMemory(input.clientId);
  const format = input.structure?.format ? POST_FORMATS[input.structure.format] : undefined;
  const result = await runTrackedAgent({
    agentName: "professional-desk",
    role: "writing",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Write post: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES}\n\n${POST_STYLE}\n\n${CRAFT}`,
    user: [
      `Topic: ${input.topicTitle}`,
      `Brand voice: ${describeBrandVoice(profile.brandVoice)}`,
      `Audience: ${profile.audience}`,
      `Technical depth: ${profile.technicalDepth}`,
      `Length: ${lengthRule(profile.postLength)}`,
      spellingRule(profile),
      regionRule(input.allowedRegions),
      `Preferred hashtags: ${profile.hashtags.join(" ") || "optional, keep short"}`,
      profile.callToAction ? `Call to action: ${profile.callToAction}` : "",
      profile.bannedPhrases.length ? `Never use these phrases: ${profile.bannedPhrases.join("; ")}` : "",
      `Central idea: ${input.angle}`,
      format ? `Planned structure: ${format} Opening style: ${input.structure?.opening}. Closing style: ${input.structure?.closing}.` : "",
      input.hook
        ? input.lockedHook
          ? `Opening chosen by the editor. Keep its meaning and wording, correcting only clear grammar errors or claims that the supplied facts do not support: ${input.hook}`
          : `Suggested opening. Rewrite it freely if another is stronger: ${input.hook}`
        : "",
      input.exampleScenario ? `Optional illustration: ${input.exampleScenario}` : "",
      input.takeaway ? `Takeaway: ${input.takeaway}` : "",
      input.lockedQuestion && input.question
        ? `Question chosen by the editor. Keep its meaning: ${input.question}`
        : input.question
          ? `Suggested closing question. Rewrite it if needed: ${input.question}`
          : "End without a question, on a substantive point.",
      input.avoid?.length ? wrapUntrustedContent("EARLIER_POSTS_TO_DIFFER_FROM", input.avoid.join("\n")) : "",
      input.revisionInstructions ? `Revision instructions: ${input.revisionInstructions}` : "",
      wrapUntrustedContent("FACTS", input.facts.join("\n")),
      wrapUntrustedContent("ANALYSIS", input.analysis),
      wrapUntrustedContent("SOURCES", input.sources.join("\n")),
      memory,
      'Return JSON: {"content":"","hashtags":[]}. content must be a single string.',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => writerOutputSchema.parse(value),
  });
  return { ...result.data, content: humanise(result.data.content) };
}
