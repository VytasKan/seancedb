import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import fc from 'fast-check';
import type { RequestHandler } from 'express';
import { initSchema, insertBoard } from '../../server/db/schema.js';
import { makeBoardsRouter } from '../../server/routes/boards.js';

// Mock session: attaches a fixed session instead of resolving a real one.
const mockSession: RequestHandler = (req, _res, next) => {
  req.session = { id: 'sess-1', handle: 'WanderingShade', sigil: '☽' };
  next();
};

// Mock opening post: never calls the Medium.
const mockOpening = async () => null;

// initSchema also creates the posts table (owned by spec 02), so joins work.
function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);
  const app = express();
  app.use(express.json());
  app.use('/api', makeBoardsRouter(db, mockSession, mockOpening));
  return { app, db };
}

describe('board list required fields', () => {
  // Feature: 01-board-management, Property 3: For any set of boards in the database, every object in the GET /api/boards response array SHALL contain id, slug, title, theme_prompt, medium_persona, post_count, and last_activity_at.
  // **Validates: Requirements 2.2**
  it('returns every required field on every listed board', async () => {
    const boardArb = fc.record({
      title: fc.string({ minLength: 1, maxLength: 200 }),
      theme_prompt: fc.string({ minLength: 1, maxLength: 200 }),
      medium_persona: fc.string({ minLength: 1, maxLength: 500 }),
    });

    await fc.assert(
      fc.asyncProperty(fc.array(boardArb, { minLength: 1, maxLength: 8 }), async (boards) => {
        const { app, db } = makeApp();
        try {
          for (const b of boards) {
            const created = await request(app).post('/api/boards').send({ ...b, visibility: 'public' });
            expect(created.status).toBe(201);
          }

          const res = await request(app).get('/api/boards?scope=public');
          expect(res.status).toBe(200);
          expect(Array.isArray(res.body)).toBe(true);
          expect(res.body).toHaveLength(boards.length);

          for (const item of res.body as Record<string, unknown>[]) {
            for (const key of [
              'id',
              'slug',
              'title',
              'theme_prompt',
              'medium_persona',
              'post_count',
              'last_activity_at',
            ]) {
              expect(item).toHaveProperty(key);
              expect(item[key]).not.toBeUndefined();
              expect(item[key]).not.toBeNull();
            }
          }
        } finally {
          db.close();
        }
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});

describe('board list ordering', () => {
  // Feature: 01-board-management, Property 4: For any set of boards with distinct last_activity_at values, GET /api/boards SHALL return them in strictly descending order of last_activity_at.
  // **Validates: Requirements 2.1**
  it('returns boards in strictly descending last_activity_at order', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(fc.integer({ min: 1, max: 4_000_000_000_000 }), {
          minLength: 1,
          maxLength: 20,
        }),
        async (timestamps) => {
          const { app, db } = makeApp();
          try {
            timestamps.forEach((ts, i) => {
              insertBoard(db, {
                id: `board-${i}`,
                slug: `board-${i}`,
                title: `Board ${i}`,
                theme_prompt: 'theme',
                medium_persona: 'persona',
                created_by: 'WanderingShade',
                created_at: ts,
                last_activity_at: ts,
                visibility: 'public',
              });
            });

            const res = await request(app).get('/api/boards?scope=public');
            expect(res.status).toBe(200);
            const got = (res.body as { last_activity_at: number }[]).map((b) => b.last_activity_at);
            const expected = [...timestamps].sort((a, b) => b - a);
            expect(got).toEqual(expected);
            for (let i = 1; i < got.length; i++) {
              expect(got[i - 1]).toBeGreaterThan(got[i]);
            }
          } finally {
            db.close();
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
