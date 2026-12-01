// Feature: 04-user-session, Property 5: Invalid handles are rejected without mutating the session

import { describe, it } from 'vitest';
import * as fc from 'fast-check';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import Database from 'better-sqlite3';
import { initSchema } from '../../server/db/schema.js';
import { makeSessionsRouter } from '../../server/routes/sessions.js';

// ---------------------------------------------------------------------------
// Test app factory — fresh in-memory SQLite per test run
// ---------------------------------------------------------------------------

function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api', makeSessionsRouter(db));

  return app;
}

// ---------------------------------------------------------------------------
// Arbitrary: strings that do NOT match /^[a-zA-Z0-9_]{2,24}$/
// ---------------------------------------------------------------------------

const invalidHandle = fc.oneof(
  fc.constant(''),                                                      // empty
  fc.constant('x'),                                                     // too short (1 char)
  fc.string({ minLength: 25 }),                                         // too long
  fc.string().filter((s) => /[^a-zA-Z0-9_]/.test(s)),                  // invalid chars
);

// ---------------------------------------------------------------------------
// Property 5: Invalid handles are rejected without mutating the session
// Validates: Requirements 2.2
// ---------------------------------------------------------------------------

describe('P5 — Invalid handles are rejected without mutating the session', () => {
  it('PATCH with an invalid handle returns 400 and GET still returns the original handle', async () => {
    const app = makeApp();

    await fc.assert(
      fc.asyncProperty(invalidHandle, async (badHandle) => {
        // Step 1: Mint a session and capture the original handle.
        const mintRes = await request(app).post('/api/sessions');
        const { handle: originalHandle } = mintRes.body as {
          id: string;
          handle: string;
          sigil: string;
        };

        // Extract the session cookie for subsequent requests.
        const setCookie = mintRes.headers['set-cookie'] as string[] | string | undefined;
        const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : (setCookie ?? '');
        const sessionCookie = cookieHeader.split(';')[0];

        // Step 2: Attempt to PATCH with the invalid handle — must return 400.
        const patchRes = await request(app)
          .patch('/api/sessions/me')
          .set('Cookie', sessionCookie)
          .send({ handle: badHandle });

        if (patchRes.status !== 400) return false;

        // Step 3: GET the session — handle must still be the original.
        const meRes = await request(app)
          .get('/api/sessions/me')
          .set('Cookie', sessionCookie);

        if (meRes.status !== 200) return false;

        const me = meRes.body as { id: string; handle: string; sigil: string };
        return me.handle === originalHandle;
      }),
      { numRuns: 100 },
    );
  });
});
