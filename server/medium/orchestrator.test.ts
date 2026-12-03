import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';

vi.mock('./agent.js', () => ({ callAgent: vi.fn() }));
vi.mock('../db/schema.js', () => ({ getRecentPosts: vi.fn(() => []), insertPost: vi.fn((_db, row) => row) }));
vi.mock('../realtime/broadcast.js', () => ({
  broadcastMediumChanneling: vi.fn(),
  broadcastToBoard: vi.fn(),
}));

import { callAgent } from './agent.js';
import { insertPost } from '../db/schema.js';
import { broadcastMediumChanneling, broadcastToBoard } from '../realtime/broadcast.js';
import {
  __resetMediumStateForTests,
  configureMedium,
  runMedium,
  triggerMedium,
  PACING_INTERVAL_MS,
} from './orchestrator.js';

const mockCallAgent = vi.mocked(callAgent);
const mockInsert = vi.mocked(insertPost);
const mockChannel = vi.mocked(broadcastMediumChanneling);
const mockBroadcast = vi.mocked(broadcastToBoard);

const BOARD = {
  id: 'b1',
  slug: 'b',
  title: 'T',
  theme_prompt: 'theme',
  medium_persona: 'The Lantern Keeper of the Drowned Orchard Road',
  created_by: 'h',
  created_at: 1,
  last_activity_at: 1,
};

function post(content = 'hello', summon?: boolean) {
  return { id: 'p1', board_id: 'b1', author_type: 'human' as const, handle: 'h', content, created_at: 1, summon };
}

function setDb(get: () => unknown) {
  configureMedium({ prepare: () => ({ get }) } as unknown as Database.Database);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  __resetMediumStateForTests();
  setDb(() => BOARD);
  mockCallAgent.mockResolvedValue('A cold draft stirs.');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('runMedium', () => {
  it('inserts and broadcasts a medium post on success, with a 24-char handle', async () => {
    await runMedium('b1', post());
    expect(mockInsert).toHaveBeenCalledTimes(1);
    const row = mockInsert.mock.calls[0][1];
    expect(row.author_type).toBe('medium');
    expect(row.handle).toBe(BOARD.medium_persona.slice(0, 24));
    expect(mockBroadcast).toHaveBeenCalledWith('b1', expect.objectContaining({ type: 'POST_CREATED' }));
    expect(mockChannel).toHaveBeenCalledWith('b1', true, BOARD.medium_persona);
    expect(mockChannel.mock.calls.filter((c) => c[1] === false)).toHaveLength(1);
  });

  it('drops a second trigger while the first is running', async () => {
    let release!: (v: string) => void;
    mockCallAgent.mockReturnValueOnce(new Promise((r) => (release = r)));
    const first = runMedium('b1', post());
    await vi.waitFor(() => expect(mockCallAgent).toHaveBeenCalled());
    await runMedium('b1', post('again', true));
    expect(mockCallAgent).toHaveBeenCalledTimes(1);
    release('Whispers.');
    await first;
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });

  it('skips a non-summon trigger within the pacing window', async () => {
    vi.useFakeTimers();
    await runMedium('b1', post());
    vi.advanceTimersByTime(PACING_INTERVAL_MS - 1);
    await runMedium('b1', post());
    expect(mockCallAgent).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await runMedium('b1', post());
    expect(mockCallAgent).toHaveBeenCalledTimes(2);
  });

  it('summon bypasses pacing', async () => {
    await runMedium('b1', post());
    await runMedium('b1', post('summon', true));
    expect(mockCallAgent).toHaveBeenCalledTimes(2);
  });

  it("a post ending with '...' bypasses pacing", async () => {
    await runMedium('b1', post());
    await runMedium('b1', post('and then...'));
    expect(mockCallAgent).toHaveBeenCalledTimes(2);
  });

  it('null response inserts nothing and resets channeling once', async () => {
    mockCallAgent.mockResolvedValue(null);
    await runMedium('b1', post());
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockChannel.mock.calls.filter((c) => c[1] === false)).toHaveLength(1);
  });

  it('thrown agent error inserts nothing and resets channeling once', async () => {
    mockCallAgent.mockRejectedValue(new Error('boom'));
    await runMedium('b1', post());
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockChannel.mock.calls.filter((c) => c[1] === false)).toHaveLength(1);
  });

  it('board fetch failure resets channeling once and releases the lock', async () => {
    setDb(() => {
      throw new Error('db down');
    });
    await runMedium('b1', post());
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockChannel.mock.calls.filter((c) => c[1] === false)).toHaveLength(1);
    setDb(() => BOARD);
    await runMedium('b1', post());
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });
});

describe('triggerMedium', () => {
  it('returns synchronously and never throws', async () => {
    mockCallAgent.mockRejectedValue(new Error('boom'));
    expect(() => triggerMedium('b1', post())).not.toThrow();
    await vi.waitFor(() => expect(mockChannel).toHaveBeenCalledWith('b1', false));
  });
});
