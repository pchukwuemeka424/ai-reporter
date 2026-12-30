import { z } from "zod";
import { runTrackedAgent } from "@/agents/runtime";
import { describeBrandVoice, EDITORIAL_GUIDE, lengthRule, POST_STYLE, PUBLICATION_RULES, regionRule, spellingRule, TITLE_RULES } from "@/lib/content/editorial";
import { humanise } from "@/lib/content/humanise";
import { loadStyleMemory } from "@/lib/content/style-memory";
import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import type { ClientProfile } from "@/types";

const copyEditorSchema = z.object({
  editedContent: z.string().trim().min(1),
  editedTitle: z.string().trim().nullish().transform((value) => value ?? ""),
});

export async function runCopyEditor(input: {
  clientId: string;
  workflowRunId: string;
  profile: ClientProfile;
  topicTitle: string;
  content: string;
  facts: string[];
  audience?: string;
  allowedRegions?: string[];
  lockedHook?: string;
  lockedQuestion?: string;
  revisionInstructions?: string;
}) {
  const { profile } = input;
  const memory = await loadStyleMemory(input.clientId);
  const result = await runTrackedAgent({
    agentName: "copy-editor",
    role: "writing",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: "Copy-edit post",
    system: `${SAFETY_SYSTEM_RULES} You are the copy editor. Edit the draft so it is ready to publish, aiming for 8 or 9 out of 10 for writing quality.
Fix grammar errors, incomplete sentences, awkward phrasing, unclear pronouns and repetition. Cut filler, stock phrases, hype and anything that strays from the central idea. Remove country-specific references outside the permitted scope.
Preserve the argument, the technical substance and the structure. Do not add facts, statistics, events, quotations or personal experiences, and do not add a closing question the draft does not have. Keep any supplied call to action.
Return the full edited post, without a title or hashtags in it. Also return a corrected title that keeps the meaning of the original title. ${TITLE_RULES}

${POST_STYLE}

${EDITORIAL_GUIDE}

${PUBLICATION_RULES}`,
    user: [
      `Title: ${input.topicTitle}`,
      `Audience: ${input.audience || profile.audience}`,
      `Brand voice: ${describeBrandVoice(profile.brandVoice)}`,
      `Technical depth: ${profile.technicalDepth}`,
      `Length: ${lengthRule(profile.postLength)}`,
      spellingRule(profile),
      regionRule(input.allowedRegions),
      profile.callToAction ? `Call to action to retain: ${profile.callToAction}` : "",
      profile.bannedPhrases.length ? `Never use these phrases: ${profile.bannedPhrases.join("; ")}` : "",
      input.lockedHook ? `The editor chose this hook. Preserve it, correcting only clear grammar errors or claims that the supplied facts do not support: ${input.lockedHook}` : "",
      input.lockedQuestion ? `The editor chose this question. Preserve its meaning: ${input.lockedQuestion}` : "",
      input.revisionInstructions ? `Revision instructions to respect: ${input.revisionInstructions}` : "",
      wrapUntrustedContent("DRAFT", input.content),
      wrapUntrustedContent("CONFIRMED_FACTS", input.facts.join("\n")),
      memory,
      'Return JSON: {"editedContent":"","editedTitle":""}',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => copyEditorSchema.parse(value),
  });
  return {
    content: humanise(result.data.editedContent),
    title: humanise(result.data.editedTitle || input.topicTitle),
  };
}
