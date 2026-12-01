// Feature: 04-user-session, Property 6: requireSession blocks all unauthenticated write requests

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import express, { type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import Database from 'better-sqlite3';
import { initSchema } from '../../server/db/schema.js';
import { makeRequireSession } from '../../server/lib/session-middleware.js';

// ---------------------------------------------------------------------------
// Test app factory
//
// Builds a minimal Express app with ONE protected route:
//   PATCH /api/sessions/me
//
// The route handler increments `handlerCallCount` so the test can confirm it
// was (or was not) invoked.  No sessions are pre-inserted, so every token
// that fast-check generates is by definition invalid.
// ---------------------------------------------------------------------------

function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);

  let handlerCallCount = 0;

  const requireSession = makeRequireSession(db);

  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  // Minimal protected endpoint — mirrors the structure of the real PATCH route.
  app.patch('/api/sessions/me', requireSession, (_req: Request, res: Response) => {
    handlerCallCount++;
    res.status(200).json({ ok: true });
  });

  return { app, getHandlerCallCount: () => handlerCallCount };
}

// ---------------------------------------------------------------------------
// Arbitrary: non-empty string
// fast-check's default fc.string() produces empty strings too; we need at
// least one character so the token is actually sent (empty cookie values are
// ignored by some parsers).
// ---------------------------------------------------------------------------

const nonEmptyString = fc.string({ minLength: 1 });

// ---------------------------------------------------------------------------
// Property 6: requireSession blocks all unauthenticated write requests
// Validates: Requirements 3.1
// ---------------------------------------------------------------------------

describe('P6 — requireSession blocks all unauthenticated write requests', () => {
  it('arbitrary token sent as seance_session cookie is rejected with 401 and handler not called', async () => {
    await fc.assert(
      fc.asyncProperty(nonEmptyString, async (token) => {
        const { app, getHandlerCallCount } = makeApp();

        const res = await request(app)
          .patch('/api/sessions/me')
          .set('Cookie', `seance_session=${encodeURIComponent(token)}`)
          .send({ handle: 'Ghost_123' });

        return res.status === 401 && getHandlerCallCount() === 0;
      }),
      { numRuns: 100 },
    );
  });

  it('arbitrary token sent as X-Session-Token header is rejected with 401 and handler not called', async () => {
    await fc.assert(
      fc.asyncProperty(nonEmptyString, async (token) => {
        const { app, getHandlerCallCount } = makeApp();

        const res = await request(app)
          .patch('/api/sessions/me')
          .set('X-Session-Token', token)
          .send({ handle: 'Ghost_123' });

        return res.status === 401 && getHandlerCallCount() === 0;
      }),
      { numRuns: 100 },
    );
  });

  it('request with no token at all is rejected with 401 and handler not called', async () => {
    const { app, getHandlerCallCount } = makeApp();

    const res = await request(app)
      .patch('/api/sessions/me')
      .send({ handle: 'Ghost_123' });

    expect(res.status).toBe(401);
    expect(getHandlerCallCount()).toBe(0);
  });

  it('401 response body contains error field and no session data', async () => {
    await fc.assert(
      fc.asyncProperty(nonEmptyString, async (token) => {
        const { app } = makeApp();

        const res = await request(app)
          .patch('/api/sessions/me')
          .set('Cookie', `seance_session=${encodeURIComponent(token)}`)
          .send({ handle: 'Ghost_123' });

        if (res.status !== 401) return false;

        const body = res.body as Record<string, unknown>;
        // Must have an error field, must NOT contain session fields
        return (
          typeof body['error'] === 'string' &&
          !('id' in body) &&
          !('handle' in body) &&
          !('sigil' in body)
        );
      }),
      { numRuns: 100 },
    );
  });
});
