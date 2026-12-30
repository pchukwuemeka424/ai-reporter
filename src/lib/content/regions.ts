/**
 * Country-specific references: countries, nationalities, currencies, national
 * laws and regulators. Each group is one jurisdiction, so allowing a country
 * also allows its currency and regulators.
 */

interface RegionGroup {
  key: string;
  /** Matched case-insensitively on word boundaries. */
  terms: string[];
  /** Matched case-sensitively, for short or ambiguous names. */
  exact?: string[];
  symbols?: RegExp;
}

const GROUPS: RegionGroup[] = [
  {
    key: "United Kingdom",
    terms: ["United Kingdom", "Great Britain", "Britain", "British", "England", "Scotland", "Wales", "Northern Ireland", "pounds sterling", "pound sterling", "Information Commissioner's Office", "National Cyber Security Centre", "Online Safety Act", "Data Protection Act 2018", "Computer Misuse Act", "Action Fraud", "Ofcom", "Ofsted", "HMRC", "London"],
    exact: ["UK", "U.K.", "GBP", "NCSC", "ICO", "NHS", "GCHQ", "FCA"],
    symbols: /£\s?\d/,
  },
  {
    key: "United States",
    terms: ["United States", "America", "American", "Americans", "US dollars", "HIPAA", "CCPA", "COPPA", "Sarbanes-Oxley", "Federal Trade Commission", "Federal Bureau of Investigation", "Cybersecurity and Infrastructure Security Agency", "Silicon Valley", "California", "New York"],
    exact: ["US", "U.S.", "USA", "U.S.A.", "USD", "FBI", "FTC", "CISA", "NIST", "NSA", "FCC"],
    symbols: /\$\s?\d/,
  },
  {
    key: "European Union",
    terms: ["European Union", "Europe", "European", "Europeans", "euro", "euros", "GDPR", "General Data Protection Regulation", "EU AI Act", "NIS2", "NIS 2", "Digital Services Act", "Digital Markets Act", "Cyber Resilience Act", "Europol", "Brussels"],
    exact: ["EU", "EUR", "ENISA", "EDPB"],
    symbols: /€\s?\d|\d\s?€/,
  },
  {
    key: "Nigeria",
    terms: ["Nigeria", "Nigerian", "Nigerians", "naira", "Lagos", "Abuja", "NDPA", "NDPR", "NITDA"],
    exact: ["NGN", "NDPC", "EFCC", "CBN"],
    symbols: /₦\s?\d/,
  },
  { key: "India", terms: ["India", "Indian", "Indians", "rupee", "rupees", "Aadhaar", "DPDP Act", "Bangalore", "Bengaluru", "Mumbai", "Delhi"], exact: ["INR", "CERT-In"], symbols: /₹\s?\d/ },
  { key: "China", terms: ["China", "Chinese", "yuan", "renminbi", "Beijing", "Shanghai", "PIPL"], exact: ["CNY", "RMB"], symbols: /¥\s?\d/ },
  { key: "Japan", terms: ["Japan", "Japanese", "yen", "Tokyo"], exact: ["JPY"] },
  { key: "Canada", terms: ["Canada", "Canadian", "Canadians", "PIPEDA", "Toronto"] },
  { key: "Australia", terms: ["Australia", "Australian", "Australians", "Sydney", "Melbourne", "eSafety Commissioner"], exact: ["AUD", "ACSC"] },
  { key: "Germany", terms: ["Germany", "German", "Germans", "Berlin", "Munich"] },
  { key: "France", terms: ["France", "French"], exact: ["CNIL", "ANSSI"] },
  { key: "Brazil", terms: ["Brazil", "Brazilian", "LGPD"] },
  { key: "South Africa", terms: ["South Africa", "South African", "POPIA", "Johannesburg"], exact: ["ZAR"] },
  { key: "Kenya", terms: ["Kenya", "Kenyan", "Nairobi"], exact: ["KES"] },
  { key: "Ghana", terms: ["Ghana", "Ghanaian", "Accra"] },
  { key: "United Arab Emirates", terms: ["United Arab Emirates", "Emirati", "Dubai", "Abu Dhabi"], exact: ["UAE", "AED"] },
  { key: "Singapore", terms: ["Singapore", "Singaporean"], exact: ["SGD"] },
  { key: "Russia", terms: ["Russia", "Russian", "Russians", "Moscow"] },
  { key: "North Korea", terms: ["North Korea", "North Korean"] },
  { key: "South Korea", terms: ["South Korea", "South Korean", "Seoul"] },
  { key: "Ireland", terms: ["Ireland", "Irish", "Dublin"] },
  { key: "Africa", terms: ["Africa", "African", "Africans"] },
  { key: "Asia", terms: ["Asia", "Asian", "Asia-Pacific", "APAC"] },
  { key: "Latin America", terms: ["Latin America", "Latin American", "LATAM"] },
  { key: "Middle East", terms: ["Middle East", "Middle Eastern"] },
  { key: "Generic dollars", terms: ["dollar", "dollars"] },
];

