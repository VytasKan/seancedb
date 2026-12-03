import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { assemblePrompt, MEDIUM_RULES } from '../../server/medium/prompt.js';
import type { Board, Post } from '../../server/db/schema.js';

const boardArb: fc.Arbitrary<Board> = fc
  .record({
    title: fc.string(),
    theme_prompt: fc.string(),
    medium_persona: fc.string(),
  })
  .map((b) => ({
    id: 'b1',
    slug: 'slug',
    created_by: 'ada',
    created_at: 1,
    last_activity_at: 1,
    ...b,
  }));

// Unique created_at values give every post an identifiable marker and a
// deterministic chronological position. Handles/contents contain no newlines
// or brackets, so each entry occupies exactly one "[handle]: content" line.
const postsArb: fc.Arbitrary<Post[]> = fc
  .uniqueArray(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 0, maxLength: 50 })
  .chain((stamps) =>
    fc.tuple(...stamps.map(() => fc.stringMatching(/^[a-z0-9 ]{0,20}$/))).map((suffixes) =>
      stamps.map(
        (ts, i): Post => ({
          id: `p${ts}`,
          board_id: 'b1',
          author_type: 'human',
          handle: `h${ts}`,
          content: `c${ts} ${suffixes[i]}`,
          created_at: ts,
        }),
      ),
    ),
  );

describe('assemblePrompt properties', () => {
  // Feature: 03-ai-medium, Property 7: Medium Rules are invariant under any board configuration
  // **Validates: Requirements 2.1, 3.1, 3.2, 3.3**
  it('system message always contains MEDIUM_RULES verbatim', () => {
    fc.assert(
      fc.property(boardArb, (board) => {
        const { system } = assemblePrompt(board, []);
        expect(system.includes(MEDIUM_RULES)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: 03-ai-medium, Property 9: Prompt includes board context and at most 12 posts
  // **Validates: Requirements 2.2**
  it('includes board context and exactly min(N,12) newest posts in chronological order', () => {
    fc.assert(
      fc.property(boardArb, postsArb, (board, posts) => {
        const { system, user } = assemblePrompt(board, posts);

        expect(system).toContain(board.title);
        expect(system).toContain(board.theme_prompt);
        expect(system).toContain(board.medium_persona);

        const expected = [...posts]
          .sort((a, b) => a.created_at - b.created_at)
          .slice(-12)
          .map((p) => `[${p.handle}]: ${p.content}`);
        expect(expected.length).toBe(Math.min(posts.length, 12));

        if (posts.length === 0) {
          expect(user).not.toMatch(/^\[/m);
          return;
        }
        const entries = user.split('\n').filter((l) => l.startsWith('['));
        expect(entries).toEqual(expected);
      }),
      { numRuns: 100 },
    );
  });
});
