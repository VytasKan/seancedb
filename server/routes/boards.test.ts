import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { initSchema } from '../db/schema.js';
import { makeBoardsRouter } from './boards.js';

const SESSION = { id: 'sess-1', handle: 'Spectral_123', sigil: '👁' };
const VALID = { title: 'Haunted Manor', theme_prompt: 'A manor', medium_persona: 'A weary spirit' };

function makeApp(generateOpening = vi.fn().mockResolvedValue(null)) {
  const db = new Database(':memory:');
  initSchema(db);
  const stubSession: express.RequestHandler = (req, _res, next) => {
    req.session = SESSION;
    next();
  };
  const app = express();
  app.use(express.json());
  app.use('/api', makeBoardsRouter(db, stubSession, generateOpening));
  return { app, db, generateOpening };
}

const count = (db: Database.Database) =>
  (db.prepare('SELECT COUNT(*) AS n FROM boards').get() as { n: number }).n;

describe('POST /api/boards', () => {
  it('commits the board and returns opening_post: null when the Medium throws', async () => {
    const { app, db } = makeApp(vi.fn().mockRejectedValue(new Error('medium down')));
    const res = await request(app).post('/api/boards').send(VALID);
    expect(res.status).toBe(201);
    expect(res.body.opening_post).toBeNull();
    expect(res.body.board.slug).toBe('haunted-manor');
    expect(count(db)).toBe(1);
    const row = db.prepare('SELECT slug FROM boards').get() as { slug: string };
    expect(row.slug).toBe('haunted-manor');
  });

  it('does not call the Medium at creation and returns opening_post: null', async () => {
    const { app, generateOpening } = makeApp();
    const res = await request(app).post('/api/boards').send(VALID);
    expect(res.status).toBe(201);
    expect(res.body.opening_post).toBeNull();
    expect(res.body.board).toMatchObject({ status: 'open', max_participants: 4 });
    expect(res.body.board).not.toHaveProperty('created_by_session');
    expect(generateOpening).not.toHaveBeenCalled();
  });

  it.each([0, 9, 2.5, '4'])('returns 400 for invalid max_participants %j', async (m) => {
    const { app, db } = makeApp();
    const res = await request(app).post('/api/boards').send({ ...VALID, max_participants: m });
    expect(res.status).toBe(400);
    expect(count(db)).toBe(0);
  });

  it('accepts a custom max_participants', async () => {
    const { app } = makeApp();
    const res = await request(app).post('/api/boards').send({ ...VALID, max_participants: 2 });
    expect(res.status).toBe(201);
    expect(res.body.board.max_participants).toBe(2);
  });

  const cases: Array<[string, string, string]> = [
    ['title', '', ''],
    ['title', 'a'.repeat(201), 'long'],
    ['theme_prompt', '', ''],
    ['theme_prompt', 'a'.repeat(201), 'long'],
    ['medium_persona', '', ''],
    ['medium_persona', 'a'.repeat(501), 'long'],
  ];
  it.each(cases)('returns 400 for invalid %s (%s...)', async (field, value) => {
    const { app, db, generateOpening } = makeApp();
    const res = await request(app)
      .post('/api/boards')
      .send({ ...VALID, [field]: value });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(field);
    expect(count(db)).toBe(0);
    expect(generateOpening).not.toHaveBeenCalled();
  });

  it('accepts fields at their maximum lengths', async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post('/api/boards')
      .send({ title: 'a'.repeat(200), theme_prompt: 'b'.repeat(200), medium_persona: 'c'.repeat(500) });
    expect(res.status).toBe(201);
  });
});

describe('GET /api/boards/:slug', () => {
  it('returns 404 when the slug is not found', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/boards/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Board not found' });
  });
});
