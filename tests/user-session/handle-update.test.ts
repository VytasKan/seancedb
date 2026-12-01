// Feature: 04-user-session, Property 4: Valid handle update is reflected in subsequent reads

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
// Property 4: Valid handle update is reflected in subsequent reads
// Validates: Requirements 2.1
// ---------------------------------------------------------------------------

describe('P4 — Valid handle update is reflected in subsequent reads', () => {
  it('after PATCH /api/sessions/me the new handle is returned by GET, id and sigil unchanged', async () => {
    const app = makeApp();

    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-zA-Z0-9_]{2,24}$/),
        async (newHandle) => {
          // Step 1: Mint a session.
          const mintRes = await request(app).post('/api/sessions');
          const { id, sigil } = mintRes.body as { id: string; handle: string; sigil: string };

          // Extract the session cookie.
          const setCookie = mintRes.headers['set-cookie'] as string[] | string | undefined;
          const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie ?? '';
          const sessionCookie = cookieHeader.split(';')[0];

          // Step 2: PATCH the handle.
          const patchRes = await request(app)
            .patch('/api/sessions/me')
            .set('Cookie', sessionCookie)
            .send({ handle: newHandle });

          if (patchRes.status !== 200) return false;

          // Step 3: GET the session.
          const meRes = await request(app)
            .get('/api/sessions/me')
            .set('Cookie', sessionCookie);

          if (meRes.status !== 200) return false;

          const me = meRes.body as { id: string; handle: string; sigil: string };

          // Step 4: Assert handle matches, id and sigil unchanged.
          return me.handle === newHandle && me.id === id && me.sigil === sigil;
        },
      ),
      { numRuns: 100 },
    );
  });
});
