import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { getBoardBySlug, listBoards } from './schema.js';

/**
 * In-memory fixture with only the tables these queries need.
 * The posts table belongs to spec 02-real-time-posting, so it is created here
 * directly rather than via initSchema.
 */
function makeDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE boards (
      id               TEXT    PRIMARY KEY,
      slug             TEXT    UNIQUE NOT NULL,
      title            TEXT    NOT NULL,
      theme_prompt     TEXT    NOT NULL,
      medium_persona   TEXT    NOT NULL,
      created_by       TEXT    NOT NULL,
      created_at       INTEGER NOT NULL,
      last_activity_at INTEGER NOT NULL,
      status           TEXT    NOT NULL DEFAULT 'open',
      max_participants INTEGER NOT NULL DEFAULT 4,
      closed_at        INTEGER,
      created_by_session TEXT
    );
    CREATE TABLE board_participants (
      board_id   TEXT NOT NULL,
      session_id TEXT NOT NULL,
      handle     TEXT NOT NULL,
      joined_at  INTEGER NOT NULL,
      PRIMARY KEY (board_id, session_id)
    );
    CREATE TABLE posts (
      id          TEXT    PRIMARY KEY,
      board_id    TEXT    NOT NULL REFERENCES boards(id),
      author_type TEXT    NOT NULL CHECK(author_type IN ('human', 'medium')),
      handle      TEXT    NOT NULL,
      content     TEXT    NOT NULL,
      created_at  INTEGER NOT NULL
    );
  `);
  return db;
}

describe('getBoardBySlug', () => {
  it('returns null for an unknown slug on an empty table', () => {
    const db = makeDb();
    expect(getBoardBySlug(db, 'no-such-board')).toBeNull();
  });

  it('returns null for an unknown slug when other boards exist', () => {
    const db = makeDb();
    db.prepare(
      `INSERT INTO boards (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at) VALUES ('b1', 'known-board', 'Known', 'theme', 'persona', 'h', 1, 1)`,
    ).run();
    expect(getBoardBySlug(db, 'unknown-board')).toBeNull();
  });
});

describe('listBoards', () => {
  it('returns an empty array when the table has no rows', () => {
    const db = makeDb();
    expect(listBoards(db)).toEqual([]);
  });
});
