import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import express from 'express';
import request from 'supertest';
import Database from 'better-sqlite3';
import { initSchema } from '../../server/db/schema.js';
import { makeBoardsRouter } from '../../server/routes/boards.js';

// **Validates: Requirements 1.4, 1.5**

const SESSION = { id: 'sess-1', handle: 'Spectral_123', sigil: '👁' };

function makeApp() {
  const db = new Database(':memory:');
  initSchema(db);
  const stubSession: express.RequestHandler = (req, _res, next) => {
    req.session = SESSION;
    next();
  };
  const generateOpening = vi.fn().mockResolvedValue(null);
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', makeBoardsRouter(db, stubSession, generateOpening));
  return { app, db };
}

const badShort = fc.oneof(fc.constant(''), fc.string({ minLength: 201, maxLength: 260 }));
const badPersona = fc.oneof(fc.constant(''), fc.string({ minLength: 501, maxLength: 560 }));
const okShort = fc.string({ minLength: 1, maxLength: 200 });
const okPersona = fc.string({ minLength: 1, maxLength: 500 });

// Each arbitrary yields a body where exactly one field is out of range.
const invalidBody = fc.oneof(
  fc.record({ title: badShort, theme_prompt: okShort, medium_persona: okPersona }),
  fc.record({ title: okShort, theme_prompt: badShort, medium_persona: okPersona }),
  fc.record({ title: okShort, theme_prompt: okShort, medium_persona: badPersona }),
);

describe('Property 2: Validation rejects out-of-range inputs', () => {
  it('returns 400 and inserts no board for any out-of-range field', async () => {
    // Feature: 01-board-management, Property 2: For any request body where title or theme_prompt has length 0 or length > 200, or medium_persona has length 0 or length > 500, the server SHALL return 400 Bad Request and SHALL NOT insert a row into the boards table.
    const { app, db } = makeApp();
    await fc.assert(
      fc.asyncProperty(invalidBody, async (body) => {
        const res = await request(app).post('/api/boards').send(body);
        const { n } = db.prepare('SELECT COUNT(*) AS n FROM boards').get() as { n: number };
        return res.status === 400 && n === 0;
      }),
      { numRuns: 100 },
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM boards').get()).toEqual({ n: 0 });
  });
});
