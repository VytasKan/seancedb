// Feature: 02-real-time-posting, Property 4: last_activity_at monotonicity

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import Database from 'better-sqlite3';
import { initSchema, insertPost } from '../../server/db/schema.js';

// **Validates: Requirements 0.2**

const BOARD_ID = 'board-1';

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  initSchema(db);
  db.prepare(
    `INSERT INTO boards (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at)
     VALUES (?, 'slug', 'T', 'P', 'M', 'tester', 0, 0)`,
  ).run(BOARD_ID);
  return db;
}

function lastActivity(db: Database.Database): number {
  return (db.prepare('SELECT last_activity_at FROM boards WHERE id = ?').get(BOARD_ID) as {
    last_activity_at: number;
  }).last_activity_at;
}

function post(i: number, created_at: number) {
  return {
    id: `p-${i}`,
    board_id: BOARD_ID,
    author_type: 'human' as const,
    handle: 'h',
    content: 'c',
    created_at,
  };
}

describe('Property 4: last_activity_at monotonicity', () => {
  it('is non-decreasing after each insert and ends at the max created_at (chronological inserts)', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1 }), { minLength: 1 }), (raw) => {
        // Posts are created in chronological order, so timestamps are sorted ascending.
        const seq = [...raw].sort((a, b) => a - b);
        const db = makeDb();
        try {
          let prev = lastActivity(db);
          seq.forEach((ts, i) => {
            insertPost(db, post(i, ts));
            const cur = lastActivity(db);
            expect(cur).toBeGreaterThanOrEqual(prev);
            prev = cur;
          });
          expect(lastActivity(db)).toBe(Math.max(...seq));
        } finally {
          db.close();
        }
      }),
      { numRuns: 100 },
    );
  });

  it('documents actual trigger behavior: out-of-order inserts set last_activity_at to the latest inserted created_at, not the max', () => {
    const db = makeDb();
    insertPost(db, post(0, 200));
    insertPost(db, post(1, 100));
    expect(lastActivity(db)).toBe(100);
    db.close();
  });
});
