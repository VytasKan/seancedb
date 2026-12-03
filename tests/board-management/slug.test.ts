import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import fc from 'fast-check';
import type { RequestHandler } from 'express';
import { initSchema } from '../../server/db/schema.js';
import { makeBoardsRouter } from '../../server/routes/boards.js';

const FIXED_TITLE = 'The Haunted Library';

// Mock session: attaches a fixed session instead of resolving a real one.
const mockSession: RequestHandler = (req, _res, next) => {
  req.session = { id: 'sess-1', handle: 'WanderingShade', sigil: '☽' };
  next();
};

// Mock opening post: never calls the Medium.
const mockOpening = async () => null;

function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);
  const app = express();
  app.use(express.json());
  app.use('/api', makeBoardsRouter(db, mockSession, mockOpening));
  return { app, db };
}

describe('board slug uniqueness', () => {
  // Feature: 01-board-management, Property 1: For any sequence of board creation requests that share the same title, all resulting slugs stored in the database SHALL be pairwise distinct.
  // **Validates: Requirements 1.6**
  it('produces pairwise-distinct slugs for boards sharing a title', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.string(), { minLength: 2, maxLength: 12 }), async (entries) => {
        const { app, db } = makeApp();
        try {
          for (const entry of entries) {
            const res = await request(app)
              .post('/api/boards')
              .send({
                title: FIXED_TITLE,
                theme_prompt: entry.slice(0, 200) || 'fog',
                medium_persona: 'A patient spirit',
              });
            expect(res.status).toBe(201);
          }

          const slugs = (db.prepare('SELECT slug FROM boards').all() as { slug: string }[]).map(
            (r) => r.slug,
          );
          expect(slugs).toHaveLength(entries.length);
          expect(new Set(slugs).size).toBe(slugs.length);
        } finally {
          db.close();
        }
      }),
      { numRuns: 100 },
    );
  }, 60_000);
});
