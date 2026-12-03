// Pure utility: trims text to at most maxChars, preferring a sentence boundary.
// Requirements: 2.3

const SENTENCE_END = new Set(['.', '!', '?']);

export function truncateToSentence(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 0) return '';

  // 1. Last sentence terminator within the limit.
  for (let i = maxChars - 1; i >= 0; i--) {
    if (SENTENCE_END.has(text[i])) return text.slice(0, i + 1);
  }

  // 2. Last word boundary; prefix length <= maxChars - 1 so '…' fits.
  for (let i = maxChars - 1; i > 0; i--) {
    if (text[i] === ' ') return text.slice(0, i) + '…';
  }

  // 3. Hard cut.
  return text.slice(0, maxChars - 1) + '…';
}
