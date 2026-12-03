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
  status: BoardStatus;               // spec 05-session-table
  max_participants: number;          // spec 05-session-table
  closed_at: number | null;          // Unix ms, set when the candle is snuffed
  created_by_session: string | null; // creator's session id (null on legacy boards)
}

/** Lifecycle status of a board (table). */
export type BoardStatus = 'open' | 'in_progress' | 'closed';
export const DEFAULT_MAX_PARTICIPANTS = 4;
export const MAX_PARTICIPANTS_LIMIT = 8;

/** Input for insertBoard: the session-table fields are optional. */
export type NewBoard = Omit<Board, 'status' | 'max_participants' | 'closed_at' | 'created_by_session'> &
  Partial<Pick<Board, 'status' | 'max_participants' | 'closed_at' | 'created_by_session'>>;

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

/** A board row plus its computed post count (not a stored column). */
export interface BoardSummary {
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  post_count: number;
  last_activity_at: number;
  status: BoardStatus;
  max_participants: number;
  participant_count: number;
}

/** A board plus its most recent posts, oldest-first. */
export interface BoardDetail extends Board {
  posts: BoardPost[];
  participant_count: number;
}

/** A seated participant. */
export interface Participant {
  board_id: string;
  session_id: string;
  handle: string;
  joined_at: number;
}

/** Post shape returned inside a BoardDetail. */
export interface BoardPost {
  id: string;
  author_type: 'human' | 'medium';
  handle: string;
  content: string;
  created_at: number;
}

/** Maximum number of posts returned by getBoardBySlug. */
export const BOARD_POST_WINDOW = 100;

/**
 * Inserts a new board row and returns it.
 * Throws on UNIQUE slug violation so the caller can retry with a new slug.
 */
