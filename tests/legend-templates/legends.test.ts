import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import fc from 'fast-check';

vi.mock('../../server/realtime/broadcast.js', () => ({
  broadcastToBoard: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
}));

import { initSchema, insertBoard, joinBoard, closeBoard, listBoardsForScope } from '../../server/db/schema.js';
import { LEGENDS } from '../../server/db/legends.js';
import { makeBoardsRouter } from '../../server/routes/boards.js';
import { makeLegendsRouter } from '../../server/routes/legends.js';
import { resetJoinCodeLimit } from '../../server/realtime/rate-limiter.js';

type Sess = { id: string; handle: string; sigil: string };
const HOST: Sess = { id: 's-host', handle: 'Host', sigil: '🕯' };
const GUEST: Sess = { id: 's-guest', handle: 'Guest', sigil: '👁' };
const THIRD: Sess = { id: 's-third', handle: 'Third', sigil: '🌙' };
const ALL: Record<string, Sess> = { host: HOST, guest: GUEST, third: THIRD };

function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);
  for (const s of [HOST, GUEST, THIRD]) {
    db.prepare('INSERT INTO sessions (id, handle, sigil, created_at) VALUES (?,?,?,?)').run(s.id, s.handle, s.sigil, 1);
  }
  const pick: express.RequestHandler = (req, res, next) => {
    const who = req.header('x-as');
    if (who === 'none') return void res.status(401).json({ error: 'Unauthorized' });
    req.session = ALL[who ?? 'host'];
    next();
  };
  const optional: express.RequestHandler = (req, _res, next) => {
    const who = req.header('x-as');
    if (who && who !== 'none') req.session = ALL[who];
    next();
  };
  const opening = vi.fn().mockResolvedValue(null);
  const app = express();
  app.use(express.json());
  app.use('/api', makeBoardsRouter(db, pick, opening, vi.fn(), optional));
  app.use('/api', makeLegendsRouter(db, pick, opening));
  return { app, db, opening };
}

beforeEach(() => {
  for (const id of Object.keys(ALL)) resetJoinCodeLimit(ALL[id].id);
});

describe('Legends catalogue', () => {
  it('lists key, title and blurb only, never the persona', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/legends');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(LEGENDS.length);
    for (const l of res.body) expect(Object.keys(l).sort()).toEqual(['blurb', 'key', 'title']);
  });

  it('keeps every persona and theme inside the Medium rules', () => {
    const banned = /\b(ai|a\.i\.|bot|model|program|software|seancedb|kiro|browser|chatbot|language model)\b/i;
    for (const l of LEGENDS) {
      expect(`${l.title} ${l.theme_prompt} ${l.medium_persona}`).not.toMatch(banned);
      expect(l.codeWord).toMatch(/^[A-Z]{3,12}$/);
    }
    expect(new Set(LEGENDS.map((l) => l.key)).size).toBe(LEGENDS.length);
  });
});

describe('POST /legends/:key/start', () => {
  it('creates a private, seated, in_progress board and triggers the opening once', async () => {
    const { app, db, opening } = makeApp();
    const res = await request(app).post('/api/legends/lantern-house/start');
    expect(res.status).toBe(201);
    expect(res.body.board).toMatchObject({
      title: 'The Lantern House', status: 'in_progress', visibility: 'private', participant_count: 1,
    });
    expect(res.body.join_code).toMatch(/^LANTERN-[2-9]{4}$/);
    expect(JSON.stringify(res.body.board)).not.toContain(HOST.id);
    expect(res.body.board).not.toHaveProperty('join_code');
    expect(db.prepare('SELECT COUNT(*) n FROM board_participants').get()).toEqual({ n: 1 });
    expect(opening).toHaveBeenCalledTimes(1);
  });

  it('gives two starts distinct boards, slugs and codes', async () => {
    const { app, db } = makeApp();
    const a = await request(app).post('/api/legends/asylum-hallway/start');
    const b = await request(app).post('/api/legends/asylum-hallway/start').set('x-as', 'guest');
    expect(a.body.board.id).not.toBe(b.body.board.id);
    expect(a.body.board.slug).not.toBe(b.body.board.slug);
    expect(a.body.join_code).not.toBe(b.body.join_code);
    expect(db.prepare('SELECT COUNT(*) n FROM boards').get()).toEqual({ n: 2 });
  });

  it('returns 404 for an unknown key and 401 without a session', async () => {
    const { app } = makeApp();
    expect((await request(app).post('/api/legends/nope/start')).status).toBe(404);
    expect((await request(app).post('/api/legends/lantern-house/start').set('x-as', 'none')).status).toBe(401);
  });

  it('succeeds when the opening throws', async () => {
    const { app, opening } = makeApp();
    opening.mockImplementation(() => {
      throw new Error('boom');
    });
    expect((await request(app).post('/api/legends/neon-glitch/start')).status).toBe(201);
  });
});

