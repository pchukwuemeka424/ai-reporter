const RESERVED = /[\\|{}@[\]()<>#*_~]/g;

/**
 * LinkedIn commentary uses the "little" format. Reserved characters are escaped,
 * except a # that starts a hashtag.
 */
export function toLinkedInCommentary(text: string): string {
  return text.replace(RESERVED, (char, offset: number) => {
    if (char === "#" && (offset === 0 || /\s/.test(text[offset - 1] ?? "")) && /[A-Za-z0-9]/.test(text[offset + 1] ?? "")) {
      return char;
    }
    return `\\${char}`;
  });
}
