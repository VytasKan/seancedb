import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import Database from 'better-sqlite3';
import { initSchema } from '../db/schema.js';
import { makeSessionsRouter } from './sessions.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api', makeSessionsRouter(db));

  return { app, db };
}

/** Extract the value of the seance_session cookie from a Set-Cookie header. */
function extractSessionCookie(setCookie: string | string[] | undefined): string | null {
  const headers = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const header of headers) {
    const match = /seance_session=([^;]+)/.exec(header);
    if (match) return match[1];
  }
  return null;
}

// ---------------------------------------------------------------------------
// POST /api/sessions
// ---------------------------------------------------------------------------

describe('POST /api/sessions', () => {
  it('returns 201 with { id, handle, sigil } and sets the seance_session cookie', async () => {
    const { app } = makeApp();

    const res = await request(app).post('/api/sessions');

    expect(res.status).toBe(201);
    expect(typeof res.body.id).toBe('string');
    expect(res.body.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(typeof res.body.handle).toBe('string');
    expect(res.body.handle.length).toBeGreaterThan(0);
    expect(typeof res.body.sigil).toBe('string');
    expect(res.body.sigil.length).toBeGreaterThan(0);

    const cookie = extractSessionCookie(res.headers['set-cookie']);
    expect(cookie).not.toBeNull();
    expect(cookie).toBe(res.body.id);
  });

  it('sets the seance_session cookie with HttpOnly flag', async () => {
    const { app } = makeApp();

    const res = await request(app).post('/api/sessions');

    const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
    const raw = Array.isArray(setCookie) ? setCookie.join(';') : (setCookie ?? '');
    expect(raw.toLowerCase()).toContain('httponly');
  });

  it('sets the seance_session cookie with SameSite=Strict', async () => {
    const { app } = makeApp();

    const res = await request(app).post('/api/sessions');

    const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
    const raw = Array.isArray(setCookie) ? setCookie.join(';') : (setCookie ?? '');
    expect(raw.toLowerCase()).toContain('samesite=strict');
  });
});

// ---------------------------------------------------------------------------
// GET /api/sessions/me
// ---------------------------------------------------------------------------

describe('GET /api/sessions/me', () => {
  it('returns 200 with the session when a valid cookie is present', async () => {
    const { app } = makeApp();

    // Mint a session first
    const mintRes = await request(app).post('/api/sessions');
    const { id, handle, sigil } = mintRes.body as { id: string; handle: string; sigil: string };
    const cookie = extractSessionCookie(mintRes.headers['set-cookie']);

    const res = await request(app)
      .get('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id, handle, sigil });
  });

  it('returns 200 when a valid token is supplied via the X-Session-Token header', async () => {
    const { app } = makeApp();

    const mintRes = await request(app).post('/api/sessions');
    const { id } = mintRes.body as { id: string };

    const res = await request(app)
      .get('/api/sessions/me')
      .set('X-Session-Token', id);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(id);
  });

  it('returns 401 when no token is provided', async () => {
    const { app } = makeApp();

    const res = await request(app).get('/api/sessions/me');

    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('error');
  });

  it('returns 401 for an unknown/invalid token', async () => {
    const { app } = makeApp();

    const res = await request(app)
      .get('/api/sessions/me')
      .set('Cookie', 'seance_session=not-a-real-session-id');

    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('error');
  });
});

// ---------------------------------------------------------------------------
// PATCH /api/sessions/me
// ---------------------------------------------------------------------------

describe('PATCH /api/sessions/me', () => {
  /** Mint a session and return { app, cookie, id }. */
  async function mintSession() {
    const { app, db } = makeApp();
    const mintRes = await request(app).post('/api/sessions');
    const { id } = mintRes.body as { id: string };
    const cookie = extractSessionCookie(mintRes.headers['set-cookie'])!;
    return { app, db, id, cookie };
  }

  it('returns 200 with the updated handle when a valid handle is provided', async () => {
    const { app, id, cookie } = await mintSession();

    const res = await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: 'Specter_777' });

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(id);
    expect(res.body.handle).toBe('Specter_777');
    expect(typeof res.body.sigil).toBe('string');
  });

  it('the updated handle is visible in a subsequent GET', async () => {
    const { app, cookie } = await mintSession();

    await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: 'Wraith_Updated' });

    const getRes = await request(app)
      .get('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`);

    expect(getRes.body.handle).toBe('Wraith_Updated');
  });

  it('returns 400 for an empty handle', async () => {
    const { app, cookie } = await mintSession();

    const res = await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: '' });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('returns 400 for a handle with only 1 character (below minimum)', async () => {
    const { app, cookie } = await mintSession();

    const res = await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: 'x' });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('returns 400 for a handle longer than 24 characters', async () => {
    const { app, cookie } = await mintSession();

    const res = await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: 'A'.repeat(25) });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('returns 400 for a handle containing spaces', async () => {
    const { app, cookie } = await mintSession();

    const res = await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: 'Ghost Name' });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('returns 400 for a handle containing a bang (!)', async () => {
    const { app, cookie } = await mintSession();

    const res = await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: 'Ghost!' });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('returns 401 when no session token is provided', async () => {
    const { app } = await mintSession();

    const res = await request(app)
      .patch('/api/sessions/me')
      .send({ handle: 'ValidHandle_1' });

    expect(res.status).toBe(401);
  });

  it('does not mutate the handle when an invalid handle is submitted', async () => {
    const { app, cookie } = await mintSession();

    // Establish a known handle
    await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: 'KnownHandle_1' });

    // Attempt an invalid handle
    await request(app)
      .patch('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`)
      .send({ handle: 'invalid handle!' });

    // Verify the original handle is unchanged
    const getRes = await request(app)
      .get('/api/sessions/me')
      .set('Cookie', `seance_session=${cookie}`);

    expect(getRes.body.handle).toBe('KnownHandle_1');
  });
});
