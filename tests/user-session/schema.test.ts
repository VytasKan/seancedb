// Feature: 04-user-session, Property 7: Idempotent schema initialization
// Feature: 04-user-session, Property 8: Handle non-uniqueness at database level

import { describe, it } from 'vitest';
import * as fc from 'fast-check';
import Database from 'better-sqlite3';
import { initSchema, insertSession, getSessionById } from '../../server/db/schema.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Expected column metadata for the `sessions` table. */
interface ColumnInfo {
  name: string;
  type: string;
  notnull: number;
  pk: number;
}

const EXPECTED_COLUMNS: ColumnInfo[] = [
  { name: 'id',         type: 'TEXT',    notnull: 0, pk: 1 },
  { name: 'handle',     type: 'TEXT',    notnull: 1, pk: 0 },
  { name: 'sigil',      type: 'TEXT',    notnull: 1, pk: 0 },
  { name: 'created_at', type: 'INTEGER', notnull: 1, pk: 0 },
];

function columnsMatch(db: Database.Database): boolean {
  const rows = db
    .prepare('PRAGMA table_info(sessions)')
    .all() as Array<{ name: string; type: string; notnull: number; pk: number; cid: number; dflt_value: unknown }>;

  if (rows.length !== EXPECTED_COLUMNS.length) return false;

  return EXPECTED_COLUMNS.every((expected) => {
    const actual = rows.find((r) => r.name === expected.name);
    if (!actual) return false;
    return (
      actual.type    === expected.type &&
      actual.notnull === expected.notnull &&
      actual.pk      === expected.pk
    );
  });
}

// ---------------------------------------------------------------------------
// Property 7: Idempotent schema initialization
// Validates: Requirements 0.1
// ---------------------------------------------------------------------------

describe('P7 — Idempotent schema initialization', () => {
  it('calling initSchema N times produces the same table structure and preserves existing rows', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 10 }), (n) => {
        const db = new Database(':memory:');

        // First call establishes the schema.
        initSchema(db);

        // Insert a sentinel row before the repeated inits.
        const sentinel = insertSession(db, 'sentinel-id', 'Ghost_123', '👁', Date.now());

        // Call initSchema N-1 more times (total N calls).
        for (let i = 1; i < n; i++) {
          initSchema(db);
        }

        // Column structure must still match expectations.
        if (!columnsMatch(db)) return false;

        // Sentinel row must still be retrievable.
        const retrieved = getSessionById(db, sentinel.id);
        if (!retrieved) return false;

        return (
          retrieved.id         === sentinel.id &&
          retrieved.handle     === sentinel.handle &&
          retrieved.sigil      === sentinel.sigil &&
          retrieved.created_at === sentinel.created_at
        );
      }),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 8: Handle non-uniqueness at database level
// Validates: Requirements 0.2
// ---------------------------------------------------------------------------

describe('P8 — Handle non-uniqueness at database level', () => {
  it('two sessions with the same handle can be inserted and retrieved by their distinct IDs', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 2, maxLength: 24 }),
        (sharedHandle) => {
          const db = new Database(':memory:');
          initSchema(db);

          const id1 = `id-a-${Math.random().toString(36).slice(2)}`;
          const id2 = `id-b-${Math.random().toString(36).slice(2)}`;
          const now = Date.now();

          // Both inserts must succeed without throwing a constraint error.
          insertSession(db, id1, sharedHandle, '☽', now);
          insertSession(db, id2, sharedHandle, '☾', now);

          // Both rows must be retrievable by their distinct IDs.
          const row1 = getSessionById(db, id1);
          const row2 = getSessionById(db, id2);

          if (!row1 || !row2) return false;

          return (
            row1.id     === id1 &&
            row2.id     === id2 &&
            row1.handle === sharedHandle &&
            row2.handle === sharedHandle
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});
