import { setEmbedOverride, setLlmCompleteOverride } from "@/lib/llm/client";
import type { LlmCompletionRequest } from "@/lib/llm/types";

export interface FakeLlmOptions {
  /** Refs the verifier should attach to its single fact. */
  sources?: string[];
  verified?: (prompt: string) => boolean;
  factCheckPasses?: (prompt: string) => boolean;
  post?: (prompt: string) => unknown;
  ideas?: Array<Record<string, unknown>>;
  edit?: (content: string) => string;
  writingScore?: (prompt: string) => number;
  grammarIssues?: (prompt: string) => string[];
  depth?: number;
  duplicateOfEarlier?: boolean;
  requiredRegions?: string[];
  assignment?: { assignmentTitle: string; description: string };
}

export const GOOD_POST = `A cloned voice turns a familiar caller into a business risk. Finance teams have long treated recognition on the phone as a form of authentication, and synthetic speech removes the basis for that habit.

The weakness sits in the approval process. When one person can change supplier bank details after a single urgent call, the attacker only needs to sound convincing for a minute. A callback to a number already on file breaks that chain because it moves verification to a channel the caller does not control.

Which payment requests in your company still depend on recognising a voice?`;

/** Distinct posts, so successive generations in one test are not duplicates of each other. */
export const DISTINCT_POSTS = [
  GOOD_POST,
  `Backups that nobody has restored are an assumption about recovery. Scheduled jobs report success when files were copied, yet that says little about whether an application can run again from them.

Recovery depends on configuration, encryption keys and the order in which services start. If the identity provider lives inside the same environment that failed, administrators may be unable to sign in to begin. Rehearsing a full restore in an isolated network exposes these dependencies while there is still time to document them.

Measure how long a rehearsal takes and compare that figure with the outage the business has agreed to tolerate.`,
  `Data loss prevention tools struggle most where information has never been classified. Pattern matching finds card numbers reliably, but a pricing strategy or an engineering drawing carries no obvious marker that a scanner can recognise.

Teams that begin by blocking every upload usually meet resistance within days, and staff move work to personal devices where visibility disappears. Starting in monitoring mode shows which flows are legitimate. Labels applied automatically at creation then give policies something dependable to act on, provided someone owns the exceptions.

Decide who reviews blocked transfers before switching any rule from observation to enforcement.`,
  `Retrieval does not stop a language model from answering confidently about material it never found. The search step returns the closest passages available, even when none of them addresses the question, and the model tends to fill gaps with plausible wording.

Evaluating the two stages separately makes failures easier to diagnose. Check whether the correct document appeared among the results, then check whether the answer stayed within it. Permission filtering belongs in the search itself, since instructions asking a model to withhold restricted text are easy to circumvent.

A useful assistant is one that can say the documents do not contain an answer.`,
  `Replacing a legacy system in one release concentrates every unknown into a single weekend. Undocumented rules accumulated over years surface only when real transactions reach the new software, and by then the old path has often been switched off.

Moving one capability at a time behind a routing layer keeps each change reversible. Running both implementations in parallel and comparing their outputs reveals differences in rounding, tax handling or eligibility. That approach costs more during the transition because two systems must be maintained and kept in step.

The extra running cost buys the option to turn back without losing a day of trading.`,
  `Passkeys remove the shared secret that phishing pages are built to capture. During sign-in the device proves possession of a private key, and the browser ties that proof to the genuine domain, so a lookalike site receives nothing reusable.

Account recovery then becomes the weakest point. If a lost phone can be bypassed through an emailed link or a helpful support agent, attackers will simply choose that route. Enrolment across several devices and a deliberate recovery procedure matter as much as the cryptography.

How does your organisation handle a member of staff who loses every registered device at once?`,
  `An inventory of AI systems is only useful when each entry names an accountable owner. Registers assembled for an audit often list products and vendors while leaving out the purpose, the data involved and the decisions the output influences.

Tiering by consequence keeps governance proportionate. A tool that drafts internal meeting notes needs lighter review than one that ranks job applicants. Embedded features added by existing suppliers deserve attention too, because they arrive through routine updates without passing procurement.

Review the register whenever a supplier changes what its product does with your information.`,
  `Children rarely read privacy settings, so the defaults chosen by a designer shape most of their experience online. Public profiles, location sharing and messages from strangers are decisions made long before a young user opens the menu.

Protective defaults work better than warnings that interrupt play. Limiting contact to approved friends and hiding precise location reduces exposure without asking a child to judge risk. Age estimation introduces its own tension, since checking age can require collecting more sensitive data from everyone.

Parents gain more from a conversation about what an app does than from a monitoring dashboard alone.`,
];

const TITLES = [
  "Why a cloned voice can empty a company account before lunch",
  "Testing whether backups can actually be restored",
  "Classifying information before enforcing leakage controls",
  "Evaluating retrieval separately from generated answers",
  "Migrating legacy platforms one capability at a time",
  "Account recovery as the weak point of passkeys",
  "Assigning accountable owners in an AI register",
  "Protective defaults in apps used by children",
];

