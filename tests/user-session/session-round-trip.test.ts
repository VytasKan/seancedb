// Feature: 04-user-session, Property 2: Session retrieval round-trip

import { describe, it } from 'vitest';
import * as fc from 'fast-check';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import Database from 'better-sqlite3';
import { initSchema } from '../../server/db/schema.js';
import { makeSessionsRouter } from '../../server/routes/sessions.js';

// ---------------------------------------------------------------------------
// Test app factory — fresh in-memory SQLite per call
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
// Property 2: Session retrieval round-trip
// Validates: Requirements 1.4
// ---------------------------------------------------------------------------

describe('P2 — Session retrieval round-trip', () => {
  it('GET /api/sessions/me returns id, handle, sigil identical to the mint response', async () => {
    const app = makeApp();

    await fc.assert(
      fc.asyncProperty(fc.constant(null), async () => {
        // Mint a new session.
        const mintRes = await request(app).post('/api/sessions');
        const { id, handle, sigil } = mintRes.body as {
          id: string;
          handle: string;
          sigil: string;
        };

        // Extract the Set-Cookie header so we can replay the token.
        const setCookie = mintRes.headers['set-cookie'] as string[] | string | undefined;
        const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie ?? '';
        // Isolate just the cookie value portion (e.g. "seance_session=<id>").
        const sessionCookie = cookieHeader.split(';')[0];

        // Call GET /api/sessions/me with the minted cookie.
        const meRes = await request(app)
          .get('/api/sessions/me')
          .set('Cookie', sessionCookie);

        if (meRes.status !== 200) return false;

        const me = meRes.body as { id: string; handle: string; sigil: string };
        return me.id === id && me.handle === handle && me.sigil === sigil;
      }),
      { numRuns: 100 },
    );
  });
});
