import type { AgentName, LlmRole } from "@/types";

export const APP_DEFAULTS = {
  timezone: "Europe/London",
  dailyHour: 6,
  dailyMinute: 0,
  dailyTopicCount: 1,
  topicRepeatDays: 90,
  qualityMinimumScore: 80,
  maxRevisionAttempts: 3,
  workflowTimeoutMs: 15 * 60 * 1000,
  llmTimeoutMs: 60_000,
  llmMaxRetries: 3,
} as const;

export const DEFAULT_ROLE_MODELS: Record<LlmRole, string> = {
  research: "openai/gpt-4.1-mini",
  analysis: "openai/gpt-4.1",
  writing: "openai/gpt-4.1",
  factChecking: "openai/gpt-4.1",
  editorial: "openai/gpt-4.1",
};

/** Used for clients that never chose a region. */
export const DEFAULT_COUNTRY = "United Kingdom";

/** Offered first when choosing a country. Any other country can be typed. */
export const COUNTRY_SUGGESTIONS = [
  DEFAULT_COUNTRY,
  "United States",
  "Ireland",
  "Canada",
  "Australia",
  "Nigeria",
  "South Africa",
  "India",
  "Germany",
  "United Arab Emirates",
];

export const DEFAULT_BRAND_VOICE = "clear, curious and direct, like a trusted colleague who knows security";
/** The previous default. Clients still on it move to the current default. */
export const LEGACY_BRAND_VOICE = "reporter for a large organisation, precise and serious";

/** Topics kept for the record but left out of queues, calendars and counts. */
export const HIDDEN_TOPIC_STATUSES = ["skipped", "archived", "suggested"];

/** Calendar shows desk topics, plus generated ideas that were given a day. */
export const CALENDAR_TOPIC_STATUS = {
  $or: [{ status: { $nin: HIDDEN_TOPIC_STATUSES } }, { status: "suggested", "metadata.scheduledOnCalendar": true }],
};

export const DESK_AGENTS: Array<{
  key: AgentName;
  label: string;
  role: LlmRole;
  purpose: string;
  defaultModel: string;
  idleTask: string;
}> = [
  {
    key: "assignment-editor",
    label: "Assignment Editor",
    role: "editorial",
    purpose: "Choose the day's original AI-risk issue",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to set the desk assignment",
  },
  {
    key: "topic-strategist",
    label: "Topic Strategist",
    role: "editorial",
    purpose: "Turn your topic into scored angles to choose from",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting for a topic",
  },
  {
    key: "desk-research",
    label: "Desk Research",
    role: "research",
    purpose: "Extract evidence for the assignment",
    defaultModel: "openai/gpt-4.1-mini",
    idleTask: "Waiting to gather evidence",
  },
  {
    key: "research-verification",
    label: "Research Verification",
    role: "factChecking",
    purpose: "Confirm facts against sources",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to verify sources",
  },
  {
    key: "risk-analysis",
    label: "Risk Analyst",
    role: "analysis",
    purpose: "Explain attacker pattern and organisational impact",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to analyse impact",
  },
  {
    key: "editorial-standards",
    label: "Editorial Standards",
    role: "editorial",
    purpose: "Set the hook, example and audience question",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to set the angle",
  },
  {
    key: "professional-desk",
    label: "Professional Desk",
    role: "writing",
    purpose: "Write the LinkedIn post",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to write the desk briefing",
  },
  {
    key: "natural-voice",
    label: "Natural Voice",
    role: "writing",
    purpose: "Write the Facebook post",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to write the natural-voice piece",
  },
  {
    key: "copy-editor",
    label: "Copy Editor",
    role: "writing",
    purpose: "Edit every draft for grammar, clarity and natural English",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to edit a draft",
  },
  {
    key: "fact-checker",
    label: "Fact-checker",
    role: "factChecking",
    purpose: "Reject unsupported claims",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting for drafts",
  },
  {
    key: "safety-compliance",
    label: "Safety Reviewer",
    role: "editorial",
    purpose: "Block operational or exploitative copy",
    defaultModel: "openai/gpt-4.1-mini",
    idleTask: "Waiting for review",
  },
  {
    key: "editorial-quality",
    label: "Editorial Quality",
    role: "editorial",
    purpose: "Score the hook, example and discussion question",
    defaultModel: "openai/gpt-4.1-mini",
    idleTask: "Waiting for quality scoring",
  },
];

export const DEFAULT_AGENT_MODELS: Record<AgentName, string> = Object.fromEntries(
  DESK_AGENTS.map((agent) => [agent.key, agent.defaultModel]),
) as Record<AgentName, string>;

export const AGENT_ROLE: Record<AgentName, LlmRole> = Object.fromEntries(
  DESK_AGENTS.map((agent) => [agent.key, agent.role]),
) as Record<AgentName, LlmRole>;

