// Feature: 04-user-session, Property 1: Session mint always produces distinct IDs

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
// Property 1: Session mint always produces distinct IDs
// Validates: Requirements 1.3
// ---------------------------------------------------------------------------

describe('P1 — Session mint produces distinct IDs', () => {
  it('all IDs returned by sequential POST /api/sessions calls are pairwise distinct', async () => {
    // One Express app shared across all fast-check iterations.
    // Each iteration mints up to 50 fresh sessions; the app uses a fresh
    // in-memory SQLite so IDs can never bleed between test runs.
    const app = makeApp();

    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 2, max: 50 }), async (count) => {
        const ids: string[] = [];

        for (let i = 0; i < count; i++) {
          const res = await request(app).post('/api/sessions');
          ids.push((res.body as { id: string }).id);
        }

        // All IDs must be unique: Set size must equal the array length.
        const unique = new Set(ids);
        return unique.size === ids.length;
      }),
      { numRuns: 100 },
    );
  });
});