export function insertBoard(db: Database.Database, input: NewBoard): Board {
  const row: Board = {
    status: 'open',
    max_participants: DEFAULT_MAX_PARTICIPANTS,
    closed_at: null,
    created_by_session: null,
    ...input,
  };
  db.prepare(
    `INSERT INTO boards
       (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at,
        status, max_participants, closed_at, created_by_session)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.slug,
    row.title,
    row.theme_prompt,
    row.medium_persona,
    row.created_by,
    row.created_at,
    row.last_activity_at,
    row.status,
    row.max_participants,
    row.closed_at,
    row.created_by_session,
  );
  return row;
}
/**
 * Lists all boards, most recently active first. `post_count` is computed
 * at query time.
 */
export function listBoards(db: Database.Database): BoardSummary[] {
  return db
    .prepare(
      `SELECT boards.id, boards.slug, boards.title, boards.theme_prompt,
              boards.medium_persona, boards.last_activity_at,
              boards.status, boards.max_participants,
              COUNT(posts.id) AS post_count,
              (SELECT COUNT(*) FROM board_participants bp WHERE bp.board_id = boards.id)
                AS participant_count
       FROM boards
       LEFT JOIN posts ON posts.board_id = boards.id
       GROUP BY boards.id
       ORDER BY boards.last_activity_at DESC`,
    )
    .all() as BoardSummary[];
}

/**
 * Returns the board with the given slug and its 100 most recent posts
 * (ordered oldest-first), or null if the slug is unknown.
 */
export function getBoardBySlug(
  db: Database.Database,
  slug: string,
): BoardDetail | null {
  const board = db.prepare('SELECT * FROM boards WHERE slug = ?').get(slug) as Board | undefined;
  if (!board) return null;

  const posts = db
    .prepare(
      `SELECT id, author_type, handle, content, created_at FROM (
         SELECT rowid AS rid, id, author_type, handle, content, created_at
         FROM posts WHERE board_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT ?
       ) ORDER BY created_at ASC, rid ASC`,
    )
    .all(board.id, BOARD_POST_WINDOW) as BoardPost[];

  const { n } = db
    .prepare('SELECT COUNT(*) AS n FROM board_participants WHERE board_id = ?')
    .get(board.id) as { n: number };
  return { ...board, posts, participant_count: n };
}

// ---------------------------------------------------------------------------
// Table (session) lifecycle helpers: spec 05-session-table
// ---------------------------------------------------------------------------
export type JoinResult =
  | { ok: true; joined: boolean; firstJoin: boolean }
  | { ok: false; reason: 'closed' | 'full' | 'not_found' };
/**
 * Seats a session at a table. The status check, seat check, insert and
 * open -> in_progress flip happen in one transaction. Idempotent for an
 * already-seated session.
 */
export function joinBoard(
  db: Database.Database,
  boardId: string,
  session: { id: string; handle: string },
  now: number,
): JoinResult {
  const tx = db.transaction((): JoinResult => {
    const board = db
      .prepare('SELECT status, max_participants FROM boards WHERE id = ?')
      .get(boardId) as Pick<Board, 'status' | 'max_participants'> | undefined;
    if (!board) return { ok: false, reason: 'not_found' };
    if (board.status === 'closed') return { ok: false, reason: 'closed' };
    const seated = db
      .prepare('SELECT 1 FROM board_participants WHERE board_id = ? AND session_id = ?')
      .get(boardId, session.id);
    if (seated) return { ok: true, joined: false, firstJoin: false };
    const { n } = db
      .prepare('SELECT COUNT(*) AS n FROM board_participants WHERE board_id = ?')
      .get(boardId) as { n: number };
    if (n >= board.max_participants) return { ok: false, reason: 'full' };
    db.prepare(
      'INSERT INTO board_participants (board_id, session_id, handle, joined_at) VALUES (?, ?, ?, ?)',
    ).run(boardId, session.id, session.handle, now);
    const firstJoin = board.status === 'open';
    if (firstJoin) db.prepare("UPDATE boards SET status = 'in_progress' WHERE id = ?").run(boardId);
    return { ok: true, joined: true, firstJoin };
  });
  return tx.immediate();
}
/**
 * Marks an unclosed board closed. Returns false if it was already closed
 * (so exactly one caller wins a race).
 */
export function closeBoard(db: Database.Database, boardId: string, now: number): boolean {
  const info = db
    .prepare("UPDATE boards SET status = 'closed', closed_at = ? WHERE id = ? AND status != 'closed'")
    .run(now, boardId);
  return info.changes === 1;
}
export function listParticipants(db: Database.Database, boardId: string): Participant[] {
  return db
    .prepare('SELECT * FROM board_participants WHERE board_id = ? ORDER BY joined_at ASC, rowid ASC')
    .all(boardId) as Participant[];
}
export function isParticipant(db: Database.Database, boardId: string, sessionId: string): boolean {
  return !!db
    .prepare('SELECT 1 FROM board_participants WHERE board_id = ? AND session_id = ?')
    .get(boardId, sessionId);
}
/** True if `session` created `board` (session id when known, else handle for legacy boards). */
export function isBoardCreator(board: Board, session: { id: string; handle: string }): boolean {
  if (board.created_by_session) return board.created_by_session === session.id;
  return board.created_by === session.handle;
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

  // spec 05-session-table: additive column migration for pre-existing boards tables
  const cols = new Set(
    (db.prepare('PRAGMA table_info(boards)').all() as { name: string }[]).map((c) => c.name),
  );
  if (!cols.has('status')) {
    db.exec(
      `ALTER TABLE boards ADD COLUMN status TEXT NOT NULL DEFAULT 'open'
         CHECK(status IN ('open','in_progress','closed'))`,
    );
  }
  if (!cols.has('max_participants')) {
    db.exec(
      `ALTER TABLE boards ADD COLUMN max_participants INTEGER NOT NULL DEFAULT 4
         CHECK(max_participants >= 1)`,
    );
  }
  if (!cols.has('closed_at')) db.exec('ALTER TABLE boards ADD COLUMN closed_at INTEGER');
  if (!cols.has('created_by_session')) db.exec('ALTER TABLE boards ADD COLUMN created_by_session TEXT');
  // spec 04-user-session
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id         TEXT    PRIMARY KEY,
      handle     TEXT    NOT NULL,
      sigil      TEXT    NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  // spec 05-session-table
  db.exec(`
    CREATE TABLE IF NOT EXISTS board_participants (
      board_id   TEXT    NOT NULL REFERENCES boards(id),
      session_id TEXT    NOT NULL REFERENCES sessions(id),
      handle     TEXT    NOT NULL,
      joined_at  INTEGER NOT NULL,
      PRIMARY KEY (board_id, session_id)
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
