import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { topicIdeasOutputSchema } from "@/agents/schemas";
import { TITLE_RULES } from "@/lib/content/editorial";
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
    system: `${SAFETY_SYSTEM_RULES} You are the topic strategist. An editor gives you a rough topic. Return exactly ${IDEA_COUNT} clearly different angles on it for a social post. Vary who it speaks to and why they would care, for example money, responsibility, a common mistake, a disagreement between reasonable people, or a question to ask a supplier. Do not return the same idea reworded.
For each angle write a plain, specific title of 14 words or fewer that never starts with "Imagine" or "Picture", a two sentence description, a hook of 15 words or fewer that is true and not exaggerated, the audience, the best matching pillar key, and a question readers can answer from their own experience.
Score each angle from 0 to 100: hookStrength (would someone stop scrolling), discussionPotential (would people share their own knowledge), audienceRelevance, leadPotential (would the right reader want help with this), and originality. Use the full range and do not give every angle a high score. In reason, explain the score in one short sentence, including the main weakness.
Prefer angles the evidence can support. Do not put statistics, named victims, CVE numbers, a country name, or an organisation name in a title or hook. ${TITLE_RULES} Do not use dashes as punctuation.`,
    user: [
      wrapUntrustedContent("EDITOR_TOPIC", input.topic),
      `Desk: ${input.profile.name}`,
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
