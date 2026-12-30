import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { assignmentOutputSchema } from "@/agents/schemas";
import { describeBrandVoice, regionRule, TITLE_RULES } from "@/lib/content/editorial";
import { regionsIn } from "@/lib/content/regions";
import type { ClientProfile } from "@/types";

export async function runAssignmentEditor(input: {
  clientId: string;
  workflowRunId: string;
  profile: ClientProfile;
  pillars: Array<{ key: string; name: string; description: string; topics: string[] }>;
  previousTitles: string[];
  evidenceNotes: string[];
}) {
  const result = await runTrackedAgent({
    agentName: "assignment-editor",
    role: "editorial",
    clientId: input.clientId,
    workflowRunId: input.workflowRunId,
    task: "Choose today's subject",
    system: `${SAFETY_SYSTEM_RULES} You are the commissioning editor. Choose one focused subject for today's post from the categories offered, preferring the first category listed. The subject must support substantive analysis: a mechanism, a decision, a trade-off or a common mistake.
Base the assignment on one to three of the candidate sources and list their refs in sourceRefs. Every chosen source must be about that same subject. Do not propose a subject the sources cannot support.
Set kind to "breaking" when the post depends on a specific current event, vulnerability or announcement, and to "evergreen" when it explains a lasting concept or practice. A current vulnerability or incident needs a recent, reliable news source.
Avoid subjects close to the recent titles. Do not copy a headline. ${TITLE_RULES} Do not use dashes as punctuation.`,
    user: [
      `Audience: ${input.profile.audience}`,
      `Brand voice: ${describeBrandVoice(input.profile.brandVoice)}`,
      `${regionRule(regionsIn(input.profile.regionalRelevance))} Prefer subjects with international relevance.`,
      wrapUntrustedContent(
        "CATEGORIES",
        input.pillars
          .map((pillar) => `${pillar.key} | ${pillar.name}: ${pillar.description}\nExample subjects: ${pillar.topics.join("; ")}`)
          .join("\n\n"),
      ),
      wrapUntrustedContent("RECENT_TITLES", input.previousTitles.join("\n") || "None."),
      wrapUntrustedContent("CANDIDATE_SOURCES", input.evidenceNotes.join("\n") || "No candidate sources."),
      'Return JSON: {"assignmentTitle":"","description":"","pillarKey":"","kind":"evergreen","sourceRefs":["C1"],"whyItMatters":""}',
    ].join("\n\n"),
    parse: (value) => assignmentOutputSchema.parse(value),
  });
  return result.data;
}