describe('join codes', () => {
  async function start() {
    const ctx = makeApp();
    const res = await request(ctx.app).post('/api/legends/lantern-house/start');
    return { ...ctx, code: res.body.join_code as string, slug: res.body.board.slug as string };
  }

  it('lets a guest join with a code, case and spacing ignored, and does not reopen the séance', async () => {
    const { app, code, slug, opening } = await start();
    const res = await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code: ` ${code.toLowerCase()} ` });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ slug });
    expect(opening).toHaveBeenCalledTimes(1);
    const again = await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code });
    expect(again.status).toBe(200);
  });

  it('returns 404 for unknown or malformed codes and 409 when full', async () => {
    const { app, db, code } = await start();
    db.prepare('UPDATE boards SET max_participants = 1').run();
    expect((await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code: 'LANTERN-2222' })).status).toBe(404);
    expect((await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code: 5 })).status).toBe(404);
    expect((await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code })).status).toBe(409);
  });

  it('answers a closed table with the same 404 unless the caller sat there', async () => {
    const { app, db, code, slug } = await start();
    closeBoard(db, (db.prepare('SELECT id FROM boards').get() as { id: string }).id, 5);
    const stranger = await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code });
    const unknown = await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code: 'LANTERN-2222' });
    expect(stranger.status).toBe(404);
    expect(stranger.body).toEqual(unknown.body);
    expect((await request(app).post('/api/boards/join-code').send({ code })).body).toEqual({ slug });
  });

  it('rate limits guessing to 10 per minute per session', async () => {
    const { app } = makeApp();
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code: 'LANTERN-2222' })).status;
    }
    expect(last).toBe(429);
  });

  it('shows the code only to the host and seated players', async () => {
    const { app, code, slug } = await start();
    const list = await request(app).get('/api/boards?scope=mine');
    expect(JSON.stringify(list.body)).not.toContain(code);
    expect(JSON.stringify((await request(app).get(`/api/boards/${slug}`)).body)).not.toContain(code);
    expect((await request(app).get(`/api/boards/${slug}/me`)).body.join_code).toBe(code);
    expect((await request(app).get(`/api/boards/${slug}/me`).set('x-as', 'guest')).body.join_code).toBeNull();
    await request(app).post(`/api/boards/${slug}/join`).set('x-as', 'guest');
    expect((await request(app).get(`/api/boards/${slug}/me`).set('x-as', 'guest')).body.join_code).toBe(code);
  });

  it('gives custom boards a SEANCE code and rejects a bad visibility', async () => {
    const { app } = makeApp();
    const ok = await request(app).post('/api/boards').send({ title: 'x', theme_prompt: 'y', medium_persona: 'z' });
    expect(ok.body.join_code).toMatch(/^SEANCE-[2-9]{4}$/);
    expect(ok.body.board.visibility).toBe('private');
    const bad = await request(app).post('/api/boards').send({ title: 'x', theme_prompt: 'y', medium_persona: 'z', visibility: 'world' });
    expect(bad.status).toBe(400);
  });
});

describe('PATCH /boards/:slug visibility', () => {
  it('lets only the host change it, and not once closed', async () => {
    const { app, db } = makeApp();
    const { body } = await request(app).post('/api/legends/lantern-house/start');
    const url = `/api/boards/${body.board.slug}`;
    expect((await request(app).patch(url).set('x-as', 'guest').send({ visibility: 'public' })).status).toBe(403);
    expect((await request(app).patch(url).send({ visibility: 'x' })).status).toBe(400);
    expect((await request(app).patch(url).send({ visibility: 'public' })).status).toBe(200);
    expect((await request(app).get('/api/boards?scope=public')).body).toHaveLength(1);
    closeBoard(db, body.board.id, 9);
    expect((await request(app).patch(url).send({ visibility: 'private' })).status).toBe(409);
  });
});

