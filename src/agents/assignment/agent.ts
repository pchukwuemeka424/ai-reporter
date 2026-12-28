import { SAFETY_SYSTEM_RULES, wrapUntrustedContent } from "@/lib/security/prompt";
import { runTrackedAgent } from "@/agents/runtime";
import { assignmentOutputSchema } from "@/agents/schemas";
import { describeBrandVoice, TITLE_RULES } from "@/lib/content/editorial";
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
    task: "Choose today's original desk assignment",
    system: `${SAFETY_SYSTEM_RULES} You are the assignment editor. Choose one original public-interest issue. Never copy a feed headline. Never assign a CVE or patch bulletin. Rotate across attacker AI strategy, uncensored-model phishing, deepfake and image AI, business AI danger, schools and children, everyday agent risk, and the security of websites and apps built by vibe coding. Prefer issues that readers have lived through and can discuss. Do not put a country name or organisation name in the assignment. Choose one primary audience for the assignment and name it in the description. ${TITLE_RULES} Do not use dashes as punctuation.`,
    user: [
      `Desk: ${input.profile.name}`,
      `Audience: ${input.profile.audience}`,
      `Brand voice: ${describeBrandVoice(input.profile.brandVoice)}`,
      wrapUntrustedContent(
        "PILLARS",
        input.pillars
          .map((pillar) => `${pillar.key} | ${pillar.name}: ${pillar.description}\nBeats: ${pillar.topics.join("; ")}`)
          .join("\n\n"),
      ),
      wrapUntrustedContent("RECENT_TITLES", input.previousTitles.join("\n") || "None."),
      wrapUntrustedContent("EVIDENCE_NOTES", input.evidenceNotes.join("\n") || "No live evidence. Use the pillar beats."),
      'Return JSON: {"assignmentTitle":"","description":"","pillarKey":"","discussionQuestion":"","whyItMatters":""}',
    ].join("\n\n"),
    parse: (value) => assignmentOutputSchema.parse(value),
  });
  return result.data;
}
