import { setLlmCompleteOverride } from "@/lib/llm/client";
import type { LlmCompletionRequest } from "@/lib/llm/types";

export interface FakeLlmOptions {
  /** Refs the verifier should attach to its single fact. */
  sources?: string[];
  verified?: (prompt: string) => boolean;
  factCheckPasses?: (prompt: string) => boolean;
  post?: (prompt: string) => string;
}

const FILLER = "Security teams should review exposed systems, confirm patch status and brief staff on next steps. ".repeat(4);

export const GOOD_POST = `A flaw needs attention. ${FILLER}What will you check first? #CyberSecurity`;

/** Answers every agent with valid JSON and records the prompts it was given. */
export function installFakeLlm(options: FakeLlmOptions = {}) {
  const prompts: string[] = [];
  setLlmCompleteOverride(async (request: LlmCompletionRequest) => {
    const prompt = request.messages.map((message) => message.content).join("\n");
    prompts.push(prompt);
    return {
      text: JSON.stringify(answer(prompt, options)),
      provider: "openrouter",
      model: "fake/model",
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
  // First, because revision prompts also carry the saved analysis.
  if (prompt.includes('"hook"')) {
    return { content: options.post?.(prompt) ?? GOOD_POST, hashtags: ["#CyberSecurity"], hook: "Hook" };
  }
  if (prompt.includes('"findings"')) return { findings: [], summary: "Summary", unansweredQuestions: [] };
  if (prompt.includes('"verified"')) {
    return {
      verified: options.verified?.(prompt) ?? true,
      confirmedFacts: [{ fact: "The vendor released a fix.", sources: options.sources ?? ["S1"] }],
      evidenceNotes: "",
    };
  }
  if (prompt.includes("technicalImpact")) {
    const text = "Patch promptly.";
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
    };
  }
  if (prompt.includes("discussionQuestion")) {
    const text = "Patch speed";
    return {
      audience: text,
      angle: text,
      timeliness: text,
      engagementOpportunity: text,
      originality: text,
      facebookSuitability: text,
      linkedinSuitability: text,
      discussionQuestion: "What will you check first?",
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
    notes: "",
  };
}
