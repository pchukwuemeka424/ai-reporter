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

/** Posts are written for an international audience unless a person chooses otherwise. */
export const DEFAULT_REGION = "Global";

/** Offered when choosing an audience region. Any other country can be typed. */
export const COUNTRY_SUGGESTIONS = [
  DEFAULT_REGION,
  "Australia",
  "Canada",
  "Germany",
  "India",
  "Ireland",
  "Kenya",
  "Nigeria",
  "Singapore",
  "South Africa",
  "United Arab Emirates",
  "United Kingdom",
  "United States",
];

export const DEFAULT_BRAND_VOICE =
  "experienced technology and cybersecurity consultant: analytical, measured and practical, speaking plainly to other professionals";
/** Earlier defaults. Clients still on one of these move to the current default. */
export const LEGACY_BRAND_VOICES = [
  "reporter for a large organisation, precise and serious",
  "clear, curious and direct, like a trusted colleague who knows security",
  "professional-educational",
];

export const DEFAULT_AUDIENCE =
  "professionals, business owners, technology practitioners and everyday technology users worldwide";
export const LEGACY_AUDIENCES = [
  "business leaders, security-aware professionals, parents, and educators",
  "business leaders and everyday users",
];
export const DEFAULT_TECHNICAL_DEPTH = "balanced";

