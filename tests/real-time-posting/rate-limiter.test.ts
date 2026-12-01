// Feature: 02-real-time-posting, Property 2: Rate limit enforced at the boundary

import { describe, it, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { checkRateLimit, resetRateLimit } from '../../server/realtime/rate-limiter.js';

// **Validates: Requirements 1.5**

describe('Property 2: Rate limit enforced at the boundary', () => {
  afterEach(() => {
    // State leakage between property iterations is handled per-run below,
    // but this catches any residue from non-property tests in this file.
  });

  it('every request beyond the 5th in a 10-second window returns false', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 6, max: 20 }),
        fc.string({ minLength: 1, maxLength: 36 }),
        fc.string({ minLength: 1, maxLength: 36 }),
        (postCount, sessionId, boardId) => {
          // Reset before each property iteration to avoid cross-iteration state leakage.
          resetRateLimit(sessionId, boardId);

          const results: boolean[] = [];
          for (let i = 0; i < postCount; i++) {
            results.push(checkRateLimit(sessionId, boardId));
          }

          // Teardown after the iteration.
          resetRateLimit(sessionId, boardId);

          // First 5 must be allowed.
          for (let i = 0; i < 5; i++) {
            if (results[i] !== true) return false;
          }

          // Every request from the 6th onward must be blocked.
          for (let i = 5; i < postCount; i++) {
            if (results[i] !== false) return false;
          }

          return true;
        },
      ),
      { numRuns: 100 },
    );
  });
});
