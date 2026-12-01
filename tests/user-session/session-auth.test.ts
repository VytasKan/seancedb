// Feature: 04-user-session, Property 3: Unauthorized token always returns 401

import { describe, it } from 'vitest';
import * as fc from 'fast-check';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import Database from 'better-sqlite3';
import { initSchema } from '../../server/db/schema.js';
import { makeSessionsRouter } from '../../server/routes/sessions.js';

// ---------------------------------------------------------------------------
// Test app factory — fresh in-memory SQLite, no sessions pre-inserted.
// Any token that arrives is therefore not a valid session ID.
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
// Arbitrary: non-empty string (empty values are ambiguous in cookie/header land)
// ---------------------------------------------------------------------------

const nonEmptyString = fc.string({ minLength: 1 });

// ---------------------------------------------------------------------------
// Property 3: Unauthorized token always returns 401
// Validates: Requirements 1.4, 3.1
// ---------------------------------------------------------------------------

describe('P3 — Unauthorized token always returns 401', () => {
  it('arbitrary token sent as seance_session cookie returns 401 with no session data', async () => {
    const app = makeApp();

    await fc.assert(
      fc.asyncProperty(nonEmptyString, async (token) => {
        const res = await request(app)
          .get('/api/sessions/me')
          .set('Cookie', `seance_session=${encodeURIComponent(token)}`);

        if (res.status !== 401) return false;

        // Response body must not contain session fields
        const body = res.body as Record<string, unknown>;
        return !('id' in body) && !('handle' in body) && !('sigil' in body);
      }),
      { numRuns: 100 },
    );
  });

  it('arbitrary token sent as X-Session-Token header returns 401 with no session data', async () => {
    const app = makeApp();

    await fc.assert(
      fc.asyncProperty(nonEmptyString, async (token) => {
        const res = await request(app)
          .get('/api/sessions/me')
          .set('X-Session-Token', token);

        if (res.status !== 401) return false;

        const body = res.body as Record<string, unknown>;
        return !('id' in body) && !('handle' in body) && !('sigil' in body);
      }),
      { numRuns: 100 },
    );
  });
});
