import { setLlmCompleteOverride } from "@/lib/llm/client";
import type { LlmCompletionRequest } from "@/lib/llm/types";

export interface FakeLlmOptions {
  /** Refs the verifier should attach to its single fact. */
  sources?: string[];
  verified?: (prompt: string) => boolean;
  factCheckPasses?: (prompt: string) => boolean;
  post?: (prompt: string) => string;
  ideas?: Array<Record<string, unknown>>;
  edit?: (content: string) => string;
  writingScore?: (prompt: string) => number;
  grammarIssues?: (prompt: string) => string[];
}

const FILLER = "Leaders should ask who is allowed to trust a familiar voice, a familiar face, and an AI tool that has seen confidential files. ".repeat(3);

export const GOOD_POST = `A cloned voice is now a business risk. ${FILLER}Who in your company is allowed to trust a phone call?`;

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

/** Answers every agent with valid JSON and records the prompts it was given. */
export function installFakeLlm(options: FakeLlmOptions = {}) {
  const prompts: string[] = [];
  setLlmCompleteOverride(async (request: LlmCompletionRequest) => {
    const prompt = request.messages.map((message) => message.content).join("\n");
    prompts.push(prompt);
    return {
      text: JSON.stringify(answer(prompt, options)),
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
}

function answer(prompt: string, options: FakeLlmOptions): unknown {
  if (prompt.includes('"editedContent"')) {
    const match = prompt.match(/BEGIN UNTRUSTED DRAFT\n[^\n]*\n[^\n]*\n([\s\S]*?)\nEND UNTRUSTED DRAFT/);
    const content = match?.[1] ?? GOOD_POST;
    return { editedContent: options.edit ? options.edit(content) : content };
  }
  if (prompt.includes('"hookStrength"')) return { ideas: options.ideas ?? FAKE_IDEAS };
  if (prompt.includes('"assignmentTitle"')) {
    return {
      assignmentTitle: "Why a cloned voice can empty a company account before lunch",
      description: "AI voice cloning is now a payment-fraud risk for finance teams.",
      pillarKey: "ai-attacker-tradecraft",
      discussionQuestion: "Who in your company is allowed to trust a phone call?",
      whyItMatters: "A familiar voice is no longer proof.",
    };
  }
  if (prompt.includes('"hashtags"') && prompt.includes('"content"')) {
    return { content: options.post?.(prompt) ?? GOOD_POST, hashtags: [] };
  }
  if (prompt.includes('"findings"')) return { findings: [], summary: "Summary", unansweredQuestions: [] };
  if (prompt.includes('"verified"')) {
    return {
      verified: options.verified?.(prompt) ?? true,
      confirmedFacts: [{ fact: "Voice cloning is being used in payment fraud.", sources: options.sources ?? ["S1"] }],
      evidenceNotes: "",
    };
  }
  if (prompt.includes("technicalImpact")) {
    const text = "A familiar voice is no longer proof of identity.";
    return {
      technicalImpact: text,
      businessImpact: text,
      privacyImpact: text,
      organisationalRisk: text,
      consequences: text,
      prevention: [],
      mitigation: [],
      recommendedPractices: [text],
      plainLanguageExplanation: text,
      schoolOrChildImpact: text,
      attackerPattern: "Criminals use AI to impersonate a trusted person.",
    };
  }
  if (prompt.includes("discussionQuestion")) {
    const text = "Trust";
    return {
      audience: text,
      angle: text,
      timeliness: text,
      engagementOpportunity: text,
      originality: text,
      facebookSuitability: text,
      linkedinSuitability: text,
      discussionQuestion: "Who in your company is allowed to trust a phone call?",
      hook: "The voice was his. The request was not.",
      exampleScenario: "Picture a small lettings agency in Leeds taking a call from its director.",
    };
  }
  if (prompt.includes('"unsupportedClaims"')) {
    return { passed: options.factCheckPasses?.(prompt) ?? true, issues: [], unsupportedClaims: [] };
  }
  if (prompt.includes('"requiredEdits"')) return { passed: true, issues: [], requiredEdits: [] };
  return {
    factualAccuracy: 90,
    timeliness: 90,
    engagement: 90,
    originality: 90,
    clarity: 90,
    sourceQuality: 90,
    writingScore: options.writingScore?.(prompt) ?? 9,
    grammarIssues: options.grammarIssues?.(prompt) ?? [],
    writingIssues: [],
    notes: "",
  };
}
