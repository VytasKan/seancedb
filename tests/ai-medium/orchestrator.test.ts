import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import type Database from 'better-sqlite3';

vi.mock('../../server/medium/agent.js', () => ({ callAgent: vi.fn() }));
vi.mock('../../server/db/schema.js', () => ({
  getRecentPosts: vi.fn(() => []),
  insertPost: vi.fn((_db: unknown, row: unknown) => row),
}));
vi.mock('../../server/realtime/broadcast.js', () => ({
  broadcastMediumChanneling: vi.fn(),
  broadcastToBoard: vi.fn(),
}));

import { callAgent } from '../../server/medium/agent.js';
import { insertPost } from '../../server/db/schema.js';
import { broadcastMediumChanneling } from '../../server/realtime/broadcast.js';
import {
  __resetMediumStateForTests,
  configureMedium,
  runMedium,
  PACING_INTERVAL_MS,
} from '../../server/medium/orchestrator.js';

const mockCallAgent = vi.mocked(callAgent);
const mockInsert = vi.mocked(insertPost);
const mockChannel = vi.mocked(broadcastMediumChanneling);

const BOARD = {
  id: 'b1',
  slug: 'b',
  title: 'T',
  theme_prompt: 'theme',
  medium_persona: 'The Lantern Keeper',
  created_by: 'h',
  created_at: 1,
  last_activity_at: 1,
};

function post(content = 'hello', summon?: boolean) {
  return { id: 'p1', board_id: 'b1', author_type: 'human' as const, handle: 'h', content, created_at: 1, summon };
}

function setBoard(board: unknown) {
  configureMedium({ prepare: () => ({ get: () => board }) } as unknown as Database.Database);
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.useFakeTimers();
  resetAll();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function resetAll() {
  vi.clearAllMocks();
  __resetMediumStateForTests();
  vi.setSystemTime(1_700_000_000_000);
  setBoard(BOARD);
  mockCallAgent.mockResolvedValue('A cold draft stirs.');
}

const NUM_RUNS = { numRuns: 100 };

describe('orchestrator properties', () => {
  // Feature: 03-ai-medium, Property 1: Trigger decision correctness
  // **Validates: Requirements 1.2, 1.3**
  it('P1: trigger decision matches lock/pacing rules', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 0, max: 60_000 }),
        fc.boolean(),
        async (summon, ellipsis, elapsedMs, locked) => {
          resetAll();
          // Establish a completed prior Medium post at t0.
          await runMedium('b1', post('first', true));
          expect(mockCallAgent).toHaveBeenCalledTimes(1);
          vi.advanceTimersByTime(elapsedMs);

          let release: ((v: string) => void) | undefined;
          let holder: Promise<void> | undefined;
          if (locked) {
            mockCallAgent.mockReturnValueOnce(new Promise<string>((r) => (release = r)));
            holder = runMedium('b1', post('holder', true));
            await vi.waitFor(() => expect(mockCallAgent).toHaveBeenCalledTimes(2));
          }
          const before = mockCallAgent.mock.calls.length;

          const content = ellipsis ? 'and then...' : 'and then';
          await runMedium('b1', post(content, summon));
          const invoked = mockCallAgent.mock.calls.length - before;

          const expectRun = !locked && (summon || ellipsis || elapsedMs >= PACING_INTERVAL_MS);
          expect(invoked).toBe(expectRun ? 1 : 0);

          if (release) release('ok');
          if (holder) await holder;
        },
      ),
      NUM_RUNS,
    );
  });

  // Feature: 03-ai-medium, Property 2: Pacing prevents back-to-back agent calls
  // **Validates: Requirements 1.3**
  it('P2: non-summon posts spaced <30s apart invoke callAgent only once', async () => {
    await fc.assert(
      fc.asyncProperty(
        // Up to 9 gaps of <3s each: every gap is <30s and the total stays inside the window
        // measured from the first (only) Medium post.
        fc.array(fc.integer({ min: 0, max: 2_999 }), { minLength: 1, maxLength: 9 }),
        async (gaps) => {
          resetAll();
          await runMedium('b1', post('one'));
          for (const gap of gaps) {
            vi.advanceTimersByTime(gap);
            await runMedium('b1', post('more'));
          }
          expect(mockCallAgent).toHaveBeenCalledTimes(1);
        },
      ),
      NUM_RUNS,
    );
  });

  // Feature: 03-ai-medium, Property 3: Channeling broadcast always resets
  // **Validates: Requirements 4.2, 5.1**
  it('P3: channeling=false broadcast is called exactly once for every outcome', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('success', 'timeout', 'error', 'empty'),
        async (outcome) => {
          resetAll();
          if (outcome === 'success') mockCallAgent.mockResolvedValue('Whispers.');
          if (outcome === 'timeout') mockCallAgent.mockResolvedValue(null);
          if (outcome === 'error') mockCallAgent.mockRejectedValue(new Error('boom'));
          if (outcome === 'empty') mockCallAgent.mockResolvedValue('   ');
          await runMedium('b1', post());
          expect(mockChannel.mock.calls.filter((c) => c[1] === false)).toHaveLength(1);
        },
      ),
      NUM_RUNS,
    );
  });

  // Feature: 03-ai-medium, Property 4: Failure produces no post
  // **Validates: Requirements 5.1**
  it('P4: failure outcomes insert zero posts', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('timeout', 'error', 'empty'), async (outcome) => {
        resetAll();
        if (outcome === 'timeout') mockCallAgent.mockResolvedValue(null);
        if (outcome === 'error') mockCallAgent.mockRejectedValue(new Error('boom'));
        if (outcome === 'empty') mockCallAgent.mockResolvedValue('');
        await runMedium('b1', post());
        expect(mockInsert).not.toHaveBeenCalled();
      }),
      NUM_RUNS,
    );
  });

  // Feature: 03-ai-medium, Property 8: Handle is always <= 24 characters
  // **Validates: Requirements 3.4**
  it('P8: inserted handle length is <= 24 for any persona', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 0, maxLength: 100 }), async (persona) => {
        resetAll();
        setBoard({ ...BOARD, medium_persona: persona });
        await runMedium('b1', post());
        expect(mockInsert).toHaveBeenCalledTimes(1);
        const row = mockInsert.mock.calls[0][1] as { handle: string };
        expect(row.handle.length).toBeLessThanOrEqual(24);
      }),
      NUM_RUNS,
    );
  });
});