export const QUALITY_WEIGHTS = {
  factualAccuracy: 0.25,
  timeliness: 0.1,
  engagement: 0.25,
  originality: 0.2,
  clarity: 0.1,
  sourceQuality: 0.1,
} as const;

export const TOPIC_SCORE_WEIGHTS = {
  relevance: 0.25,
  freshness: 0.15,
  significance: 0.2,
  audienceInterest: 0.2,
  evidence: 0.1,
  originality: 0.1,
} as const;

export const IDEA_SCORE_WEIGHTS = {
  hookStrength: 0.3,
  discussionPotential: 0.25,
  audienceRelevance: 0.2,
  leadPotential: 0.15,
  originality: 0.1,
} as const;

export const RETIRED_PILLAR_KEYS = [
  "ai-everyday-security",
  "data-loss-prevention",
  "uncensored-ai-llm-security",
  "deepfakes-child-protection",
  "cybersecurity-vulnerabilities",
  "ai-agent-security",
];

export const LEGACY_PRODUCT_NAMES = ["CyberShield Intelligence", "CyberShield", "Social Intelligence"] as const;

export const CONTENT_PILLARS = [
  {
    key: "ai-attacker-tradecraft",
    name: "AI Attacker Tradecraft",
    description:
      "How criminals use AI for impersonation, reconnaissance, and scale. Awareness, detection, and organisational response only.",
    topics: [
      "AI-assisted impersonation of executives",
      "Cloned voices used to authorise payments",
      "Automated reconnaissance with generative AI",
      "AI-written pretexting at company scale",
      "Criminal use of AI to localise scams",
      "Why staff can no longer trust a familiar voice",
    ],
  },
  {
    key: "uncensored-ai-phishing",
    name: "Uncensored AI and Phishing",
    description:
      "Unrestricted models, AI-written social engineering, and the collapse of old warning signs.",
    topics: [
      "Uncensored models writing convincing phishing",
      "Why spelling mistakes are no longer a warning",
      "Jailbroken assistants used for social engineering",
      "Business email compromise written by AI",
      "How organisations should brief staff on AI phishing",
      "The risk of unrestricted local models in the workplace",
    ],
  },
  {
    key: "deepfake-image-ai",
    name: "Deepfake and Image AI",
    description:
      "Synthetic media, impersonation, image abuse, reporting routes, and victim support.",
    topics: [
      "Deepfake video calls in business fraud",
      "AI-generated images used to impersonate staff",
      "How to pause and verify a synthetic request",
      "Reporting manipulated images",
      "Deepfake awareness for communications teams",
      "Why a familiar face is no longer proof",
    ],
  },
  {
    key: "business-ai-risk",
    name: "Business AI Risk",
    description:
      "Shadow AI, confidential uploads, agent permissions, and board-level exposure inside companies using AI.",
    topics: [
      "Staff uploading confidential files to AI tools",
      "Shadow AI in regulated businesses",
      "Board questions every company should ask about AI",
      "Customer data leaving through AI assistants",
      "AI agents with excessive internal access",
      "Why an AI policy is now a security control",
    ],
  },
  {
    key: "schools-and-children",
    name: "Schools and Children",
    description:
      "Child image privacy, school duty of care, grooming awareness, parental controls, and reporting.",
    topics: [
      "AI image abuse and child privacy",
      "School duty of care around generative AI",
      "Parental checks before a child uses an AI app",
      "How families should report manipulated images",
      "Children trusting AI companions without supervision",
      "What teachers should do if a pupil is targeted",
    ],
  },
  {
    key: "ai-agents-everyday",
    name: "AI Agents and Everyday Security",
    description:
      "Prompt injection impact, over-permissioned assistants, privacy, and everyday AI use at work and home.",
    topics: [
      "What prompt injection means for a business",
      "Assistants that can read mail and files",
      "Everyday privacy risks of workplace copilots",
      "When an AI agent should not be trusted alone",
      "Personal data shared with consumer AI tools",
      "Human approval before an agent takes action",
    ],
  },
  {
    key: "vibe-coding-security",
    name: "Vibe Coding Security",
    description:
      "Security risks in websites and apps built by prompting AI: exposed keys, missing access checks, open databases, and who answers for a leak.",
    topics: [
      "API keys left visible in a vibe coded website",
      "Missing access checks in AI-built apps",
      "Open databases behind vibe coded apps",
      "Launching AI-written code nobody has reviewed",
      "Unsafe packages suggested by AI coding tools",
      "Who is responsible when an AI-built app leaks customer data",
      "Questions to ask before you pay for an AI-built website",
    ],
  },
] as const;

