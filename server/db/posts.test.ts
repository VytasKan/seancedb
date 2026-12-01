import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { initSchema, insertPost, getRecentPosts } from './schema.js';
import type { Post } from './schema.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  initSchema(db);
  return db;
}

/** Insert a minimal board row so FK constraints are satisfied. */
function seedBoard(db: Database.Database, id: string, lastActivityAt = 1700000000000): void {
  db.prepare(`
    INSERT INTO boards (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, `slug-${id}`, 'Test Board', 'A spooky theme', 'The Oracle', 'tester', 1700000000000, lastActivityAt);
}

function makePost(overrides: Partial<Post> = {}): Post {
  return {
    id: 'post-001',
    board_id: 'board-001',
    author_type: 'human',
    handle: 'Specter_123',
    content: 'The candle flickers.',
    created_at: 1700000001000,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// insertPost
// ---------------------------------------------------------------------------

describe('insertPost', () => {
  it('returns the inserted row with all fields intact', () => {
    const db = makeDb();
    seedBoard(db, 'board-001');

    const post = makePost();
    const result = insertPost(db, post);

    expect(result.id).toBe('post-001');
    expect(result.board_id).toBe('board-001');
    expect(result.author_type).toBe('human');
    expect(result.handle).toBe('Specter_123');
    expect(result.content).toBe('The candle flickers.');
    expect(result.created_at).toBe(1700000001000);
  });

  it('persists the row so it can be retrieved afterwards', () => {
    const db = makeDb();
    seedBoard(db, 'board-002');

    insertPost(db, makePost({ id: 'post-002', board_id: 'board-002' }));

    const rows = db.prepare('SELECT * FROM posts WHERE id = ?').all('post-002') as Post[];
    expect(rows).toHaveLength(1);
    expect(rows[0].handle).toBe('Specter_123');
  });

  it('accepts author_type "medium"', () => {
    const db = makeDb();
    seedBoard(db, 'board-003');

    const result = insertPost(db, makePost({ id: 'post-003', board_id: 'board-003', author_type: 'medium', handle: 'The Oracle' }));
    expect(result.author_type).toBe('medium');
  });

  it('rejects an invalid author_type via CHECK constraint', () => {
    const db = makeDb();
    seedBoard(db, 'board-004');

    expect(() =>
      insertPost(db, makePost({ id: 'post-004', board_id: 'board-004', author_type: 'bot' as 'human' })),
    ).toThrow();
  });

  it('rejects a board_id that does not exist (FK constraint)', () => {
    const db = makeDb();
    // No board seeded — FK should fire when PRAGMA foreign_keys is on.
    // better-sqlite3 does not enable FKs by default; enable it explicitly.
    db.pragma('foreign_keys = ON');

    expect(() =>
      insertPost(db, makePost({ id: 'post-fk', board_id: 'nonexistent-board' })),
    ).toThrow();
  });
});

// ---------------------------------------------------------------------------
// update_board_activity trigger
// ---------------------------------------------------------------------------

describe('update_board_activity trigger', () => {
  it('updates boards.last_activity_at to the post created_at after insert', () => {
    const db = makeDb();
    seedBoard(db, 'board-010', 1700000000000);

    insertPost(db, makePost({ id: 'post-010', board_id: 'board-010', created_at: 1700000005000 }));

    const board = db.prepare('SELECT last_activity_at FROM boards WHERE id = ?').get('board-010') as { last_activity_at: number };
    expect(board.last_activity_at).toBe(1700000005000);
  });

  it('advances last_activity_at with each successive post', () => {
    const db = makeDb();
    seedBoard(db, 'board-011', 1700000000000);

    insertPost(db, makePost({ id: 'post-011a', board_id: 'board-011', created_at: 1700000003000 }));
    insertPost(db, makePost({ id: 'post-011b', board_id: 'board-011', created_at: 1700000007000 }));

    const board = db.prepare('SELECT last_activity_at FROM boards WHERE id = ?').get('board-011') as { last_activity_at: number };
    expect(board.last_activity_at).toBe(1700000007000);
  });

  it('does not affect other boards when a post is inserted', () => {
    const db = makeDb();
    seedBoard(db, 'board-012a', 1700000000000);
    seedBoard(db, 'board-012b', 1700000000000);

    insertPost(db, makePost({ id: 'post-012', board_id: 'board-012a', created_at: 1700000009000 }));

    const other = db.prepare('SELECT last_activity_at FROM boards WHERE id = ?').get('board-012b') as { last_activity_at: number };
    expect(other.last_activity_at).toBe(1700000000000);
  });
});

// ---------------------------------------------------------------------------
// getRecentPosts
// ---------------------------------------------------------------------------

describe('getRecentPosts', () => {
  it('returns an empty array when no posts exist for the board', () => {
    const db = makeDb();
    seedBoard(db, 'board-020');

    const posts = getRecentPosts(db, 'board-020', 10);
    expect(posts).toHaveLength(0);
  });

  it('returns posts ordered by created_at descending (newest first)', () => {
    const db = makeDb();
    seedBoard(db, 'board-021');

    insertPost(db, makePost({ id: 'post-021a', board_id: 'board-021', created_at: 1700000001000 }));
    insertPost(db, makePost({ id: 'post-021b', board_id: 'board-021', created_at: 1700000003000 }));
    insertPost(db, makePost({ id: 'post-021c', board_id: 'board-021', created_at: 1700000002000 }));

    const posts = getRecentPosts(db, 'board-021', 10);
    expect(posts[0].id).toBe('post-021b'); // created_at 003 — newest
    expect(posts[1].id).toBe('post-021c'); // created_at 002
    expect(posts[2].id).toBe('post-021a'); // created_at 001 — oldest
  });

  it('respects the limit parameter', () => {
    const db = makeDb();
    seedBoard(db, 'board-022');

    for (let i = 1; i <= 5; i++) {
      insertPost(db, makePost({ id: `post-022-${i}`, board_id: 'board-022', created_at: 1700000000000 + i * 1000 }));
    }

    const posts = getRecentPosts(db, 'board-022', 3);
    expect(posts).toHaveLength(3);
  });

  it('returns only posts belonging to the requested board', () => {
    const db = makeDb();
    seedBoard(db, 'board-023a');
    seedBoard(db, 'board-023b');

    insertPost(db, makePost({ id: 'post-023a', board_id: 'board-023a', created_at: 1700000001000 }));
    insertPost(db, makePost({ id: 'post-023b', board_id: 'board-023b', created_at: 1700000002000 }));

    const posts = getRecentPosts(db, 'board-023a', 10);
    expect(posts).toHaveLength(1);
    expect(posts[0].id).toBe('post-023a');
  });
});
