import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { topicIdeasOutputSchema } from "@/agents/schemas";
import { regionRule, TITLE_RULES } from "@/lib/content/editorial";
import { regionsIn } from "@/lib/content/regions";
import type { ClientProfile } from "@/types";

export const IDEA_COUNT = 5;

export async function runTopicStrategist(input: {
  clientId: string;
  profile: ClientProfile;
  topic: string;
  pillars: Array<{ key: string; name: string; description: string }>;
  previousTitles: string[];
  evidenceNotes: string[];
  sourceText?: string;
}) {
  const result = await runTrackedAgent({
    agentName: "topic-strategist",
    role: "editorial",
    clientId: input.clientId,
    task: `Suggest angles: ${input.topic}`,
    system: `${SAFETY_SYSTEM_RULES} You are the topic strategist. An editor gives you a rough topic. Return exactly ${IDEA_COUNT} clearly different angles on it, each focused on one idea. Vary the kind of analysis, for example the underlying mechanism, a trade-off, a common misconception, an implementation difficulty, cost and accountability, or a decision the reader faces. Do not return the same idea reworded.
For each angle write a specific title of 14 words or fewer, a two sentence description, a natural opening line of 20 words or fewer that is accurate and not exaggerated, the audience, the best matching category key, and a thoughtful discussion question, or an empty string if none fits.
Score each angle from 0 to 100: hookStrength (how compelling the opening is), discussionPotential (would practitioners add their own experience), audienceRelevance, leadPotential (how much practical value and credibility it carries), and originality. Use the full range and do not give every angle a high score. In reason, explain the score in one short sentence, including the main weakness.
Prefer angles the evidence can support. Do not put statistics or named victims in a title or opening. Mention a CVE only if the editor or the evidence supplied it. ${TITLE_RULES} Do not use dashes as punctuation.`,
    user: [
      wrapUntrustedContent("EDITOR_TOPIC", input.topic),
      regionRule([...new Set([...regionsIn(input.profile.regionalRelevance), ...regionsIn(input.topic)])]),
      `Usual audience: ${input.profile.audience}`,
      input.profile.callToAction ? `What the business offers: ${input.profile.callToAction}` : "",
      wrapUntrustedContent(
        "PILLARS",
        input.pillars.map((pillar) => `${pillar.key} | ${pillar.name}: ${pillar.description}`).join("\n"),
      ),
      wrapUntrustedContent("RECENT_TITLES", input.previousTitles.join("\n") || "None."),
      wrapUntrustedContent("EVIDENCE_NOTES", input.evidenceNotes.join("\n") || "Nothing stored on this topic yet."),
      input.sourceText ? wrapUntrustedContent("EDITOR_SOURCE", input.sourceText) : "",
      'Return JSON: {"ideas":[{"title":"","description":"","hook":"","audience":"","pillarKey":"","discussionQuestion":"","hookStrength":0,"discussionPotential":0,"audienceRelevance":0,"leadPotential":0,"originality":0,"reason":""}]}',
    ]
      .filter(Boolean)
      .join("\n\n"),
    parse: (value) => topicIdeasOutputSchema.parse(value),
  });
  return result.data.ideas.slice(0, IDEA_COUNT);
}
