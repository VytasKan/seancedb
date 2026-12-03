/**
 * Integration tests for real-time posting (spec 02).
 * Real in-memory SQLite, real broadcast registry, real rate limiter, real
 * WebSocket server. Only the Medium trigger and session lookup are stubbed.
 *
 * Validates: Requirements 0.2, 1.1, 1.2, 1.5, 2.1, 2.2
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'http';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { WebSocket } from 'ws';
import { initSchema } from '../../server/db/schema.js';
import { resetRateLimit } from '../../server/realtime/rate-limiter.js';

// Wrap the real broadcast functions in spies so behaviour stays real.
vi.mock('../../server/realtime/broadcast.js', async () => {
  const actual = await vi.importActual<typeof import('../../server/realtime/broadcast.js')>(
    '../../server/realtime/broadcast.js',
  );
  return {
    ...actual,
    broadcastToBoard: vi.fn(actual.broadcastToBoard),
    registerSocket: vi.fn(actual.registerSocket),
    unregisterSocket: vi.fn(actual.unregisterSocket),
  };
});

vi.mock('../../server/lib/session-middleware.js', () => ({
  resolveSessionFromIncomingMessage: vi.fn(),
}));

import {
  broadcastToBoard,
  registerSocket,
  unregisterSocket,
  _resetForTests,
} from '../../server/realtime/broadcast.js';
import { resolveSessionFromIncomingMessage } from '../../server/lib/session-middleware.js';
import { makePostsRouter } from '../../server/routes/posts.js';
import { mountWebSocketServer } from '../../server/realtime/ws-server.js';

const BOARD_ID = 'board-int-1';
const SLUG = 'haunted';
const SESSION_A = { id: 'sess-a', handle: 'Specter_A', sigil: '👁', created_at: 1 };
const SESSION_B = { id: 'sess-b', handle: 'Specter_B', sigil: '🕯', created_at: 1 };

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare(
    'INSERT INTO boards (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at) VALUES (?,?,?,?,?,?,?,?)',
  ).run(BOARD_ID, SLUG, 'Haunted', 'theme', 'persona', 'x', 1, 1);
  db.prepare('INSERT INTO sessions (id, handle, sigil, created_at) VALUES (?,?,?,?)').run(
    SESSION_A.id, SESSION_A.handle, SESSION_A.sigil, 1,
  );
  db.prepare('INSERT INTO board_participants (board_id, session_id, handle, joined_at) VALUES (?,?,?,?)').run(
    BOARD_ID, SESSION_A.id, SESSION_A.handle, 1,
  );
  return db;
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetForTests();
  resetRateLimit(SESSION_A.id, BOARD_ID);
});

describe('post flow (HTTP route + SQLite + broadcast)', () => {
  function makePostApp() {
    const db = makeDb();
    const stubSession: express.RequestHandler = (req, _res, next) => {
      req.session = SESSION_A;
      next();
    };
    const triggerMedium = vi.fn().mockResolvedValue(undefined);
    const app = express();
    app.use(express.json());
    app.use('/api', makePostsRouter(db, stubSession, triggerMedium));
    return { app, db, triggerMedium };
  }

  it('persists the post, broadcasts once, and updates boards.last_activity_at', async () => {
    const { app, db } = makePostApp();

    const res = await request(app).post(`/api/boards/${SLUG}/posts`).send({ content: 'hello' });
    expect(res.status).toBe(201);

    const row = db.prepare('SELECT * FROM posts WHERE board_id = ?').all(BOARD_ID) as Array<{
      content: string;
      handle: string;
    }>;
    expect(row).toHaveLength(1);
    expect(row[0].content).toBe('hello');
    expect(row[0].handle).toBe(SESSION_A.handle);

    expect(broadcastToBoard).toHaveBeenCalledTimes(1);
    expect(broadcastToBoard).toHaveBeenCalledWith(
      BOARD_ID,
      expect.objectContaining({ type: 'POST_CREATED', post: expect.objectContaining({ content: 'hello' }) }),
    );

    const board = db.prepare('SELECT last_activity_at FROM boards WHERE id = ?').get(BOARD_ID) as {
      last_activity_at: number;
    };
    expect(board.last_activity_at).toBe(res.body.post.created_at);
    expect(board.last_activity_at).toBeGreaterThan(1);
  });

  it('allows 5 posts, rejects the 6th with 429, and does not call the Medium', async () => {
    const { app, triggerMedium } = makePostApp();

    for (let i = 0; i < 5; i++) {
      const ok = await request(app).post(`/api/boards/${SLUG}/posts`).send({ content: `m${i}` });
      expect(ok.status).toBe(201);
    }
    expect(triggerMedium).toHaveBeenCalledTimes(5);

    const res = await request(app).post(`/api/boards/${SLUG}/posts`).send({ content: 'sixth' });
    expect(res.status).toBe(429);
    expect(triggerMedium).toHaveBeenCalledTimes(5);
    expect(broadcastToBoard).toHaveBeenCalledTimes(5);
  });
});

describe('WebSocket connect / disconnect', () => {
  let server: http.Server;
  let port: number;
  const clients: WebSocket[] = [];

  beforeEach(async () => {
    const db = makeDb();
    server = http.createServer();
    mountWebSocketServer(server, db);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as { port: number }).port;
  });

  afterEach(async () => {
    for (const c of clients) c.terminate();
    clients.length = 0;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  /** Opens a client that records every parsed message from the moment it is created. */
  function connect(session: typeof SESSION_A) {
    vi.mocked(resolveSessionFromIncomingMessage).mockResolvedValueOnce(session as never);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?boardSlug=${SLUG}`);
    clients.push(ws);
    const messages: Array<{ type: string; handles?: string[] }> = [];
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())));
    const opened = new Promise<void>((resolve) => ws.on('open', () => resolve()));
    return { ws, messages, opened };
  }

  async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
    const start = Date.now();
    while (!cond()) {
      if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  it('registers the socket and emits PRESENCE_UPDATE with the session handle', async () => {
    const a = connect(SESSION_A);
    await a.opened;
    await waitFor(() => a.messages.some((m) => m.type === 'PRESENCE_UPDATE'));

    expect(registerSocket).toHaveBeenCalledTimes(1);
    expect(vi.mocked(registerSocket).mock.calls[0][0]).toBe(BOARD_ID);
    expect(vi.mocked(registerSocket).mock.calls[0][2]).toMatchObject({ handle: SESSION_A.handle });

    const presence = a.messages.find((m) => m.type === 'PRESENCE_UPDATE')!;
    expect(presence.handles).toEqual([SESSION_A.handle]);
  });

  it('removes the socket on disconnect and emits an updated PRESENCE_UPDATE', async () => {
    const a = connect(SESSION_A);
    const b = connect(SESSION_B);
    await Promise.all([a.opened, b.opened]);
    await waitFor(() =>
      a.messages.some(
        (m) => m.type === 'PRESENCE_UPDATE' && m.handles?.length === 2,
      ),
    );

    const before = a.messages.length;
    b.ws.close();

    await waitFor(() => a.messages.length > before);
    expect(unregisterSocket).toHaveBeenCalled();

    const last = a.messages[a.messages.length - 1];
    expect(last.type).toBe('PRESENCE_UPDATE');
    expect(last.handles).toEqual([SESSION_A.handle]);
  });
});
