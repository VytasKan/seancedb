import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import fc from 'fast-check';

vi.mock('../../server/realtime/broadcast.js', () => ({
  broadcastToBoard: vi.fn(),
  broadcastMediumChanneling: vi.fn(),
}));
import { broadcastToBoard } from '../../server/realtime/broadcast.js';
import { initSchema, insertBoard, joinBoard, closeBoard } from '../../server/db/schema.js';
import { makeBoardsRouter } from '../../server/routes/boards.js';

type Sess = { id: string; handle: string; sigil: string };
const CREATOR: Sess = { id: 's-creator', handle: 'Creator', sigil: '🕯' };
const GUEST: Sess = { id: 's-guest', handle: 'Guest', sigil: '👁' };

function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);
  for (const s of [CREATOR, GUEST]) {
    db.prepare('INSERT INTO sessions (id, handle, sigil, created_at) VALUES (?,?,?,?)').run(s.id, s.handle, s.sigil, 1);
  }
  const as = (s: Sess): express.RequestHandler => (req, _res, next) => {
    req.session = s;
    next();
  };
  const opening = vi.fn().mockResolvedValue(null);
  const epilogue = vi.fn();
  // The test picks the caller with the x-as header.
  const pick: express.RequestHandler = (req, res, next) =>
    as(req.header('x-as') === 'guest' ? GUEST : CREATOR)(req, res, next);
  const app = express();
  app.use(express.json());
  app.use('/api', makeBoardsRouter(db, pick, opening, epilogue));
  return { app, db, opening, epilogue };
}

const mk = (db: Database.Database, over: Partial<Parameters<typeof insertBoard>[1]> = {}) =>
  insertBoard(db, {
    id: 'b1', slug: 'table', title: 'T', theme_prompt: 't', medium_persona: 'p',
    created_by: CREATOR.handle, created_by_session: CREATOR.id, created_at: 1, last_activity_at: 1, ...over,
  });

beforeEach(() => vi.clearAllMocks());