export const VIBE_PILLAR_KEY = "vibe-coding-security";

/** Clients using every one of these get the vibe coding pillar added once. */
export const PRE_VIBE_PILLAR_KEYS: string[] = CONTENT_PILLARS.map((pillar) => pillar.key).filter(
  (key) => key !== VIBE_PILLAR_KEY,
);

export interface PillarReference {
  key: string;
  title: string;
  publisher: string;
  url: string;
  reliability: "official" | "reputable";
  /** Where the useful part of a long page begins. */
  startAt?: string;
}

/** Standing guidance that supports a pillar when the news feeds have nothing on it. */
export const PILLAR_REFERENCES: Record<string, PillarReference[]> = {
  [VIBE_PILLAR_KEY]: [
    {
      key: "reference:ncsc-vibe-coding",
      title: "The 'vibe coding spectrum' approach to AI-assisted software development",
      publisher: "NCSC",
      url: "https://www.ncsc.gov.uk/blogs/the-vibe-coding-spectrum-approach-to-ai-assisted-software-development",
      reliability: "official",
    },
    {
      key: "reference:owasp-ai-generated-code",
      title: "OWASP Top 10:2025, Inappropriate Trust in AI Generated Code",
      publisher: "OWASP",
      url: "https://top10.owasp.org/2025/X01_2025-Next_Steps/",
      reliability: "reputable",
      startAt: "X03:2025",
    },
    {
      key: "reference:owasp-access-control",
      title: "OWASP Top 10:2025, Broken Access Control",
      publisher: "OWASP",
      url: "https://top10.owasp.org/2025/A01_2025-Broken_Access_Control/",
      reliability: "reputable",
    },
    {
      key: "reference:owasp-secrets",
      title: "OWASP Secrets Management Cheat Sheet: API keys and credentials",
      publisher: "OWASP",
      url: "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html",
      reliability: "reputable",
    },
    {
      key: "reference:owasp-supply-chain",
      title: "OWASP Top 10:2025, Software Supply Chain Failures: packages and dependencies",
      publisher: "OWASP",
      url: "https://top10.owasp.org/2025/A03_2025-Software_Supply_Chain_Failures/",
      reliability: "reputable",
    },
    {
      key: "reference:ico-data-security",
      title: "A guide to data security: who is responsible for customer personal data",
      publisher: "ICO",
      url: "https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/security/a-guide-to-data-security/",
      reliability: "official",
    },
  ],
};

export function deskPillarKeysForClient(keys: string[] | undefined): string[] {
  const current = CONTENT_PILLARS.map((pillar) => pillar.key);
  const allowed = new Set<string>(current);
  const kept = (keys ?? []).filter((key) => allowed.has(key));
  return kept.length ? kept : [...current];
}

/** Feeds that no longer belong on this desk. Saved copies are switched off by ensureDefaults. */
export const RETIRED_SOURCE_KEYS = ["enisa-rss", "nvd-cve", "cisa-kev", "cert-eu-advisories"];

export const RESEARCH_SOURCES = [
  {
    key: "ncsc-rss",
    name: "UK NCSC",
    publisher: "NCSC",
    type: "rss",
    url: "https://www.ncsc.gov.uk/api/1/services/v1/report-rss-feed.xml",
    reliability: "official",
    enabled: true,
  },
  {
    key: "cisa-advisories",
    name: "CISA Advisories",
    publisher: "CISA",
    type: "rss",
    url: "https://www.cisa.gov/cybersecurity-advisories/all.xml",
    reliability: "official",
    enabled: true,
  },
  {
    key: "microsoft-security",
    name: "Microsoft Security Blog",
    publisher: "Microsoft",
    type: "rss",
    url: "https://www.microsoft.com/en-us/security/blog/feed/",
    reliability: "official",
    enabled: true,
  },
  {
    key: "google-security",
    name: "Google Security Blog",
    publisher: "Google",
    type: "rss",
    url: "https://blog.google/security/rss/",
    reliability: "official",
    enabled: true,
  },
  {
    key: "openai-news",
    name: "OpenAI News",
    publisher: "OpenAI",
    type: "rss",
    url: "https://openai.com/news/rss.xml",
    reliability: "official",
    enabled: true,
  },
  {
    key: "ico-news",
    name: "UK ICO News",
    publisher: "ICO",
    type: "rss",
    url: "https://ico.org.uk/about-the-ico/media-centre/news-and-blogs/rss/",
    reliability: "official",
    enabled: true,
  },
  {
    key: "bleepingcomputer",
    name: "BleepingComputer",
    publisher: "BleepingComputer",
    type: "rss",
    url: "https://www.bleepingcomputer.com/feed/",
    reliability: "reputable",
    enabled: true,
  },
] as const;
