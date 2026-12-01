import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { initSchema, insertSession, getSessionById, updateSessionHandle } from './schema.js';

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  initSchema(db);
  return db;
}

describe('insertSession', () => {
  it('returns the inserted row with all fields intact', () => {
    const db = makeDb();
    const session = insertSession(db, 'id-001', 'Specter_123', '👁', 1700000000000);

    expect(session.id).toBe('id-001');
    expect(session.handle).toBe('Specter_123');
    expect(session.sigil).toBe('👁');
    expect(session.created_at).toBe(1700000000000);
  });

  it('persists the row so it can be retrieved afterwards', () => {
    const db = makeDb();
    insertSession(db, 'id-002', 'Wraith_456', '🕯', 1700000001000);
    const fetched = getSessionById(db, 'id-002');

    expect(fetched).not.toBeNull();
    expect(fetched!.handle).toBe('Wraith_456');
  });
});

describe('getSessionById', () => {
  it('returns null for an ID that does not exist', () => {
    const db = makeDb();
    const result = getSessionById(db, 'nonexistent-id');
    expect(result).toBeNull();
  });

  it('returns the correct row when the ID exists', () => {
    const db = makeDb();
    insertSession(db, 'id-003', 'Phantom_789', '🌙', 1700000002000);
    const result = getSessionById(db, 'id-003');

    expect(result).not.toBeNull();
    expect(result!.id).toBe('id-003');
    expect(result!.sigil).toBe('🌙');
  });

  it('does not cross IDs — returns the right session when multiple exist', () => {
    const db = makeDb();
    insertSession(db, 'id-004', 'Shade_111', '✦', 1700000003000);
    insertSession(db, 'id-005', 'Revenant_222', '☽', 1700000004000);

    const result = getSessionById(db, 'id-005');
    expect(result!.handle).toBe('Revenant_222');
  });
});

describe('updateSessionHandle', () => {
  it('returns the updated row with the new handle', () => {
    const db = makeDb();
    insertSession(db, 'id-006', 'OldHandle_000', '🌑', 1700000005000);
    const updated = updateSessionHandle(db, 'id-006', 'NewHandle_999');

    expect(updated.handle).toBe('NewHandle_999');
    expect(updated.id).toBe('id-006');
    expect(updated.sigil).toBe('🌑');
  });

  it('the change is reflected in a subsequent getSessionById call', () => {
    const db = makeDb();
    insertSession(db, 'id-007', 'Before_001', '🕸', 1700000006000);
    updateSessionHandle(db, 'id-007', 'After_002');

    const fetched = getSessionById(db, 'id-007');
    expect(fetched!.handle).toBe('After_002');
  });

  it('does not alter the sigil or created_at after an update', () => {
    const db = makeDb();
    insertSession(db, 'id-008', 'Ghoul_333', '⚗', 1700000007000);
    const updated = updateSessionHandle(db, 'id-008', 'Ghoul_444');

    expect(updated.sigil).toBe('⚗');
    expect(updated.created_at).toBe(1700000007000);
  });

  it('throws when the session ID does not exist', () => {
    const db = makeDb();
    expect(() => updateSessionHandle(db, 'missing-id', 'Handle_000')).toThrow();
  });
});

describe('handle non-uniqueness (Req 0.2)', () => {
  it('allows two sessions to share the same handle without a constraint error', () => {
    const db = makeDb();

    expect(() => {
      insertSession(db, 'id-009', 'SharedHandle', '🌒', 1700000008000);
      insertSession(db, 'id-010', 'SharedHandle', '🌓', 1700000009000);
    }).not.toThrow();
  });

  it('both sessions with the same handle are retrievable by their distinct IDs', () => {
    const db = makeDb();
    insertSession(db, 'id-011', 'TwinHandle', '🌔', 1700000010000);
    insertSession(db, 'id-012', 'TwinHandle', '🌕', 1700000011000);

    const first = getSessionById(db, 'id-011');
    const second = getSessionById(db, 'id-012');

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first!.handle).toBe('TwinHandle');
    expect(second!.handle).toBe('TwinHandle');
    expect(first!.sigil).not.toBe(second!.sigil); // distinct rows
  });
});