function idea(title: string, score: number) {
  return {
    title,
    description: `${title}. Explained for owners.`,
    hook: "Your new website works. So does the back door.",
    audience: "small business owners",
    pillarKey: "business-ai-risk",
    discussionQuestion: "What do you check before a new website goes live?",
    hookStrength: score,
    discussionPotential: score,
    audienceRelevance: score,
    leadPotential: score,
    originality: score,
    reason: "Clear cost to the reader.",
  };
}

export const FAKE_IDEAS = [
  idea("Who pays when an AI-built shop leaks customer orders", 60),
  idea("Five questions to ask before buying a prompted website", 90),
  idea("The developer nobody hired and nobody can phone", 75),
  idea("Why a working demo tells you nothing about safety", 40),
  idea("Should schools let pupils publish generated apps", 55),
];

interface Counters {
  posts: number;
  assignments: number;
}

/** Answers every agent with valid JSON and records the prompts it was given. */
export function installFakeLlm(options: FakeLlmOptions = {}) {
  const prompts: string[] = [];
  const counters = { posts: 0, assignments: 0 };
  setLlmCompleteOverride(async (request: LlmCompletionRequest) => {
    const prompt = request.messages.map((message) => message.content).join("\n");
    prompts.push(prompt);
    return {
      text: JSON.stringify(answer(request.agentName ?? "", prompt, options, counters)),
      provider: "openrouter",
      model: request.agentName ? `fake/${request.agentName}` : "fake/model",
      usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150, costUsd: 0.001 },
      latencyMs: 1,
    };
  });
  return prompts;
}

export function removeFakeLlm() {
  setLlmCompleteOverride(null);
  setEmbedOverride(null);
}

function answer(agent: string, prompt: string, options: FakeLlmOptions, counters: Counters): unknown {
  switch (agent) {
    case "copy-editor": {
      const match = prompt.match(/BEGIN UNTRUSTED DRAFT\n[^\n]*\n[^\n]*\n([\s\S]*?)\nEND UNTRUSTED DRAFT/);
      const content = match?.[1] ?? GOOD_POST;
      return { editedContent: options.edit ? options.edit(content) : content };
    }
    case "topic-strategist":
      return { ideas: options.ideas ?? FAKE_IDEAS };
    case "assignment-editor": {
      const pillarKey = prompt.match(/\[C1\] \(([^;]+);/)?.[1] ?? "ai-attacker-tradecraft";
      return {
        assignmentTitle: TITLES[counters.assignments++ % TITLES.length],
        description: "AI voice cloning is now a payment-fraud risk for finance teams.",
        ...options.assignment,
        pillarKey,
        kind: "evergreen",
        sourceRefs: ["C1"],
        whyItMatters: "A familiar voice is no longer proof.",
      };
    }
    case "professional-desk":
      return {
        content: options.post ? options.post(prompt) : DISTINCT_POSTS[counters.posts++ % DISTINCT_POSTS.length],
        hashtags: [],
      };
    case "desk-research":
      return { findings: [], summary: "Summary", unansweredQuestions: [] };
    case "research-verification":
      return {
        verified: options.verified?.(prompt) ?? true,
        confirmedFacts: [{ fact: "Voice cloning is being used in payment fraud.", sources: options.sources ?? ["S1"] }],
        evidenceNotes: "",
      };
    case "risk-analysis": {
      const text = "A familiar voice is no longer proof of identity.";
      return {
        mechanism: "Synthetic speech reproduces a caller's voice from a short recording.",
        whyItMatters: text,
        businessImpact: text,
        tradeOffs: "Callbacks slow urgent payments.",
        implementationChallenges: "Staff hesitate to challenge senior callers.",
        keyInsight: text,
        recommendedPractices: [text],
      };
    }
    case "editorial-standards":
      return {
        audience: "finance leaders",
        angle: "Verification should not depend on recognising a voice.",
        format: "mechanism-explained",
        openingStyle: "observation",
        closingStyle: "takeaway",
        discussionQuestion: "",
        hook: "Recognising a voice is a weak control.",
        exampleScenario: "When a supplier asks to change bank details by phone, a callback exposes the fraud.",
        takeaway: "Verify through a second channel.",
        requiredRegions: options.requiredRegions ?? [],
      };
    case "fact-checker":
      return { passed: options.factCheckPasses?.(prompt) ?? true, issues: [], unsupportedClaims: [] };
    case "safety-compliance":
      return { passed: true, issues: [], requiredEdits: [] };
    default:
      return {
        factualAccuracy: 90,
        depth: options.depth ?? 90,
        timeliness: 90,
        engagement: 90,
        originality: 90,
        clarity: 90,
        sourceQuality: 90,
        writingScore: options.writingScore?.(prompt) ?? 9,
        grammarIssues: options.grammarIssues?.(prompt) ?? [],
        writingIssues: [],
        editorialIssues: [],
        duplicateOfEarlier: options.duplicateOfEarlier ?? false,
        notes: "",
      };
  }
}