describe('schema migration', () => {
  it('adds columns to an old-shape boards table and keeps rows', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE boards (id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
      theme_prompt TEXT NOT NULL, medium_persona TEXT NOT NULL, created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL, last_activity_at INTEGER NOT NULL);
      INSERT INTO boards VALUES ('old','old','Old','t','p','x',1,1);`);
    initSchema(db);
    initSchema(db); // idempotent
    expect(db.prepare("SELECT status, max_participants, closed_at FROM boards WHERE id='old'").get()).toEqual({
      status: 'open', max_participants: 4, closed_at: null,
    });
  });
});

describe('POST /boards/:slug/join', () => {
  it('first join flips to in_progress, triggers the opening once, and is idempotent', async () => {
    const { app, db, opening } = makeApp();
    mk(db);
    const res = await request(app).post('/api/boards/table/join');
    expect(res.status).toBe(200);
    expect(res.body.board).toMatchObject({ status: 'in_progress', participant_count: 1 });
    expect(opening).toHaveBeenCalledTimes(1);
    expect(broadcastToBoard).toHaveBeenCalledWith('b1', expect.objectContaining({ type: 'PARTICIPANT_JOINED' }));

    await request(app).post('/api/boards/table/join'); // same session again
    await request(app).post('/api/boards/table/join').set('x-as', 'guest'); // second person
    expect(opening).toHaveBeenCalledTimes(1);
    expect(db.prepare('SELECT COUNT(*) n FROM board_participants').get()).toEqual({ n: 2 });
  });

  it('returns 409 when full, 409 when closed, 404 when unknown', async () => {
    const { app, db } = makeApp();
    mk(db, { max_participants: 1 });
    await request(app).post('/api/boards/table/join');
    const full = await request(app).post('/api/boards/table/join').set('x-as', 'guest');
    expect(full.status).toBe(409);
    expect(full.body.error).toBe('Table is full');

    closeBoard(db, 'b1', 5);
    const closed = await request(app).post('/api/boards/table/join').set('x-as', 'guest');
    expect(closed.status).toBe(409);
    expect(closed.body.error).toBe('Table is closed');

    expect((await request(app).post('/api/boards/nope/join')).status).toBe(404);
  });

  it('never seats more than max_participants for any join sequence', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 8 }), fc.array(fc.integer({ min: 0, max: 11 }), { maxLength: 40 }), (max, ids) => {
        const db = new Database(':memory:');
        initSchema(db);
        for (let i = 0; i < 12; i++) {
          db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(`s${i}`, `h${i}`, 'x', 1);
        }
        mk(db, { max_participants: max });
        for (const i of ids) joinBoard(db, 'b1', { id: `s${i}`, handle: `h${i}` }, 2);
        const { n } = db.prepare('SELECT COUNT(*) n FROM board_participants').get() as { n: number };
        return n <= max;
      }),
    );
  });
});

describe('POST /boards/:slug/close', () => {
  it('lets only the creator close; closes before requesting the epilogue', async () => {
    const { app, db, epilogue } = makeApp();
    mk(db);
    const denied = await request(app).post('/api/boards/table/close').set('x-as', 'guest');
    expect(denied.status).toBe(403);
    expect(epilogue).not.toHaveBeenCalled();

    epilogue.mockImplementation(() => {
      const row = db.prepare('SELECT status FROM boards WHERE id = ?').get('b1') as { status: string };
      expect(row.status).toBe('closed');
    });
    const ok = await request(app).post('/api/boards/table/close');
    expect(ok.status).toBe(202);
    expect(epilogue).toHaveBeenCalledWith('b1');
    expect(broadcastToBoard).toHaveBeenCalledWith('b1', { type: 'BOARD_CLOSED' });

    const again = await request(app).post('/api/boards/table/close');
    expect(again.status).toBe(409);
    expect(epilogue).toHaveBeenCalledTimes(1);
  });

  it('stays closed when the epilogue request throws', async () => {
    const { app, db, epilogue } = makeApp();
    mk(db);
    epilogue.mockImplementation(() => {
      throw new Error('down');
    });
    expect((await request(app).post('/api/boards/table/close')).status).toBe(202);
    expect(db.prepare('SELECT status FROM boards').get()).toEqual({ status: 'closed' });
  });

  it('authorises by session id even if another session shares the creator handle', async () => {
    const { app, db } = makeApp();
    mk(db, { created_by: GUEST.handle }); // handle matches guest, session id is creator's
    expect((await request(app).post('/api/boards/table/close').set('x-as', 'guest')).status).toBe(403);
  });
});

describe('GET /boards', () => {
  it('includes status, max_participants and participant_count', async () => {
    const { app, db } = makeApp();
    mk(db, { visibility: 'public' });
    joinBoard(db, 'b1', GUEST, 2);
    const res = await request(app).get('/api/boards?scope=public');
    expect(res.body[0]).toMatchObject({ status: 'in_progress', max_participants: 4, participant_count: 1 });
  });
});

describe('viewer role and secrecy', () => {
  it('never exposes created_by_session and reports the viewer role', async () => {
    const { app, db } = makeApp();
    mk(db);
    const detail = await request(app).get('/api/boards/table');
    expect(JSON.stringify(detail.body)).not.toContain(CREATOR.id);
    const created = await request(app).post('/api/boards').send({ title: 'x', theme_prompt: 'y', medium_persona: 'z' });
    expect(JSON.stringify(created.body)).not.toContain(CREATOR.id);

    expect((await request(app).get('/api/boards/table/me')).body).toMatchObject({ is_participant: false, is_creator: true });
    await request(app).post('/api/boards/table/join').set('x-as', 'guest');
    expect((await request(app).get('/api/boards/table/me').set('x-as', 'guest')).body).toMatchObject({
      is_participant: true, is_creator: false,
    });
  });
});
