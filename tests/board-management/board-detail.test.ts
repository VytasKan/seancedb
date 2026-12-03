import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import fc from 'fast-check';
import type { RequestHandler } from 'express';
import { initSchema } from '../../server/db/schema.js';
import { makeBoardsRouter } from '../../server/routes/boards.js';

const mockSession: RequestHandler = (req, _res, next) => {
  req.session = { id: 'sess-1', handle: 'WanderingShade', sigil: '☽' };
  next();
};
const mockOpening = async () => null;

function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);
  const app = express();
  app.use(express.json());
  app.use('/api', makeBoardsRouter(db, mockSession, mockOpening));
  return { app, db };
}

/** Deterministic Fisher-Yates shuffle driven by a seed (LCG). */
function shuffle<T>(items: T[], seed: number): T[] {
  const out = items.slice();
  let s = seed >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

describe('board detail post window', () => {
  // Feature: 01-board-management, Property 5: For any board with more than 100 posts, GET /api/boards/:slug SHALL return exactly 100 posts, they SHALL be the 100 posts with the highest created_at, and they SHALL be ordered oldest-first.
  // **Validates: Requirements 3.1, 3.2**
  it('caps posts at the 100 most recent, ordered oldest-first', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 101, max: 500 }),
        fc.integer({ min: 0, max: 0x7fffffff }),
        async (postCount, seed) => {
          const { app, db } = makeApp();
          try {
            const boardId = 'board-1';
            db.prepare(
              `INSERT INTO boards
                 (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            ).run(boardId, 'fog-hall', 'Fog Hall', 'fog', 'A patient spirit', 'WanderingShade', 1, 1);

            // Distinct created_at values, inserted in shuffled order.
            const base = 1_000_000;
            const stamps = Array.from({ length: postCount }, (_, i) => base + i * 10);
            const insert = db.prepare(
              'INSERT INTO posts (id, board_id, author_type, handle, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            );
            db.transaction(() => {
              for (const ts of shuffle(stamps, seed)) {
                insert.run(`post-${ts}`, boardId, 'human', 'WanderingShade', `echo ${ts}`, ts);
              }
            })();

            const res = await request(app).get('/api/boards/fog-hall');
            expect(res.status).toBe(200);

            const posts = res.body.posts as { id: string; created_at: number }[];
            expect(posts).toHaveLength(100);

            const expected = stamps.slice(-100); // 100 highest, ascending
            expect(posts.map((p) => p.created_at)).toEqual(expected);
          } finally {
            db.close();
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
