import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import Database from 'better-sqlite3';
import { initSchema, insertBoard } from '../../server/db/schema.js';

// **Validates: Requirements 4.1**

interface ColumnInfo {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
}

function boardsStructure(db: Database.Database) {
  return {
    columns: db.prepare('PRAGMA table_info(boards)').all() as ColumnInfo[],
    indexes: db.prepare('PRAGMA index_list(boards)').all(),
    sql: (
      db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'boards'").get() as {
        sql: string;
      }
    ).sql,
  };
}

describe('Property 6: Idempotent schema initialization', () => {
  it('produces an identical boards table structure after N sequential initSchema calls', () => {
    // Feature: 01-board-management, Property 6: For any number of sequential calls to the schema initialization function, the resulting boards table structure (column names, types, and constraints) SHALL be identical to the structure produced by a single call.
    const baselineDb = new Database(':memory:');
    initSchema(baselineDb);
    const baseline = boardsStructure(baselineDb);
    baselineDb.close();

    fc.assert(
      fc.property(fc.integer({ min: 2, max: 10 }), (calls) => {
        const db = new Database(':memory:');
        try {
          initSchema(db);
          const afterOne = boardsStructure(db);
          for (let i = 1; i < calls; i++) {
            initSchema(db);
            expect(boardsStructure(db)).toEqual(afterOne);
          }
          expect(boardsStructure(db)).toEqual(baseline);
        } finally {
          db.close();
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('Property 7: last_activity_at is never before created_at', () => {
  it('every inserted board row has last_activity_at >= created_at', () => {
    // Feature: 01-board-management, Property 7: For any board record, last_activity_at SHALL be greater than or equal to created_at at all times.
    // **Validates: Requirements 4.1**
    fc.assert(
      fc.property(
        fc.record({
          title: fc.string({ minLength: 1, maxLength: 200 }),
          theme_prompt: fc.string({ minLength: 1, maxLength: 200 }),
          medium_persona: fc.string({ minLength: 1, maxLength: 500 }),
        }),
        fc.integer({ min: 0, max: 4_000_000_000_000 }),
        (fields, createdAt) => {
          const db = new Database(':memory:');
          try {
            initSchema(db);
            // Board creation sets last_activity_at to created_at.
            insertBoard(db, {
              id: 'board-1',
              slug: 'board-1',
              ...fields,
              created_by: 'tester',
              created_at: createdAt,
              last_activity_at: createdAt,
            });
            const rows = db
              .prepare('SELECT created_at, last_activity_at FROM boards')
              .all() as { created_at: number; last_activity_at: number }[];
            expect(rows).toHaveLength(1);
            for (const r of rows) {
              expect(r.last_activity_at).toBeGreaterThanOrEqual(r.created_at);
            }
          } finally {
            db.close();
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
