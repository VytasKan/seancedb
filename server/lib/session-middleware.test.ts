import { describe, it, expect, vi } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import Database from 'better-sqlite3';
import { initSchema, insertSession } from '../db/schema.js';
import { resolveSession, makeRequireSession } from './session-middleware.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  initSchema(db);
  return db;
}

/**
 * Build a minimal Express Request stub.
 * `cookies` is the parsed cookie map; `headers` is the raw header map.
 */
function makeReq(
  opts: { cookies?: Record<string, string>; headers?: Record<string, string> } = {},
): Request {
  return {
    cookies: opts.cookies ?? {},
    headers: opts.headers ?? {},
  } as unknown as Request;
}

/**
 * Build a minimal Express Response stub with a jest-style spy chain.
 * Returned object records the status code and the JSON body passed to .json().
 */
function makeRes(): Response & { _status: number; _body: unknown } {
  const res = {
    _status: 0,
    _body: undefined as unknown,
    status(code: number) {
      this._status = code;
      return this;
    },
    json(body: unknown) {
      this._body = body;
      return this;
    },
  };
  return res as unknown as Response & { _status: number; _body: unknown };
}

// A session fixture used across tests
const SESSION_ID = 'aaaabbbb-1111-2222-3333-ccccddddeeee';
const SESSION_HANDLE = 'Specter_419';
const SESSION_SIGIL = '👁';
const SESSION_CREATED_AT = 1700000000000;

// ---------------------------------------------------------------------------
// resolveSession
// ---------------------------------------------------------------------------

describe('resolveSession', () => {
  it('reads the token from the seance_session cookie', async () => {
    const db = makeDb();
    insertSession(db, SESSION_ID, SESSION_HANDLE, SESSION_SIGIL, SESSION_CREATED_AT);

    const req = makeReq({ cookies: { seance_session: SESSION_ID } });
    const session = await resolveSession(req, db);

    expect(session).not.toBeNull();
    expect(session!.id).toBe(SESSION_ID);
    expect(session!.handle).toBe(SESSION_HANDLE);
    expect(session!.sigil).toBe(SESSION_SIGIL);
  });

  it('falls back to the X-Session-Token header when the cookie is absent', async () => {
    const db = makeDb();
    insertSession(db, SESSION_ID, SESSION_HANDLE, SESSION_SIGIL, SESSION_CREATED_AT);

    const req = makeReq({ headers: { 'x-session-token': SESSION_ID } });
    const session = await resolveSession(req, db);

    expect(session).not.toBeNull();
    expect(session!.id).toBe(SESSION_ID);
  });

  it('prefers the cookie over the X-Session-Token header', async () => {
    const db = makeDb();
    const otherId = 'other-id-0000-0000-0000-000000000000';
    insertSession(db, SESSION_ID, SESSION_HANDLE, SESSION_SIGIL, SESSION_CREATED_AT);
    insertSession(db, otherId, 'OtherHandle_001', '🕯', SESSION_CREATED_AT + 1);

    const req = makeReq({
      cookies: { seance_session: SESSION_ID },
      headers: { 'x-session-token': otherId },
    });
    const session = await resolveSession(req, db);

    expect(session!.id).toBe(SESSION_ID); // cookie wins
  });

  it('reads the X-Seance-Session header the UI sends through the gateway', async () => {
    const db = makeDb();
    insertSession(db, SESSION_ID, SESSION_HANDLE, SESSION_SIGIL, SESSION_CREATED_AT);
    const req = makeReq({ headers: { 'x-seance-session': SESSION_ID } });
    const session = await resolveSession(req, db);
    expect(session!.id).toBe(SESSION_ID);
  });
  it('prefers X-Seance-Session over X-Session-Token', async () => {
    const db = makeDb();
    const otherId = 'other-id-0000-0000-0000-000000000000';
    insertSession(db, SESSION_ID, SESSION_HANDLE, SESSION_SIGIL, SESSION_CREATED_AT);
    insertSession(db, otherId, 'OtherHandle_001', '🕯', SESSION_CREATED_AT + 1);
    const req = makeReq({ headers: { 'x-seance-session': SESSION_ID, 'x-session-token': otherId } });
    const session = await resolveSession(req, db);
    expect(session!.id).toBe(SESSION_ID);
  });
  it('returns null when neither cookie nor header is present', async () => {
    const db = makeDb();
    const req = makeReq();
    const session = await resolveSession(req, db);

    expect(session).toBeNull();
  });

  it('returns null for a token that is not in the database', async () => {
    const db = makeDb();
    // No rows inserted — any token is unknown
    const req = makeReq({ cookies: { seance_session: 'totally-unknown-token' } });
    const session = await resolveSession(req, db);

    expect(session).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// makeRequireSession middleware
// ---------------------------------------------------------------------------

describe('makeRequireSession', () => {
  it('calls next() and attaches req.session when the session is valid', async () => {
    const db = makeDb();
    insertSession(db, SESSION_ID, SESSION_HANDLE, SESSION_SIGIL, SESSION_CREATED_AT);

    const requireSession = makeRequireSession(db);
    const req = makeReq({ cookies: { seance_session: SESSION_ID } });
    const res = makeRes();
    const next: NextFunction = vi.fn() as unknown as NextFunction;

    await requireSession(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.session).toEqual({
      id: SESSION_ID,
      handle: SESSION_HANDLE,
      sigil: SESSION_SIGIL,
    });
  });

  it('returns 401 and does not call next() when the token is absent', async () => {
    const db = makeDb();

    const requireSession = makeRequireSession(db);
    const req = makeReq(); // no cookie, no header
    const res = makeRes();
    const next: NextFunction = vi.fn() as unknown as NextFunction;

    await requireSession(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res._status).toBe(401);
    expect((res._body as { error: string }).error).toBe('Unauthorized');
  });

  it('returns 401 and does not call next() when the token is not in the database', async () => {
    const db = makeDb();
    // No insertSession call — token will not resolve

    const requireSession = makeRequireSession(db);
    const req = makeReq({ headers: { 'x-session-token': 'ghost-token-not-in-db' } });
    const res = makeRes();
    const next: NextFunction = vi.fn() as unknown as NextFunction;

    await requireSession(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res._status).toBe(401);
  });

  it('does not leak session data onto req when auth fails', async () => {
    const db = makeDb();

    const requireSession = makeRequireSession(db);
    const req = makeReq({ cookies: { seance_session: 'unknown' } });
    const res = makeRes();
    const next: NextFunction = vi.fn() as unknown as NextFunction;

    await requireSession(req, res, next);

    expect(req.session).toBeUndefined();
  });
});
