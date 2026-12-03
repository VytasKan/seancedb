import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import type { RequestHandler } from 'express';

vi.mock('../../server/medium/agent.js', () => ({ callAgent: vi.fn() }));
vi.mock('../../server/realtime/broadcast.js', () => ({
  broadcastMediumChanneling: vi.fn(),
  broadcastToBoard: vi.fn(),
}));

import { callAgent } from '../../server/medium/agent.js';
import { broadcastMediumChanneling, broadcastToBoard } from '../../server/realtime/broadcast.js';
import { initSchema, insertBoard, insertPost } from '../../server/db/schema.js';
import type { Board, Post } from '../../server/db/schema.js';
import {
  __resetMediumStateForTests,
  configureMedium,
  runMedium,
  triggerMedium,
} from '../../server/medium/orchestrator.js';
import { makeBoardsRouter } from '../../server/routes/boards.js';

const mockCallAgent = vi.mocked(callAgent);
const mockChannel = vi.mocked(broadcastMediumChanneling);
const mockBroadcast = vi.mocked(broadcastToBoard);

const BOARD_ID = 'board-1';
const PERSONA = 'The Lantern Keeper of the Drowned Orchard Road';

let db: Database.Database;

function humanPost(content: string, id = 'h1'): Post {
  return { id, board_id: BOARD_ID, author_type: 'human', handle: 'WanderingShade', content, created_at: 1 };
}

function mediumRows(): Post[] {
  return db
    .prepare("SELECT * FROM posts WHERE board_id = ? AND author_type = 'medium'")
    .all(BOARD_ID) as Post[];
}

function channelingOffCalls() {
  return mockChannel.mock.calls.filter((c) => c[0] === BOARD_ID && c[1] === false);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  __resetMediumStateForTests();
  db = new Database(':memory:');
  initSchema(db);
  insertBoard(db, {
    id: BOARD_ID,
    slug: 'fog-hall',
    title: 'Fog Hall',
    theme_prompt: 'fog and lanterns',
    medium_persona: PERSONA,
    created_by: 'WanderingShade',
    created_at: 1,
    last_activity_at: 1,
  });
  insertPost(db, humanPost('The door creaked open.'));
  configureMedium(db);
});

afterEach(() => {
  db.close();
  __resetMediumStateForTests();
  vi.restoreAllMocks();
});

describe('Medium trigger flow (integration)', () => {
  // **Validates: Requirements 1.1, 3.4, 4.1**
  it('valid agent text: broadcasts POST_CREATED and persists a medium row', async () => {
    mockCallAgent.mockResolvedValue('A cold draft stirs the candles.');
    await runMedium(BOARD_ID, humanPost('Is anyone there?', 'h2'));

    const rows = mediumRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].author_type).toBe('medium');
    expect(rows[0].content).toBe('A cold draft stirs the candles.');
    expect(rows[0].handle).toBe(PERSONA.slice(0, 24));
    expect(rows[0].handle.length).toBeLessThanOrEqual(24);

    expect(mockBroadcast).toHaveBeenCalledWith(
      BOARD_ID,
      expect.objectContaining({
        type: 'POST_CREATED',
        post: expect.objectContaining({ id: rows[0].id, author_type: 'medium' }),
      }),
    );
    expect(mockChannel).toHaveBeenCalledWith(BOARD_ID, true, PERSONA);
    expect(channelingOffCalls()).toHaveLength(1);
  });

  // **Validates: Requirements 4.2, 5.1**
  it('agent timeout (null): no insert, channeling reset', async () => {
    mockCallAgent.mockResolvedValue(null);
    await runMedium(BOARD_ID, humanPost('Hello?', 'h2'));

    expect(mediumRows()).toHaveLength(0);
    expect(mockBroadcast).not.toHaveBeenCalled();
    expect(mockChannel).toHaveBeenCalledWith(BOARD_ID, false);
    expect(channelingOffCalls()).toHaveLength(1);
  });

  // **Validates: Requirements 1.3**
  it('two simultaneous triggers on one board produce a single agent call', async () => {
    let release!: (v: string) => void;
    mockCallAgent.mockReturnValueOnce(new Promise<string>((r) => (release = r)));

    triggerMedium(BOARD_ID, humanPost('first', 'h2'));
    await vi.waitFor(() => expect(mockCallAgent).toHaveBeenCalledTimes(1));
    triggerMedium(BOARD_ID, { ...humanPost('second', 'h3'), summon: true });
    await new Promise((r) => setImmediate(r));
    expect(mockCallAgent).toHaveBeenCalledTimes(1);

    release('One voice answers.');
    await vi.waitFor(() => expect(mediumRows()).toHaveLength(1));
    expect(mockCallAgent).toHaveBeenCalledTimes(1);
  });

  // **Validates: Requirements 1.2, 1.3**
  it("a post ending with '...' bypasses the 30s pacing guard", async () => {
    mockCallAgent.mockResolvedValue('The shadows lengthen.');
    await runMedium(BOARD_ID, humanPost('first', 'h2'));
    expect(mockCallAgent).toHaveBeenCalledTimes(1);

    // Control: an ordinary post inside the window is skipped.
    await runMedium(BOARD_ID, humanPost('ordinary follow-up', 'h3'));
    expect(mockCallAgent).toHaveBeenCalledTimes(1);

    // Trailing ellipsis bypasses pacing.
    await runMedium(BOARD_ID, humanPost('and then...', 'h4'));
    expect(mockCallAgent).toHaveBeenCalledTimes(2);
    expect(mediumRows()).toHaveLength(2);
  });
});

describe('Board creation opening-post failure (integration)', () => {
  const session: RequestHandler = (req, _res, next) => {
    req.session = { id: 's1', handle: 'WanderingShade', sigil: '☽' };
    next();
  };

  // **Validates: Requirements 5.3**
  // Gap: the real `generateOpeningPost` (server/medium/opening-post.ts) is a
  // placeholder returning null and does not call the agent/orchestrator, so the
  // only real seam is the injectable `generateOpening` parameter of
  // makeBoardsRouter. A throwing generator stands in for an agent failure.
  it('returns 201 with opening_post: null when the generator throws', async () => {
    const app = express();
    app.use(express.json());
    const throwing = async (_b: Board): Promise<Post | null> => {
      throw new Error('agent exploded');
    };
    app.use('/api', makeBoardsRouter(db, session, throwing));

    const res = await request(app)
      .post('/api/boards')
      .send({ title: 'Candle Room', theme_prompt: 'wax and silence', medium_persona: 'A patient spirit' });

    expect(res.status).toBe(201);
    expect(res.body.opening_post).toBeNull();
    expect(res.body.board.title).toBe('Candle Room');
  });
});
