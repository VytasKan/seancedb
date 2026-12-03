import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { truncateToSentence } from '../../server/medium/truncate.js';

const MAX = 600;

describe('truncateToSentence properties', () => {
  // Feature: 03-ai-medium, Property 5: Truncation never exceeds 600 characters
  // **Validates: Requirements 2.3**
  it('output length is always <= 600 characters', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 1200 }), (text) => {
        expect(truncateToSentence(text, MAX).length).toBeLessThanOrEqual(MAX);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: 03-ai-medium, Property 6: Truncation prefers sentence boundary, else word boundary with ellipsis
  // **Validates: Requirements 2.3**
  it('long input yields a non-empty sentence-ending prefix or an ellipsis-terminated prefix', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 601, maxLength: 2000 }), (text) => {
        const out = truncateToSentence(text, MAX);
        expect(out.length).toBeGreaterThan(0);
        expect(out.length).toBeLessThanOrEqual(MAX);
        if (/[.!?]$/.test(out)) {
          expect(text.startsWith(out)).toBe(true);
        } else {
          expect(out.endsWith('…')).toBe(true);
          expect(text.startsWith(out.slice(0, -1))).toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });
});
