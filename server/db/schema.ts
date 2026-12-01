import Database from 'better-sqlite3';

// ---------------------------------------------------------------------------
// Shared DB interface types
// ---------------------------------------------------------------------------

/** A board row as stored in SQLite. */
export interface Board {
  id: string;               // UUID v4
  slug: string;             // URL-safe, lowercase, dash-separated
  title: string;
  theme_prompt: string;
  medium_persona: string;
  created_by: string;       // session handle from req.session.handle
  created_at: number;       // Unix ms
  last_activity_at: number; // Unix ms (denormalised)
}

/** A session row as stored in SQLite. */
export interface Session {
  id: string;         // UUID v4 — doubles as the session token
  handle: string;     // display name shown on posts and presence lists
  sigil: string;      // 1–3 Unicode glyphs, decorative avatar
  created_at: number; // Unix ms
}

// ---------------------------------------------------------------------------
// Board query helpers
// ---------------------------------------------------------------------------

/**
 * Returns the board with the given slug, or null if not found.
 */
export function getBoardBySlug(
  db: Database.Database,
  slug: string,
): Board | null {
  const row = db.prepare('SELECT * FROM boards WHERE slug = ?').get(slug) as Board | undefined;
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Session query helpers
// ---------------------------------------------------------------------------

/**
 * Inserts a new session row and returns it.
 */
export function insertSession(
  db: Database.Database,
  id: string,
  handle: string,
  sigil: string,
  created_at: number,
): Session {
  db.prepare(
    'INSERT INTO sessions (id, handle, sigil, created_at) VALUES (?, ?, ?, ?)',
  ).run(id, handle, sigil, created_at);
  return { id, handle, sigil, created_at };
}

/**
 * Returns the session with the given ID, or null if not found.
 */
export function getSessionById(
  db: Database.Database,
  id: string,
): Session | null {
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Session | undefined;
  return row ?? null;
}

/**
 * Updates the handle for the session with the given ID and returns the
 * updated row.
 */
export function updateSessionHandle(
  db: Database.Database,
  id: string,
  handle: string,
): Session {
  db.prepare('UPDATE sessions SET handle = ? WHERE id = ?').run(handle, id);
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Session | undefined;
  if (!row) {
    throw new Error(`Session not found: ${id}`);
  }
  return row;
}

// ---------------------------------------------------------------------------
// Post types and query helpers
// ---------------------------------------------------------------------------

/** A post row as stored in SQLite. */
export interface Post {
  id: string;
  board_id: string;
  author_type: 'human' | 'medium';
  handle: string;
  content: string;
  created_at: number; // Unix ms
}

/**
 * Inserts a new post row and returns it.
 */
export function insertPost(db: Database.Database, row: Post): Post {
  db.prepare(
    'INSERT INTO posts (id, board_id, author_type, handle, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(row.id, row.board_id, row.author_type, row.handle, row.content, row.created_at);
  return row;
}

/**
 * Returns the most recent `limit` posts for a board, ordered by
 * `created_at` descending (newest first).
 */
export function getRecentPosts(
  db: Database.Database,
  boardId: string,
  limit: number,
): Post[] {
  return db
    .prepare(
      'SELECT * FROM posts WHERE board_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(boardId, limit) as Post[];
}

// ---------------------------------------------------------------------------
// Schema initialisation
// ---------------------------------------------------------------------------

/**
 * Runs all `CREATE TABLE IF NOT EXISTS` statements so that the schema is
 * always current regardless of how many times this function is called.
 * Additive only — never drops or alters existing tables.
 */
export function initSchema(db: Database.Database): void {
  // spec 01-board-management
  db.exec(`
    CREATE TABLE IF NOT EXISTS boards (
      id               TEXT    PRIMARY KEY,
      slug             TEXT    UNIQUE NOT NULL,
      title            TEXT    NOT NULL,
      theme_prompt     TEXT    NOT NULL,
      medium_persona   TEXT    NOT NULL,
      created_by       TEXT    NOT NULL,
      created_at       INTEGER NOT NULL,
      last_activity_at INTEGER NOT NULL
    );
  `);

  // spec 04-user-session
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id         TEXT    PRIMARY KEY,
      handle     TEXT    NOT NULL,
      sigil      TEXT    NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  // spec 02-real-time-posting
  db.exec(`
    CREATE TABLE IF NOT EXISTS posts (
      id          TEXT    PRIMARY KEY,
      board_id    TEXT    NOT NULL REFERENCES boards(id),
      author_type TEXT    NOT NULL CHECK(author_type IN ('human', 'medium')),
      handle      TEXT    NOT NULL,
      content     TEXT    NOT NULL,
      created_at  INTEGER NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS update_board_activity
    AFTER INSERT ON posts
    FOR EACH ROW
    BEGIN
      UPDATE boards SET last_activity_at = NEW.created_at WHERE id = NEW.board_id;
    END;
  `);
}
