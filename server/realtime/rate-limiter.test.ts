// Unit tests for server/realtime/rate-limiter.ts
// Requirements: 1.5

import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { checkRateLimit, resetRateLimit } from './rate-limiter.js';

const SESSION = 'session-abc';
const BOARD = 'board-xyz';

describe('rate-limiter', () => {
  afterEach(() => {
    resetRateLimit(SESSION, BOARD);
    vi.useRealTimers();
  });

  // -------------------------------------------------------------------------
  // Boundary: exactly 5 allowed, 6th blocked
  // -------------------------------------------------------------------------

  it('allows the first 5 posts (boundary at exactly 5)', () => {
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(SESSION, BOARD)).toBe(true);
    }
  });

  it('blocks the 6th post within the same 10-second window', () => {
    for (let i = 0; i < 5; i++) {
      checkRateLimit(SESSION, BOARD);
    }
    expect(checkRateLimit(SESSION, BOARD)).toBe(false);
  });

  it('continues to block every request beyond the 5th', () => {
    for (let i = 0; i < 5; i++) {
      checkRateLimit(SESSION, BOARD);
    }
    // 6th through 10th should all be blocked
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(SESSION, BOARD)).toBe(false);
    }
  });

  // -------------------------------------------------------------------------
  // Key isolation: different session+board pairs are independent
  // -------------------------------------------------------------------------

  it('does not share windows between different sessions', () => {
    const otherSession = 'session-other';
    try {
      for (let i = 0; i < 5; i++) {
        checkRateLimit(SESSION, BOARD);
      }
      // A different session on the same board should not be affected
      expect(checkRateLimit(otherSession, BOARD)).toBe(true);
    } finally {
      resetRateLimit(otherSession, BOARD);
    }
  });

  it('does not share windows between different boards', () => {
    const otherBoard = 'board-other';
    try {
      for (let i = 0; i < 5; i++) {
        checkRateLimit(SESSION, BOARD);
      }
      // The same session on a different board should not be affected
      expect(checkRateLimit(SESSION, otherBoard)).toBe(true);
    } finally {
      resetRateLimit(SESSION, otherBoard);
    }
  });

  // -------------------------------------------------------------------------
  // Window expiry: timestamps older than 10 s are pruned
  // -------------------------------------------------------------------------

  it('prunes timestamps older than 10 s and allows new posts after the window resets', () => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.setSystemTime(start);

    // Fill the window to the limit
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(SESSION, BOARD)).toBe(true);
    }
    expect(checkRateLimit(SESSION, BOARD)).toBe(false);

    // Advance time past the 10-second cutoff so all timestamps become stale
    vi.setSystemTime(start + 10_001);

    // The window should now be empty; the next post is allowed
    expect(checkRateLimit(SESSION, BOARD)).toBe(true);
  });

  it('allows exactly 5 more posts after the previous window fully expires', () => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.setSystemTime(start);

    for (let i = 0; i < 5; i++) {
      checkRateLimit(SESSION, BOARD);
    }

    vi.setSystemTime(start + 10_001);

    // A fresh full batch of 5 should pass
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(SESSION, BOARD)).toBe(true);
    }
    // And the 6th in the new window should be blocked
    expect(checkRateLimit(SESSION, BOARD)).toBe(false);
  });

  it('prunes timestamps at exactly the 10 s cutoff boundary (strict greater-than)', () => {
    vi.useFakeTimers();
    const start = Date.now();
    vi.setSystemTime(start);

    // Post 1 at t=0
    checkRateLimit(SESSION, BOARD);

    // Advance to exactly 10 000 ms.
    // cutoff = now - 10_000 = (start + 10_000) - 10_000 = start.
    // The filter keeps ts > cutoff, i.e. ts > start.
    // Post 1 was recorded at ts=start, so start > start is false → post 1 IS pruned.
    vi.setSystemTime(start + 10_000);

    // Posts 2-5 at t=10_000; only 4 so the total window count is 4, well under the limit.
    for (let i = 0; i < 4; i++) {
      expect(checkRateLimit(SESSION, BOARD)).toBe(true);
    }
    // 5th post at t=10_000 — window now has 5 entries → still allowed (exactly at limit)
    expect(checkRateLimit(SESSION, BOARD)).toBe(true);
    // 6th post at t=10_000 → now blocked
    expect(checkRateLimit(SESSION, BOARD)).toBe(false);
  });

  // -------------------------------------------------------------------------
  // resetRateLimit: clears state correctly
  // -------------------------------------------------------------------------

  it('resetRateLimit clears the window so subsequent posts are allowed again', () => {
    for (let i = 0; i < 5; i++) {
      checkRateLimit(SESSION, BOARD);
    }
    expect(checkRateLimit(SESSION, BOARD)).toBe(false);

    resetRateLimit(SESSION, BOARD);

    // After reset the full quota is available again
    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(SESSION, BOARD)).toBe(true);
    }
    expect(checkRateLimit(SESSION, BOARD)).toBe(false);
  });

  it('resetRateLimit on a key that was never used does not throw', () => {
    expect(() => resetRateLimit('never-used', 'never-used')).not.toThrow();
  });

  it('resetRateLimit only clears the specific session+board key', () => {
    const otherBoard = 'board-other';
    try {
      for (let i = 0; i < 5; i++) {
        checkRateLimit(SESSION, BOARD);
        checkRateLimit(SESSION, otherBoard);
      }

      // Reset only the primary key
      resetRateLimit(SESSION, BOARD);

      // Primary key is cleared
      expect(checkRateLimit(SESSION, BOARD)).toBe(true);
      // Other key is still exhausted
      expect(checkRateLimit(SESSION, otherBoard)).toBe(false);
    } finally {
      resetRateLimit(SESSION, otherBoard);
    }
  });
});