const OTHER_COUNTRIES = [
  "Afghanistan", "Albania", "Algeria", "Angola", "Argentina", "Armenia", "Austria", "Azerbaijan", "Bahrain", "Bangladesh",
  "Belarus", "Belgium", "Bolivia", "Botswana", "Bulgaria", "Cambodia", "Cameroon", "Chile", "Colombia", "Costa Rica",
  "Croatia", "Cuba", "Cyprus", "Czech Republic", "Czechia", "Denmark", "Ecuador", "Egypt", "Estonia", "Ethiopia", "Finland",
  "Greece", "Hong Kong", "Hungary", "Iceland", "Indonesia", "Iran", "Iraq", "Israel", "Italy", "Jamaica", "Kazakhstan",
  "Kuwait", "Latvia", "Lebanon", "Lithuania", "Luxembourg", "Malaysia", "Malta", "Mexico", "Morocco", "Mozambique",
  "Myanmar", "Namibia", "Nepal", "Netherlands", "New Zealand", "Norway", "Oman", "Pakistan", "Panama", "Paraguay", "Peru",
  "Philippines", "Poland", "Portugal", "Qatar", "Romania", "Rwanda", "Saudi Arabia", "Senegal", "Serbia", "Slovakia",
  "Slovenia", "Spain", "Sri Lanka", "Sudan", "Sweden", "Switzerland", "Syria", "Taiwan", "Tanzania", "Thailand", "Tunisia",
  "Uganda", "Ukraine", "Uruguay", "Uzbekistan", "Venezuela", "Vietnam", "Zambia", "Zimbabwe",
];

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pattern = (terms: string[], flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...terms].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![\\p{L}\\p{N}])`, flags);

const COMPILED = [
  ...GROUPS,
  ...OTHER_COUNTRIES.map((name): RegionGroup => ({ key: name, terms: [name] })),
  { key: "Turkey", terms: [], exact: ["Turkey", "Türkiye"] } as RegionGroup,
].map((group) => ({
  group,
  loose: group.terms.length ? pattern(group.terms, "iu") : null,
  exact: group.exact?.length ? pattern(group.exact, "u") : null,
}));

/** Longer names are consumed first so "South Africa" does not also count as "Africa". */
const ORDERED = [...COMPILED].sort((a, b) => {
  const weight = (key: string) => (["South Africa", "Latin America", "Northern Ireland"].includes(key) ? 0 : 1);
  return weight(a.group.key) - weight(b.group.key);
});

export interface RegionMention {
  region: string;
  term: string;
}

export function findRegionMentions(text: string): RegionMention[] {
  let rest = text.replace(/https?:\/\/\S+/gi, " ").replace(/[\u2018\u2019]/g, "'");
  const found: RegionMention[] = [];
  for (const { group, loose, exact } of ORDERED) {
    const term = (loose && rest.match(loose)?.[0]) || (exact && rest.match(exact)?.[0]) || (group.symbols && rest.match(group.symbols)?.[0]);
    if (!term) continue;
    found.push({ region: group.key, term });
    if (loose) rest = rest.replace(new RegExp(loose.source, "giu"), " ");
  }
  return found;
}

/** Maps free text such as "UK" or "the GDPR" to known jurisdictions. */
export function regionsIn(text: string): string[] {
  return findRegionMentions(text).map((mention) => mention.region);
}

export function unexpectedRegions(text: string, allowed: readonly string[] = []): RegionMention[] {
  const permitted = new Set(allowed.flatMap((item) => [item, ...regionsIn(item)]));
  if (permitted.has("United States")) permitted.add("Generic dollars");
  return findRegionMentions(text).filter((mention) => !permitted.has(mention.region));
}

/**
 * A region may appear only when the person chose it, or when the topic itself
 * is about it and the evidence supports it.
 */
export function allowedRegionsFor(input: {
  chosenRegion?: string | null;
  topicText: string;
  evidenceText: string;
  proposed?: string[];
}): string[] {
  const allowed = new Set(input.chosenRegion ? regionsIn(input.chosenRegion) : []);
  const inTopic = new Set(regionsIn(input.topicText));
  const inEvidence = new Set(regionsIn(input.evidenceText));
  const proposed = input.proposed ? new Set(input.proposed.flatMap(regionsIn)) : inTopic;
  for (const region of inTopic) {
    if (inEvidence.has(region) && proposed.has(region)) allowed.add(region);
  }
  return [...allowed];
}