describe('GET /boards scopes', () => {
  it('splits mine, public and archived, and never returns everything', async () => {
    const { app, db } = makeApp();
    const mine = await request(app).post('/api/legends/lantern-house/start');
    await request(app).post('/api/legends/neon-glitch/start').set('x-as', 'guest');
    const old = (await request(app).post('/api/legends/asylum-hallway/start')).body.board;
    await request(app).patch(`/api/boards/${mine.body.board.slug}`).send({ visibility: 'public' });
    closeBoard(db, old.id, 9);

    const titles = async (q: string, as?: string) => {
      const r = await request(app).get(`/api/boards${q}`).set('x-as', as ?? 'host');
      return (r.body as { title: string }[]).map((b) => b.title);
    };
    expect(await titles('?scope=mine')).toEqual(['The Lantern House']);
    expect(await titles('?scope=archived')).toEqual(['The Abandoned Asylum']);
    expect(await titles('?scope=public', 'guest')).toEqual(['The Lantern House']);
    expect(await titles('', 'guest')).toEqual(['The Lantern House']); // no scope means public
    expect((await request(app).get('/api/boards?scope=all')).status).toBe(400);
    expect((await request(app).get('/api/boards?scope=mine')).status).toBe(401);
    expect((await request(app).get('/api/boards?scope=public')).status).toBe(200);
  });

  it('never lists closed or full boards as public (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ closed: fc.boolean(), seats: fc.integer({ min: 1, max: 3 }), joins: fc.integer({ min: 0, max: 3 }) }), { maxLength: 8 }),
        (specs) => {
          const db = new Database(':memory:');
          initSchema(db);
          const people = [HOST, GUEST, THIRD];
          for (const p of people) db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(p.id, p.handle, p.sigil, 1);
          specs.forEach((sp, i) => {
            insertBoard(db, {
              id: `b${i}`, slug: `s${i}`, title: 't', theme_prompt: 't', medium_persona: 'p', created_by: 'h',
              created_at: 1, last_activity_at: 1, max_participants: sp.seats, visibility: 'public', join_code: `X-${i}`,
            });
            people.slice(0, sp.joins).forEach((p) => joinBoard(db, `b${i}`, p, 2));
            if (sp.closed) closeBoard(db, `b${i}`, 3);
          });
          for (const b of listBoardsForScope(db, 'public', null)) {
            expect(b.status).not.toBe('closed');
            expect(b.participant_count).toBeLessThan(b.max_participants);
          }
        },
      ),
    );
  });
});

describe('scope=mine host info (spec 06 Req 7.3)', () => {
  it('gives the Join Code to the Host only, and never in other scopes', async () => {
    const { app } = makeApp();
    const { body } = await request(app).post('/api/legends/lantern-house/start');
    await request(app).post('/api/boards/join-code').set('x-as', 'guest').send({ code: body.join_code });
    const host = (await request(app).get('/api/boards?scope=mine').set('x-as', 'host')).body[0];
    expect(host).toMatchObject({ is_host: true, join_code: body.join_code, participant_count: 2, max_participants: 4 });
    const guest = (await request(app).get('/api/boards?scope=mine').set('x-as', 'guest')).body[0];
    expect(guest.is_host).toBe(false);
    expect(guest.join_code).toBeNull();
    await request(app).patch(`/api/boards/${body.board.slug}`).send({ visibility: 'public' });
    const pub = (await request(app).get('/api/boards?scope=public')).body[0];
    expect(pub).not.toHaveProperty('join_code');
    expect(pub).not.toHaveProperty('is_host');
  });
});

describe('migration', () => {
  it('adds visibility and join_code to an old-shape boards table without losing rows', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE boards (id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
      theme_prompt TEXT NOT NULL, medium_persona TEXT NOT NULL, created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL, last_activity_at INTEGER NOT NULL)`);
    db.prepare("INSERT INTO boards VALUES ('a','a','A','t','p','h',1,1)").run();
    initSchema(db);
    initSchema(db);
    expect(db.prepare('SELECT title, visibility, join_code FROM boards').get()).toEqual({
      title: 'A', visibility: 'private', join_code: null,
    });
    db.prepare("INSERT INTO boards (id,slug,title,theme_prompt,medium_persona,created_by,created_at,last_activity_at) VALUES ('b','b','B','t','p','h',1,1)").run();
    expect(db.prepare('SELECT COUNT(*) n FROM boards').get()).toEqual({ n: 2 });
  });
});
