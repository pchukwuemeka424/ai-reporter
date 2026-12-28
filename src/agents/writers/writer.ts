import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { humanise } from "@/lib/content/humanise";
import { describeBrandVoice, EDITORIAL_GUIDE, lengthRule, PLATFORM_STYLE, PUBLICATION_RULES, spellingRule } from "@/lib/content/editorial";
import { loadStyleMemory } from "@/lib/content/style-memory";
import { runTrackedAgent } from "@/agents/runtime";
import { writerOutputSchema } from "@/agents/schemas";
import type { ClientProfile, Platform } from "@/types";

const STYLE: Record<Platform, { agent: "professional-desk" | "natural-voice"; instruction: string }> = {
  linkedin: { agent: "professional-desk", instruction: PLATFORM_STYLE.linkedin },
  facebook: { agent: "natural-voice", instruction: PLATFORM_STYLE.facebook },
};

const CRAFT = `Choose the structure that best suits this post. The post should include:
1. An opening that gives the reader a clear reason to continue. You may open with the hook, a hypothetical situation, a direct question, or a practical observation. Use the supplied hook, or rewrite it if it is awkward or does not fit the rest of the post. No greeting and no "Did you know".
2. One hypothetical example that shows the risk. Make it clear that the example is hypothetical, for instance with "Suppose", "Consider a situation in which", "Picture", or "Imagine", or by writing "If a finance clerk receives...". Never present it as a real event.
3. An explanation of what the facts show and why they matter to this reader, followed by one useful thing the reader can do.
4. A call to action: only if one is supplied, include it as a single low-pressure sentence.
5. A closing discussion question. Use the supplied question, and reword it if needed so it is natural and asks one thing. It must invite people to share what they have seen or done. Never ask for a one-word comment, tags, or shares.

Choose only the facts and analysis that serve this reader. Leave out secondary audiences and unrelated impacts.
Write short paragraphs of one to three sentences with a blank line between them. Vary sentence length naturally. Do not put a title or hashtags in the content; return hashtags separately.

${EDITORIAL_GUIDE}

${PUBLICATION_RULES}`;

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
  hook?: string;
  exampleScenario?: string;
  sources: string[];
  revisionInstructions?: string;
  lockedHook?: boolean;
  lockedQuestion?: boolean;
}) {
  const { profile } = input;
  const style = STYLE[input.platform];
  const memory = await loadStyleMemory(input.clientId, input.platform);
  const result = await runTrackedAgent({
    agentName: style.agent,
    role: "writing",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: `Write ${style.agent} piece: ${input.topicTitle}`,
    system: `${SAFETY_SYSTEM_RULES} Apart from the imagined example, state only the supplied facts. Do not paste source links into the post. A call to action link is allowed only when one is supplied.\n\n${style.instruction}\n\n${CRAFT}`,
    user: [
      `Desk: ${profile.name}`,
      `Topic: ${input.topicTitle}`,
      `Brand voice: ${describeBrandVoice(profile.brandVoice)}`,
      `Audience: ${profile.audience}`,
      `Technical depth: ${profile.technicalDepth}`,
      `Length: ${lengthRule(profile.postLength)}`,
      spellingRule(profile),
      `Preferred hashtags: ${profile.hashtags.join(" ") || "optional, keep short"}`,
      profile.callToAction ? `Call to action: ${profile.callToAction}` : "",
      profile.bannedPhrases.length ? `Never use these phrases: ${profile.bannedPhrases.join("; ")}` : "",
      `Angle: ${input.angle}`,
      input.hook
        ? input.lockedHook
          ? `Hook chosen by the editor. Keep its meaning and wording, correcting only clear grammar errors or claims that the supplied facts do not support: ${input.hook}`
          : `Suggested hook. Rewrite it freely if another opening is clearer: ${input.hook}`
        : "",
      input.exampleScenario ? `Imagined scenario: ${input.exampleScenario}` : "",
      input.lockedQuestion
        ? `Question chosen by the editor. Keep its meaning: ${input.question}`
        : `Suggested discussion question. Rewrite it if needed: ${input.question}`,
      input.revisionInstructions ? `Revision instructions: ${input.revisionInstructions}` : "",
      wrapUntrustedContent("FACTS", input.facts.join("\n")),
      wrapUntrustedContent("ANALYSIS", input.analysis),
      wrapUntrustedContent("SOURCES", input.sources.join("\n")),
      memory,
      'Return JSON: {"content":"","hashtags":[]}',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => writerOutputSchema.parse(value),
  });
  return { ...result.data, content: humanise(result.data.content) };
}