/** Topics kept for the record but left out of queues, calendars and counts. */
export const HIDDEN_TOPIC_STATUSES = ["skipped", "archived", "suggested"];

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
    purpose: "Choose one focused subject backed by evidence",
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
    label: "Technology Analyst",
    role: "analysis",
    purpose: "Analyse mechanisms, trade-offs and business impact",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to analyse impact",
  },
  {
    key: "editorial-standards",
    label: "Editorial Standards",
    role: "editorial",
    purpose: "Choose one central idea and a fitting structure",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to set the angle",
  },
  {
    key: "professional-desk",
    label: "Consultant Writer",
    role: "writing",
    purpose: "Write one post for LinkedIn and Facebook",
    defaultModel: "openai/gpt-4.1",
    idleTask: "Waiting to write the post",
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
    purpose: "Reject unsupported statistics, incidents and claims",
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
    purpose: "Score depth, originality and professional tone",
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
  factualAccuracy: 0.2,
  depth: 0.25,
  timeliness: 0.05,
  engagement: 0.1,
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
  {
    key: "cybersecurity-practice",
    name: "Cybersecurity Practice",
    description:
      "Core security disciplines: identity, access, resilience, incident response and the controls that reduce real exposure.",
    topics: [
      "Why phishing-resistant authentication matters more than password rules",
      "Applying least privilege without slowing the business",
      "What zero trust changes in practice",
      "Testing whether backups survive a ransomware incident",
      "Logging that helps an investigation",
      "Learning from incidents with blameless postmortems",
    ],
  },
  {
    key: "ai-governance-responsible-ai",
    name: "AI Governance and Responsible AI",
    description:
      "Accountability, oversight and policy for AI systems: inventories, risk assessment, transparency and human review.",
    topics: [
      "Building an inventory of AI systems in use",
      "Assigning accountability for AI-assisted decisions",
      "What meaningful human oversight of AI looks like",
      "Assessing AI risk before procurement",
      "Transparency and disclosure when customers deal with AI",
      "Monitoring AI systems after deployment",
    ],
  },
  {
    key: "data-protection-privacy",
    name: "Data Protection and Privacy",
    description:
      "How organisations and individuals collect, minimise, protect and share personal data.",
    topics: [
      "Data minimisation as an engineering decision",
      "Privacy by design in product development",
      "What encryption protects and what it leaves exposed",
      "Managing consent and tracking on websites",
      "The privacy trade-offs of biometric authentication",
      "Reducing a personal digital footprint",
    ],
  },
  {
    key: "dlp-data-protection",
    name: "Data Loss Prevention",
    description:
      "Keeping sensitive information inside approved boundaries through classification, monitoring, access control and insider-risk management.",
    topics: [
      "Why data classification comes before DLP tooling",
      "Tuning DLP policies to limit false positives",
      "Insider risk and accidental data exposure",
      "Detecting data exfiltration through approved services",
      "Protecting sensitive data in cloud collaboration tools",
      "Balancing employee monitoring with trust",
    ],
  },
  {
    key: "llm-model-security",
    name: "Large Language Model Security",
    description:
      "Security of LLM applications: prompt injection, data leakage, poisoning, model supply chains and excessive agency.",
    topics: [
      "Why prompt injection has no complete fix",
      "Sensitive information disclosure through LLM applications",
      "Data and model poisoning risks",
      "Securing the model and dataset supply chain",
      "Limiting excessive agency in LLM applications",
      "Unbounded consumption and denial-of-wallet attacks",
    ],
  },
  {
    key: "digital-transformation",
    name: "Digital Transformation",
    description:
      "Modernising systems, processes and operating models, including legacy migration, cloud adoption and technical debt.",
    topics: [
      "Replacing legacy systems incrementally",
      "When technical debt is worth paying down",
      "Measuring whether a transformation programme is working",
      "Choosing between monolithic and microservice architectures",
      "Eliminating repetitive operational work",
      "Setting clear objectives before a cloud migration",
    ],
  },
  {
    key: "everyday-technology",
    name: "Technology in Everyday Life",
    description:
      "Practical guidance on the technology people use daily: accounts, devices, connectivity and accessibility.",
    topics: [
      "How passkeys change signing in",
      "What a VPN does and does not protect",
      "Using public Wi-Fi with reasonable precautions",
      "Managing passwords with a password manager",
      "What web cookies actually do",
      "Why accessible design benefits every user",
    ],
  },
  {
    key: "emerging-tech-risks",
    name: "Emerging Technology Risks",
    description:
      "Risks and open questions around newer technologies such as post-quantum cryptography, connected devices and biometric systems.",
    topics: [
      "Preparing for post-quantum cryptography",
      "Harvest now, decrypt later and long-lived data",
      "The risks of facial recognition in everyday settings",
      "Securing autonomous AI agents",
      "Provenance and authenticity of digital content",
      "Dependence on a small number of AI model providers",
    ],
  },
  {
    key: "business-technology-innovation",
    name: "Business Technology and Innovation",
    description:
      "Technology strategy, governance and investment decisions for organisations.",
    topics: [
      "Third-party risk in software procurement",
      "IT governance that supports faster decisions",
      "Turning business intelligence into better decisions",
      "Designing for reliability and acceptable downtime",
      "Vendor lock-in and exit planning",
      "Evaluating security claims from technology suppliers",
    ],
  },
  {
    key: "ai-adoption-implementation",
    name: "AI Adoption and Implementation",
    description:
      "Moving AI from pilot to production: use-case selection, data readiness, evaluation, cost and operations.",
    topics: [
      "Selecting AI use cases worth funding",
      "Why AI pilots stall before production",
      "Evaluating model output before and after launch",
      "Managing hallucinations in production systems",
      "The operating cost of AI at scale",
      "Data readiness for enterprise AI",
    ],
  },
  {
    key: "cyber-threats-vulnerabilities",
    name: "Cyber Threats and Vulnerabilities",
    description:
      "Current threats and vulnerabilities, and how organisations prioritise, patch and respond.",
    topics: [
      "Prioritising vulnerabilities by exploitation rather than severity alone",
      "Reducing an organisation's attack surface",
      "Running a patch management process that keeps pace",
      "How ransomware operators pressure organisations",
      "Coordinated vulnerability disclosure",
      "Supply chain compromises through trusted software",
    ],
  },
] as const;

export const VIBE_PILLAR_KEY = "vibe-coding-security";

/** Categories added with the consultant editorial standard. */
export const CONSULTANT_PILLAR_KEYS = [
  "cybersecurity-practice",
  "ai-governance-responsible-ai",
  "data-protection-privacy",
  "dlp-data-protection",
  "llm-model-security",
  "digital-transformation",
  "everyday-technology",
  "emerging-tech-risks",
  "business-technology-innovation",
  "ai-adoption-implementation",
  "cyber-threats-vulnerabilities"
];
export const CONSULTANT_ROLLOUT = "consultant-pillars";

/** Clients using every one of these get the newer categories added once. */
export const PRE_CONSULTANT_PILLAR_KEYS: string[] = CONTENT_PILLARS.map((pillar) => pillar.key).filter(
  (key) => !CONSULTANT_PILLAR_KEYS.includes(key),
);

