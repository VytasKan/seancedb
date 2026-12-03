// Unit tests for server/medium/truncate.ts
// Requirements: 2.3

import { describe, it, expect } from 'vitest';
import { truncateToSentence } from './truncate.js';

describe('truncateToSentence', () => {
  it('returns a string of exactly 600 chars unchanged', () => {
    const text = 'a'.repeat(599) + '.';
    expect(text.length).toBe(600);
    expect(truncateToSentence(text, 600)).toBe(text);
  });

  it('returns a string under the limit unchanged', () => {
    const text = 'The candle gutters. Something sighs.';
    expect(truncateToSentence(text, 600)).toBe(text);
  });

  it('cuts at the last sentence boundary within the limit', () => {
    const text = 'First. Second! Third? ' + 'x'.repeat(700);
    expect(truncateToSentence(text, 600)).toBe('First. Second! Third?');
  });

  it('falls back to the last word boundary with an ellipsis when no sentence boundary exists', () => {
    const text = 'word '.repeat(200); // 1000 chars, no terminators
    const result = truncateToSentence(text, 600);
    expect(result.endsWith('…')).toBe(true);
    expect(result.length).toBeLessThanOrEqual(600);
    expect(text.startsWith(result.slice(0, -1))).toBe(true);
    expect(result.slice(0, -1).endsWith('word')).toBe(true);
  });

  it('hard-truncates with an ellipsis when there is no sentence or word boundary', () => {
    const text = 'a'.repeat(601);
    const result = truncateToSentence(text, 600);
    expect(result.length).toBe(600);
    expect(result).toBe('a'.repeat(599) + '…');
  });

  it('returns an empty string unchanged', () => {
    expect(truncateToSentence('', 600)).toBe('');
  });
});
