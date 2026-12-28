const URL_PATTERN = /https?:\/\/\S+/gi;
const NUMBER_RANGE = /\d[%a-z]{0,2}\s?[–-]\s?[£$€]?\d/i;

/** Openers that show the text after a dash is its own sentence. */
const NEW_SENTENCE = /^(?:it|they|this|these|we|you|he|she|there|nobody|no one|everyone|i)\b(?:\s+\S+){2,}/i;

/** A verb of its own, with no linking word before it, also marks a full sentence: "audits and reviews are essential". */
const OWN_VERB = /^(?!(?:and|but|or|so|not|even|especially|including)\b)(?:(?!\b(?:that|which|who|where|when|while|until|if|because|as|than)\b)[^.!?])*?\s(?:is|are|was|were|can|will|should|must)\s+\S/i;

/** Em dashes, double hyphens, and en dashes or hyphens with space around them. Never a hyphen inside a word. */
const DASH = /\s*[—―]\s*|\s+--\s+|(?<=\p{L})--(?=\p{L})|\s*–\s*|\s+-\s+/gu;

function isNumberRange(line: string, start: number, end: number): boolean {
  const around = line.slice(Math.max(0, start - 3), end + 2);
  return !/[—―]/.test(line.slice(start, end)) && NUMBER_RANGE.test(around) && /\d[%a-z]{0,2}$/i.test(line.slice(0, start));
}

function dashesIn(line: string) {
  return [...line.matchAll(DASH)]
    .map((match) => ({ start: match.index, end: match.index + match[0].length }))
    .filter((dash) => !isNumberRange(line, dash.start, dash.end));
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function cleanLine(line: string): string {
  const urls: string[] = [];
  let text = line
    .replace(URL_PATTERN, (url) => `\u0000${urls.push(url) - 1}\u0000`)
    .replace(/\u2011|(?<=\p{L})–(?=\p{L})/gu, "-")
    .replace(/^(\s*)(?:[—―–-]|--)\s+/, "$1• ");

  const dashes = dashesIn(text);
  const original = text;
  const sameSentence = (from: number, to: number) => !/[.!?]\s/.test(original.slice(from, to));
  // A pair of dashes sets off an aside. A lone dash often joins two sentences.
  const isAlone = (index: number) =>
    !(index > 0 && sameSentence(dashes[index - 1].end, dashes[index].start)) &&
    !(index < dashes.length - 1 && sameSentence(dashes[index].end, dashes[index + 1].start));

  // Work from the end so earlier positions stay correct.
  for (let index = dashes.length - 1; index >= 0; index -= 1) {
    const dash = dashes[index];
    const before = text.slice(0, dash.start);
    const after = text.slice(dash.end);
    if (!before.trim() || !after.trim()) text = `${before}${after}`.trimEnd();
    else if (after.startsWith("\u0000")) text = `${before.replace(/[:,;]$/, "")}: ${after}`;
    else if (/[.,;:!?]$/.test(before)) text = `${before} ${after}`;
    else if (isAlone(index) && (NEW_SENTENCE.test(after) || (OWN_VERB.test(after) && before.trim().split(/\s+/).length > 3))) text = `${before}. ${capitalise(after)}`;
    else text = `${before}, ${after}`;
  }

  return text.replace(/\u0000(\d+)\u0000/g, (_, index) => urls[Number(index)]);
}

/**
 * Replaces dash punctuation with ordinary punctuation. Links, number ranges and
 * compound words such as "two-factor" are left as written.
 */
export function humanise(text: string): string {
  return text.split("\n").map(cleanLine).join("\n");
}

export function hasDashPunctuation(text: string): boolean {
  return text
    .replace(URL_PATTERN, "")
    .split("\n")
    .some((line) => dashesIn(line).length > 0);
}