/** Clients using every one of these get the vibe coding pillar added once. */
export const PRE_VIBE_PILLAR_KEYS: string[] = PRE_CONSULTANT_PILLAR_KEYS.filter((key) => key !== VIBE_PILLAR_KEY);

export interface PillarReference {
  key: string;
  title: string;
  publisher: string;
  url: string;
  reliability: "official" | "reputable";
  /** Where the useful part of a long page begins. */
  startAt?: string;
}

function reference(
  key: string,
  title: string,
  publisher: string,
  url: string,
  reliability: PillarReference["reliability"] = "reputable",
): PillarReference {
  return { key: `reference:${key}`, title, publisher, url, reliability };
}

/** Standing international guidance that supports each category when the news feeds have nothing on it. */
export const PILLAR_REFERENCES: Record<string, PillarReference[]> = {
  "ai-attacker-tradecraft": [
    reference("kaspersky-threats-ai-voice-scam", "AI voice and deepfake scams: cloned voices and payment fraud", "Kaspersky", "https://www.kaspersky.com/resource-center/threats/ai-voice-scam"),
    reference("kaspersky-definitions-ai-cybersecurity", "AI and machine learning in cybersecurity: attacker and defender uses", "Kaspersky", "https://www.kaspersky.com/resource-center/definitions/ai-cybersecurity"),
    reference("interpol-social-engineering", "Social engineering scams and impersonation fraud", "INTERPOL", "https://www.interpol.int/en/Crimes/Financial-crime/Social-engineering-scams", "official"),
  ],
  "uncensored-ai-phishing": [
    reference("eff-how-avoid-phishing-attacks", "How to avoid phishing attacks", "EFF", "https://ssd.eff.org/module/how-avoid-phishing-attacks"),
    reference("kaspersky-definitions-what-is-social-engineering", "What is social engineering: pretexting and phishing", "Kaspersky", "https://www.kaspersky.com/resource-center/definitions/what-is-social-engineering"),
    reference("microsoft-bec", "What is business email compromise (BEC)", "Microsoft", "https://www.microsoft.com/en-us/security/business/security-101/what-is-business-email-compromise-bec", "reputable"),
  ],
  "deepfake-image-ai": [
    reference("c2pa-faq", "C2PA content credentials: provenance for digital media", "C2PA", "https://c2pa.org/faqs/", "reputable"),
    reference("weforum-deepfake", "Detecting dangerous AI and keeping trust in the deepfake era", "World Economic Forum", "https://www.weforum.org/stories/cybersecurity/why-detecting-dangerous-ai-is-key-to-keeping-trust-alive", "reputable"),
    reference("kaspersky-threats-ai-voice-scam", "AI voice and deepfake scams: cloned voices and payment fraud", "Kaspersky", "https://www.kaspersky.com/resource-center/threats/ai-voice-scam"),
  ],
  "business-ai-risk": [
    reference("ibm-shadow-ai", "What is shadow AI: unapproved AI tools at work", "IBM", "https://www.ibm.com/think/topics/shadow-ai"),
    reference("owasp-llm022025-sensitive-information-disclosure", "OWASP LLM02: Sensitive information disclosure", "OWASP", "https://genai.owasp.org/llmrisk/llm022025-sensitive-information-disclosure/"),
    reference("microsoft-azure-cloud-adoption-framework-ai-secure", "Securing AI in an organisation", "Microsoft", "https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ai/secure"),
  ],
  "schools-and-children": [
    reference("unicef-online-safety", "How to keep your child safe online", "UNICEF", "https://www.unicef.org/parenting/child-care/keep-your-child-safe-online", "official"),
    reference("unicef-ai-children", "Guidance on AI and children", "UNICEF", "https://www.unicef.org/innocenti/reports/policy-guidance-ai-children", "official"),
    reference("itu-cop", "Child online protection", "ITU", "https://www.itu.int/en/ITU-D/Cybersecurity/Pages/COP/COP.aspx", "official"),
    reference("unicef-cyberbullying", "Cyberbullying: what it is and how to stop it", "UNICEF", "https://www.unicef.org/stories/how-to-stop-cyberbullying", "official"),
  ],
  "ai-agents-everyday": [
    reference("owasp-ai-agent-security", "OWASP AI Agent Security Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html"),
    reference("owasp-llm01-prompt-injection", "OWASP LLM01: Prompt injection", "OWASP", "https://genai.owasp.org/llmrisk/llm01-prompt-injection/"),
    reference("kaspersky-preemptive-safety-is-chatgpt-safe", "Is ChatGPT safe to use: privacy of consumer AI tools", "Kaspersky", "https://www.kaspersky.com/resource-center/preemptive-safety/is-chatgpt-safe"),
  ],
  "cybersecurity-practice": [
    reference("owasp-multifactor-authentication", "OWASP Multifactor Authentication Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html"),
    reference("owasp-zero-trust-architecture", "OWASP Zero Trust Architecture Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/Zero_Trust_Architecture_Cheat_Sheet.html"),
    reference("owasp-authorization", "OWASP Authorization Cheat Sheet: least privilege", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html"),
    reference("owasp-logging", "OWASP Logging Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html"),
    reference("sre-postmortem", "Postmortem culture: learning from failure", "Google SRE", "https://sre.google/sre-book/postmortem-culture/", "reputable"),
    reference("cis-controls", "The 18 CIS Critical Security Controls", "CIS", "https://www.cisecurity.org/controls/cis-controls-list", "reputable"),
  ],
  "ai-governance-responsible-ai": [
    reference("oecd-ai-principles", "OECD AI Principles", "OECD.AI", "https://oecd.ai/en/ai-principles", "official"),
    reference("ibm-ai-governance", "What is AI governance", "IBM", "https://www.ibm.com/think/topics/ai-governance"),
    reference("ibm-responsible-ai", "What is responsible AI", "IBM", "https://www.ibm.com/think/topics/responsible-ai"),
    reference("microsoft-azure-cloud-adoption-framework-ai-govern", "Governing AI in an organisation", "Microsoft", "https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ai/govern"),
    reference("microsoft-security-ai-red-team-ai-risk-assessment", "AI risk assessment", "Microsoft", "https://learn.microsoft.com/en-us/security/ai-red-team/ai-risk-assessment"),
  ],
  "data-protection-privacy": [
    reference("owasp-user-privacy-protection", "OWASP User Privacy Protection Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/User_Privacy_Protection_Cheat_Sheet.html"),
    reference("owasp-cryptographic-storage", "OWASP Cryptographic Storage Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html"),
    reference("eff-what-should-i-know-about-encryption", "What should I know about encryption", "EFF", "https://ssd.eff.org/module/what-should-i-know-about-encryption"),
    reference("kaspersky-definitions-what-is-a-digital-footprint", "Digital footprint: how to reduce it", "Kaspersky", "https://www.kaspersky.com/resource-center/definitions/what-is-a-digital-footprint"),
    reference("kaspersky-definitions-biometrics", "Biometrics in security", "Kaspersky", "https://www.kaspersky.com/resource-center/definitions/biometrics"),
  ],
  "dlp-data-protection": [
    reference("ibm-data-loss-prevention", "What is data loss prevention (DLP)", "IBM", "https://www.ibm.com/think/topics/data-loss-prevention"),
    reference("ibm-data-classification", "What is data classification", "IBM", "https://www.ibm.com/think/topics/data-classification"),
    reference("ibm-insider-threats", "What are insider threats", "IBM", "https://www.ibm.com/think/topics/insider-threats"),
    reference("ibm-data-exfiltration", "What is data exfiltration", "IBM", "https://www.ibm.com/think/topics/data-exfiltration"),
    reference("microsoft-purview-dlp-learn-about-dlp", "Learn about data loss prevention", "Microsoft", "https://learn.microsoft.com/en-us/purview/dlp-learn-about-dlp"),
  ],
  "llm-model-security": [
    reference("owasp-llm-prompt-injection-prevention", "OWASP LLM Prompt Injection Prevention Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html"),
    reference("owasp-llm022025-sensitive-information-disclosure", "OWASP LLM02: Sensitive information disclosure", "OWASP", "https://genai.owasp.org/llmrisk/llm022025-sensitive-information-disclosure/"),
    reference("owasp-llm032025-supply-chain", "OWASP LLM03: Supply chain for models and datasets", "OWASP", "https://genai.owasp.org/llmrisk/llm032025-supply-chain/"),
    reference("owasp-llm042025-data-and-model-poisoning", "OWASP LLM04: Data and model poisoning", "OWASP", "https://genai.owasp.org/llmrisk/llm042025-data-and-model-poisoning/"),
    reference("owasp-llm062025-excessive-agency", "OWASP LLM06: Excessive agency", "OWASP", "https://genai.owasp.org/llmrisk/llm062025-excessive-agency/"),
    reference("owasp-llm102025-unbounded-consumption", "OWASP LLM10: Unbounded consumption", "OWASP", "https://genai.owasp.org/llmrisk/llm102025-unbounded-consumption/"),
  ],
  "digital-transformation": [
    reference("ibm-digital-transformation", "What is digital transformation", "IBM", "https://www.ibm.com/think/topics/digital-transformation"),
    reference("ibm-technical-debt", "What is technical debt", "IBM", "https://www.ibm.com/think/topics/technical-debt"),
    reference("fowler-strangler", "Strangler fig application: incremental legacy replacement", "martinfowler.com", "https://martinfowler.com/bliki/StranglerFigApplication.html", "reputable"),
    reference("fowler-microservices", "Microservices and monolithic architecture", "martinfowler.com", "https://martinfowler.com/articles/microservices.html", "reputable"),
    reference("sre-toil", "Eliminating toil: repetitive operational work", "Google SRE", "https://sre.google/sre-book/eliminating-toil/", "reputable"),
    reference("microsoft-azure-cloud-adoption-framework-strategy-motivations", "Motivations and objectives for cloud adoption", "Microsoft", "https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/strategy/motivations"),
  ],
  "everyday-technology": [
    reference("fido-passkeys", "FIDO passkeys: passwordless authentication", "FIDO Alliance", "https://fidoalliance.org/passkeys/", "reputable"),
    reference("eff-choosing-vpn-thats-right-you", "Choosing the VPN that's right for you", "EFF", "https://ssd.eff.org/module/choosing-vpn-thats-right-you"),
    reference("eff-creating-strong-passwords", "Creating strong passwords and using a password manager", "EFF", "https://ssd.eff.org/module/creating-strong-passwords"),
    reference("kaspersky-preemptive-safety-public-wifi-risks", "How to avoid public Wi-Fi security risks", "Kaspersky", "https://www.kaspersky.com/resource-center/preemptive-safety/public-wifi-risks"),
    reference("kaspersky-definitions-cookies", "What are cookies", "Kaspersky", "https://www.kaspersky.com/resource-center/definitions/cookies"),
    reference("w3c-accessibility", "Introduction to web accessibility", "W3C", "https://www.w3.org/WAI/fundamentals/accessibility-intro/", "reputable"),
  ],
  "emerging-tech-risks": [
    reference("kaspersky-definitions-what-is-quantum-computing", "Preparing for quantum computing in cybersecurity", "Kaspersky", "https://www.kaspersky.com/resource-center/definitions/what-is-quantum-computing"),
    reference("kaspersky-definitions-what-is-facial-recognition", "What is facial recognition", "Kaspersky", "https://www.kaspersky.com/resource-center/definitions/what-is-facial-recognition"),
    reference("owasp-ai-agent-security", "OWASP AI Agent Security Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html"),
    reference("c2pa-faq", "C2PA content credentials: provenance for digital media", "C2PA", "https://c2pa.org/faqs/", "reputable"),
    reference("owasp-llm032025-supply-chain", "OWASP LLM03: Supply chain for models and datasets", "OWASP", "https://genai.owasp.org/llmrisk/llm032025-supply-chain/"),
  ],
  "business-technology-innovation": [
    reference("ibm-third-party-risk-management", "What is third-party risk management", "IBM", "https://www.ibm.com/think/topics/third-party-risk-management"),
    reference("ibm-it-governance", "What is IT governance", "IBM", "https://www.ibm.com/think/topics/it-governance"),
    reference("aws-business-intelligence", "What is business intelligence", "AWS", "https://aws.amazon.com/what-is/business-intelligence/"),
    reference("sre-risk", "Embracing risk: reliability and availability targets", "Google SRE", "https://sre.google/sre-book/embracing-risk/", "reputable"),
    reference("google-well-architected", "Well-Architected Framework", "Google Cloud", "https://docs.cloud.google.com/architecture/framework", "reputable"),
  ],
  "ai-adoption-implementation": [
    reference("microsoft-azure-cloud-adoption-framework-ai-strategy", "AI adoption strategy", "Microsoft", "https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ai/strategy"),
    reference("microsoft-azure-cloud-adoption-framework-ai-plan", "Planning for AI adoption", "Microsoft", "https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ai/plan"),
    reference("microsoft-azure-cloud-adoption-framework-ai-manage", "Managing AI in production", "Microsoft", "https://learn.microsoft.com/en-us/azure/cloud-adoption-framework/ai/manage"),
    reference("ibm-ai-hallucinations", "What are AI hallucinations", "IBM", "https://www.ibm.com/think/topics/ai-hallucinations"),
    reference("aws-mlops", "What is MLOps", "AWS", "https://aws.amazon.com/what-is/mlops/"),
    reference("aws-enterprise-ai", "What is enterprise AI", "AWS", "https://aws.amazon.com/what-is/enterprise-ai/"),
  ],
  "cyber-threats-vulnerabilities": [
    reference("ibm-vulnerability-management", "What is vulnerability management", "IBM", "https://www.ibm.com/think/topics/vulnerability-management"),
    reference("ibm-patch-management", "What is patch management", "IBM", "https://www.ibm.com/think/topics/patch-management"),
    reference("ibm-attack-surface", "What is an attack surface", "IBM", "https://www.ibm.com/think/topics/attack-surface"),
    reference("kaspersky-threats-ransomware", "Ransomware explained", "Kaspersky", "https://www.kaspersky.com/resource-center/threats/ransomware"),
    reference("owasp-vulnerability-disclosure", "OWASP Vulnerability Disclosure Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/Vulnerability_Disclosure_Cheat_Sheet.html"),
    reference("owasp-vulnerable-dependency-management", "OWASP Vulnerable Dependency Management Cheat Sheet", "OWASP", "https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html"),
  ],
  [VIBE_PILLAR_KEY]: [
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
  ],
};

export function deskPillarKeysForClient(keys: string[] | undefined): string[] {
  const current = CONTENT_PILLARS.map((pillar) => pillar.key);
  const allowed = new Set<string>(current);
  const kept = (keys ?? []).filter((key) => allowed.has(key));
  return kept.length ? kept : [...current];
}

/** Feeds that no longer belong on this desk. Saved copies are switched off by ensureDefaults. */
export const RETIRED_SOURCE_KEYS = ["nvd-cve", "cert-eu-advisories", "ico-news"];
/** Previously retired feeds that are switched back on once. */
export const RESTORED_SOURCE_KEYS = ["cisa-kev", "enisa-rss"];
/** Feeds added for daily posts. The newsletter keeps to its original selection. */
export const POST_ONLY_SOURCE_KEYS = ["cisa-kev", "enisa-rss", "privacy-international", "help-net-security", "cio-news", "infoq-news"];

function feed(key: string, name: string, publisher: string, url: string, reliability: "official" | "reputable", type: "rss" | "cisa-kev" | "html" = "rss") {
  return { key, name, publisher, type, url, reliability, enabled: true };
}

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
  feed("cisa-kev", "CISA Known Exploited Vulnerabilities", "CISA", "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json", "official", "cisa-kev"),
  // ENISA no longer publishes an RSS feed, so its news listing is read directly.
  feed("enisa-rss", "ENISA News", "ENISA", "https://www.enisa.europa.eu/news", "official", "html"),
  feed("privacy-international", "Privacy International", "Privacy International", "https://privacyinternational.org/rss.xml", "reputable"),
  feed("help-net-security", "Help Net Security", "Help Net Security", "https://www.helpnetsecurity.com/feed/", "reputable"),
  feed("cio-news", "CIO", "CIO", "https://www.cio.com/feed/", "reputable"),
  feed("infoq-news", "InfoQ", "InfoQ", "https://www.infoq.com/feed/", "reputable"),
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
