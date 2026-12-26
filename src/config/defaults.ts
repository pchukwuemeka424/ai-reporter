import type { LlmRole } from "@/types";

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
  analysis: "openai/gpt-4.1-mini",
  writing: "openai/gpt-4.1",
  factChecking: "openai/gpt-4.1-mini",
  editorial: "openai/gpt-4.1-mini",
};

export const QUALITY_WEIGHTS = {
  factualAccuracy: 0.25,
  timeliness: 0.2,
  engagement: 0.2,
  originality: 0.15,
  clarity: 0.1,
  sourceQuality: 0.1,
} as const;

export const TOPIC_SCORE_WEIGHTS = {
  relevance: 0.2,
  freshness: 0.2,
  significance: 0.2,
  audienceInterest: 0.15,
  evidence: 0.15,
  originality: 0.1,
} as const;

export const CONTENT_PILLARS = [
  {
    key: "ai-everyday-security",
    name: "AI and Everyday Security",
    description:
      "Everyday risks of generative AI, shadow AI, confidential uploads, and AI-assisted work.",
    topics: [
      "Risks of using ChatGPT at work",
      "Uploading confidential documents to AI",
      "AI agents accessing personal files",
      "AI browser automation security",
      "AI assistants and personal privacy",
      "Shadow AI in organisations",
      "AI-generated misinformation",
      "Security risks of AI-generated code",
    ],
  },
  {
    key: "data-loss-prevention",
    name: "Data Loss Prevention",
    description:
      "Preventing accidental and insider data leaks, including generative AI and cloud exposure.",
    topics: [
      "DLP and generative AI",
      "Employee data exposure",
      "Confidential business information",
      "Insider threats",
      "Cloud storage exposure",
      "Data governance",
      "Enterprise AI policies",
      "Preventing accidental data leaks",
    ],
  },
  {
    key: "uncensored-ai-llm-security",
    name: "Uncensored AI and LLM Security",
    description:
      "Risks of unrestricted and untrusted models, malicious generative AI use, and model supply chains.",
    topics: [
      "Unrestricted LLMs",
      "Open-weight versus unrestricted models",
      "AI safety mechanisms",
      "Malicious use of generative AI",
      "AI-assisted social engineering",
      "Risks of untrusted local models",
      "AI model supply-chain security",
      "Safeguarding autonomous AI systems",
    ],
  },
  {
    key: "deepfakes-child-protection",
    name: "Deepfakes and Child Protection",
    description:
      "Safeguarding, reporting, prevention, and victim support for deepfakes and child image privacy.",
    topics: [
      "Deepfake images and videos",
      "AI-generated impersonation",
      "Sextortion awareness",
      "Digital identity protection",
      "Child image privacy",
      "Online grooming awareness",
      "Parental digital safety",
      "Reporting manipulated content",
    ],
  },
  {
    key: "cybersecurity-vulnerabilities",
    name: "Cybersecurity Vulnerabilities",
    description:
      "Common vulnerability classes, exposed secrets, cloud misconfiguration, CVEs, and patching.",
    topics: [
      "SQL injection",
      "Cross-site scripting",
      "Broken access control",
      "API vulnerabilities",
      "Authentication weaknesses",
      "Exposed secrets",
      "MongoDB misconfiguration",
      "Cloud security vulnerabilities",
      "CVEs and patch management",
    ],
  },
  {
    key: "ai-agent-security",
    name: "AI Agent Security",
    description:
      "Prompt injection, tool misuse, excessive agent permissions, and autonomous workflow risk.",
    topics: [
      "Prompt injection",
      "MCP security",
      "Excessive agent permissions",
      "Tool misuse",
      "Agent-to-agent trust",
      "Autonomous AI risks",
      "Sensitive database access",
      "AI workflow security",
    ],
  },
] as const;

/** Feeds that no longer exist. Saved copies are switched off by ensureDefaults. */
export const RETIRED_SOURCE_KEYS = ["enisa-rss"];

export const RESEARCH_SOURCES = [
  {
    key: "nvd-cve",
    name: "NVD CVE API",
    publisher: "NIST NVD",
    type: "nvd",
    url: "https://services.nvd.nist.gov/rest/json/cves/2.0",
    reliability: "official",
    enabled: true,
  },
  {
    key: "cisa-kev",
    name: "CISA Known Exploited Vulnerabilities",
    publisher: "CISA",
    type: "cisa-kev",
    url: "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
    reliability: "official",
    enabled: true,
  },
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
    key: "cert-eu-advisories",
    name: "CERT-EU Security Advisories",
    publisher: "CERT-EU",
    type: "rss",
    url: "https://cert.europa.eu/publications/security-advisories-rss",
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
    key: "bleepingcomputer",
    name: "BleepingComputer",
    publisher: "BleepingComputer",
    type: "rss",
    url: "https://www.bleepingcomputer.com/feed/",
    reliability: "reputable",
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
] as const;
