import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { initSchema } from '../db/schema.js';
import { resetRateLimit } from '../realtime/rate-limiter.js';

vi.mock('../realtime/broadcast.js', () => ({
  broadcastToBoard: vi.fn(),
}));

import { broadcastToBoard } from '../realtime/broadcast.js';
import { makePostsRouter } from './posts.js';

const SESSION = { id: 'sess-1', handle: 'Spectral_123', sigil: '👁' };

function makeApp(withSession: boolean) {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare(
    'INSERT INTO boards (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at) VALUES (?,?,?,?,?,?,?,?)',
  ).run('board-1', 'haunted', 'Haunted', 'theme', 'persona', 'x', 1, 1);

  db.prepare('INSERT INTO sessions (id, handle, sigil, created_at) VALUES (?,?,?,?)').run(
    SESSION.id, SESSION.handle, SESSION.sigil, 1,
  );
  db.prepare('INSERT INTO board_participants (board_id, session_id, handle, joined_at) VALUES (?,?,?,?)').run(
    'board-1', SESSION.id, SESSION.handle, 1,
  );
  // Stub session middleware (stands in for resolveSession from spec 04)
  const stubSession: express.RequestHandler = (req, _res, next) => {
    if (withSession) req.session = SESSION;
    next();
  };
  const triggerMedium = vi.fn().mockResolvedValue(undefined);

  const app = express();
  app.use(express.json());
  app.use('/api', makePostsRouter(db, stubSession, triggerMedium));
  return { app, db, triggerMedium };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimit(SESSION.id, 'board-1');
});

describe('POST /api/boards/:slug/posts', () => {
  it('returns 401 without a session', async () => {
    const { app, triggerMedium } = makeApp(false);
    const res = await request(app).post('/api/boards/haunted/posts').send({ content: 'hi' });
    expect(res.status).toBe(401);
    expect(triggerMedium).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown slug', async () => {
    const { app } = makeApp(true);
    const res = await request(app).post('/api/boards/nope/posts').send({ content: 'hi' });
    expect(res.status).toBe(404);
  });

  it('returns 400 for empty content', async () => {
    const { app } = makeApp(true);
    const res = await request(app).post('/api/boards/haunted/posts').send({ content: '' });
    expect(res.status).toBe(400);
  });

  it('returns 400 for content over 1000 characters', async () => {
    const { app } = makeApp(true);
    const res = await request(app)
      .post('/api/boards/haunted/posts')
      .send({ content: 'a'.repeat(1001) });
    expect(res.status).toBe(400);
  });

  it('accepts content of exactly 1000 characters', async () => {
    const { app } = makeApp(true);
    const res = await request(app)
      .post('/api/boards/haunted/posts')
      .send({ content: 'a'.repeat(1000) });
    expect(res.status).toBe(201);
  });

  it('returns 429 on the 6th post in 10s and does not call Medium', async () => {
    const { app, triggerMedium } = makeApp(true);
    for (let i = 0; i < 5; i++) {
      const ok = await request(app).post('/api/boards/haunted/posts').send({ content: `m${i}` });
      expect(ok.status).toBe(201);
    }
    expect(triggerMedium).toHaveBeenCalledTimes(5);

    const res = await request(app).post('/api/boards/haunted/posts').send({ content: 'sixth' });
    expect(res.status).toBe(429);
    expect(triggerMedium).toHaveBeenCalledTimes(5);
    expect(broadcastToBoard).toHaveBeenCalledTimes(5);
  });

  it('returns 201, inserts the post, broadcasts, and triggers Medium', async () => {
    const { app, db, triggerMedium } = makeApp(true);
    const res = await request(app).post('/api/boards/haunted/posts').send({ content: 'hello' });

    expect(res.status).toBe(201);
    expect(res.body.post).toMatchObject({
      board_id: 'board-1',
      author_type: 'human',
      handle: SESSION.handle,
      content: 'hello',
    });

    const rows = db.prepare('SELECT * FROM posts').all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: res.body.post.id, content: 'hello' });

    expect(broadcastToBoard).toHaveBeenCalledWith('board-1', {
      type: 'POST_CREATED',
      post: res.body.post,
    });
    expect(triggerMedium).toHaveBeenCalledTimes(1);
    expect(triggerMedium.mock.calls[0][0]).toBe('board-1');
    expect(triggerMedium.mock.calls[0][1]).toMatchObject({ id: res.body.post.id });
  });

  it('still returns 201 when triggerMedium throws', async () => {
    const { app, triggerMedium } = makeApp(true);
    triggerMedium.mockImplementation(() => {
      throw new Error('boom');
    });
    const res = await request(app).post('/api/boards/haunted/posts').send({ content: 'hi' });
    expect(res.status).toBe(201);
  });
});

describe('table rules (spec 05-session-table)', () => {
  it('returns 403 when the session has not joined the table', async () => {
    const { app, db, triggerMedium } = makeApp(true);
    db.prepare('DELETE FROM board_participants').run();
    const res = await request(app).post('/api/boards/haunted/posts').send({ content: 'hi' });
    expect(res.status).toBe(403);
    expect(triggerMedium).not.toHaveBeenCalled();
  });

  it('returns 409 and persists nothing on a closed board', async () => {
    const { app, db, triggerMedium } = makeApp(true);
    db.prepare("UPDATE boards SET status = 'closed', closed_at = 5").run();
    const res = await request(app).post('/api/boards/haunted/posts').send({ content: 'hi' });
    expect(res.status).toBe(409);
    expect((db.prepare('SELECT COUNT(*) AS n FROM posts').get() as { n: number }).n).toBe(0);
    expect(triggerMedium).not.toHaveBeenCalled();
  });
});
