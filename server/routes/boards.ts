import { Router } from 'express';
import type { RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { randomInt, randomUUID } from 'node:crypto';
import {
  closeBoard,
  DEFAULT_MAX_PARTICIPANTS,
  getBoardBySlug,
  insertBoard,
  isBoardCreator,
  isParticipant,
  joinBoard,
  findBoardByJoinCode,
  listBoardsForScope,
  listParticipants,
  setVisibility,
  MAX_PARTICIPANTS_LIMIT,
} from '../db/schema.js';
import type { Board, BoardScope, BoardVisibility, Post } from '../db/schema.js';
import { generateJoinCode, normaliseJoinCode } from '../lib/join-code.js';
import { checkJoinCodeLimit } from '../realtime/rate-limiter.js';
import { generateOpeningPost } from '../medium/opening-post.js';
import { triggerEpilogue } from '../medium/orchestrator.js';
import { broadcastToBoard } from '../realtime/broadcast.js';

export type GenerateOpeningPost = (board: Board) => Promise<Post | null>;
export type RequestEpilogue = (boardId: string) => void;

const MAX_TITLE = 200;
const MAX_THEME = 200;
const MAX_PERSONA = 500;
const MAX_SLUG_RETRIES = 5;
const SUFFIX_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Drops `created_by_session`: a session id is a bearer token and must never leave the server. */
function publicBoard<T extends { created_by_session?: unknown; join_code?: unknown }>(
  board: T,
): Omit<T, 'created_by_session' | 'join_code'> {
  const { created_by_session: _omit, join_code: _code, ...rest } = board;
  return rest;
}

/** Lowercase, collapse non-alphanumeric runs to `-`, trim edge dashes. */
export function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'board';
}

export function randomSuffix(): string {
  let out = '';
  for (let i = 0; i < 6; i++) out += SUFFIX_CHARS[randomInt(SUFFIX_CHARS.length)];
  return out;
}

export function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}

function validateBody(body: unknown): { error: string } | { value: { title: string; theme_prompt: string; medium_persona: string; max_participants: number; visibility: BoardVisibility } } {
  const b = (body ?? {}) as Record<string, unknown>;
  const { title, theme_prompt, medium_persona } = b;
  if (typeof title !== 'string' || title.length < 1 || title.length > MAX_TITLE) {
    return { error: `title must be between 1 and ${MAX_TITLE} characters` };
  }
  if (typeof theme_prompt !== 'string' || theme_prompt.length < 1 || theme_prompt.length > MAX_THEME) {
    return { error: `theme_prompt must be between 1 and ${MAX_THEME} characters` };
  }
  if (typeof medium_persona !== 'string' || medium_persona.length < 1 || medium_persona.length > MAX_PERSONA) {
    return { error: `medium_persona must be between 1 and ${MAX_PERSONA} characters` };
  }
  let max_participants = DEFAULT_MAX_PARTICIPANTS;
  if (b.max_participants !== undefined) {
    const m = b.max_participants;
    if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > MAX_PARTICIPANTS_LIMIT) {
      return { error: `max_participants must be an integer between 1 and ${MAX_PARTICIPANTS_LIMIT}` };
    }
    max_participants = m;
  }
  let visibility: BoardVisibility = 'private';
  if (b.visibility !== undefined) {
    if (b.visibility !== 'private' && b.visibility !== 'public') {
      return { error: "visibility must be 'private' or 'public'" };
    }
    visibility = b.visibility;
  }
  return { value: { title, theme_prompt, medium_persona, max_participants, visibility } };
}

/**
 * Creates the router for the boards endpoints. `requireSession` guards
 * `POST /boards`; `generateOpening` is injectable so tests can stub the Medium.
 */
export function makeBoardsRouter(
  db: Database.Database,
  requireSession: RequestHandler,
  generateOpening: GenerateOpeningPost = generateOpeningPost,
  requestEpilogue: RequestEpilogue = triggerEpilogue,
  /** Attaches `req.session` when present but never rejects (public Lobby reads). */
  optionalSession: RequestHandler = (_req, _res, next) => next(),
): Router {
  const router = Router();

  router.post('/boards', requireSession, async (req, res) => {
    const session = req.session;
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const parsed = validateBody(req.body);
    if ('error' in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const { title, theme_prompt, medium_persona, max_participants, visibility } = parsed.value;

    const baseSlug = slugify(title);
    const now = Date.now();
    let board: Board | null = null;

    let joinCode = '';
    for (let attempt = 0; attempt <= MAX_SLUG_RETRIES; attempt++) {
      const slug = attempt === 0 ? baseSlug : `${baseSlug}-${randomSuffix()}`;
      joinCode = generateJoinCode('SEANCE');
      try {
        board = insertBoard(db, {
          id: randomUUID(),
          slug,
          title,
          theme_prompt,
          medium_persona,
          created_by: session.handle,
          created_at: now,
          last_activity_at: now,
          max_participants,
          created_by_session: session.id,
          visibility,
          join_code: joinCode,
        });
        break;
      } catch (err) {
        if (!isUniqueViolation(err)) {
          res.status(500).json({ error: 'Internal server error' });
          return;
        }
      }
    }

    if (!board) {
      res.status(500).json({ error: 'Could not generate a unique slug' });
      return;
    }

    // The Medium opens when the first participant joins, not at creation
    // (spec 05-session-table, Requirement 3.2).
    res.status(201).json({ board: publicBoard(board), join_code: joinCode, opening_post: null });
  });

  router.post('/boards/:slug/join', requireSession, (req, res) => {
    const session = req.session;
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const found = getBoardBySlug(db, req.params.slug);
    if (!found) {
      res.status(404).json({ error: 'Board not found' });
      return;
    }
    const result = joinBoard(db, found.id, session, Date.now());
    if (!result.ok) {
      if (result.reason === 'closed') res.status(409).json({ error: 'Table is closed' });
      else if (result.reason === 'full') res.status(409).json({ error: 'Table is full' });
      else res.status(404).json({ error: 'Board not found' });
      return;
    }
    const board = getBoardBySlug(db, req.params.slug)!;
    const { posts: _posts, ...meta } = publicBoard(board);
    const participants = listParticipants(db, board.id).map((p) => ({
      handle: p.handle,
      joined_at: p.joined_at,
    }));
    res.status(200).json({ board: meta, participants });
    if (result.joined) {
      broadcastToBoard(board.id, {
        type: 'PARTICIPANT_JOINED',
        handle: session.handle,
        participant_count: board.participant_count,
        status: board.status,
      });
    }
    if (result.firstJoin) {
      // Fire and forget: the join never waits on, or fails because of, the Medium.
      try {
        Promise.resolve(generateOpening(board)).catch(() => {});
      } catch {
        // swallow
      }
    }
  });

  router.post('/boards/:slug/close', requireSession, (req, res) => {
    const session = req.session;
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const board = getBoardBySlug(db, req.params.slug);
    if (!board) {
      res.status(404).json({ error: 'Board not found' });
      return;
    }
    if (!isBoardCreator(board, session)) {
      res.status(403).json({ error: 'Only the creator may snuff the candle' });
      return;
    }
    // Close first so no human post can land after the status change (Req 4.3).
    if (!closeBoard(db, board.id, Date.now())) {
      res.status(409).json({ error: 'Table is already closed' });
      return;
    }
    res.status(202).json({ status: 'closed' });
    broadcastToBoard(board.id, { type: 'BOARD_CLOSED' });
    try {
      requestEpilogue(board.id);
    } catch {
      // the board stays closed even if the epilogue cannot be requested
    }
  });

  // Join by code (spec 06 Req 3.3). Uniform 404 for unknown codes and closed tables the caller is not part of.
  router.post('/boards/join-code', requireSession, (req, res) => {
    const session = req.session;
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (!checkJoinCodeLimit(session.id)) {
      res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.' });
      return;
    }
    const code = normaliseJoinCode((req.body as { code?: unknown } | undefined)?.code);
    const found = code ? findBoardByJoinCode(db, code) : null;
    if (!found || (found.status === 'closed' && !isParticipant(db, found.id, session.id))) {
      res.status(404).json({ error: 'No table answers to that code' });
      return;
    }
    if (found.status === 'closed') {
      res.status(200).json({ slug: found.slug });
      return;
    }
    const result = joinBoard(db, found.id, session, Date.now());
    if (!result.ok) {
      if (result.reason === 'full') res.status(409).json({ error: 'Table is full' });
      else res.status(404).json({ error: 'No table answers to that code' });
      return;
    }
    res.status(200).json({ slug: found.slug });
    const board = getBoardBySlug(db, found.slug)!;
    if (result.joined) {
      broadcastToBoard(board.id, {
        type: 'PARTICIPANT_JOINED',
        handle: session.handle,
        participant_count: board.participant_count,
        status: board.status,
      });
    }
    if (result.firstJoin) {
      try {
        Promise.resolve(generateOpening(board)).catch(() => {});
      } catch {
        // swallow
      }
    }
  });
  router.patch('/boards/:slug', requireSession, (req, res) => {
    const session = req.session;
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const board = getBoardBySlug(db, req.params.slug);
    if (!board) {
      res.status(404).json({ error: 'Board not found' });
      return;
    }
    if (!isBoardCreator(board, session)) {
      res.status(403).json({ error: 'Only the host may change visibility' });
      return;
    }
    const v = (req.body as { visibility?: unknown } | undefined)?.visibility;
    if (v !== 'private' && v !== 'public') {
      res.status(400).json({ error: "visibility must be 'private' or 'public'" });
      return;
    }
    if (board.status === 'closed') {
      res.status(409).json({ error: 'Table is closed' });
      return;
    }
    setVisibility(db, board.id, v);
    res.status(200).json({ visibility: v });
  });
  // Lobby lists (spec 06 Req 5). No scope means `public`, never every board.
  router.get('/boards', optionalSession, (req, res) => {
    const raw = req.query.scope;
    const scope = (raw === undefined ? 'public' : raw) as BoardScope;
    if (scope !== 'mine' && scope !== 'public' && scope !== 'archived') {
      res.status(400).json({ error: 'scope must be mine, public or archived' });
      return;
    }
    if (scope !== 'public' && !req.session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    res.status(200).json(listBoardsForScope(db, scope, req.session?.id ?? null));
  });

  router.get('/boards/:slug', (req, res) => {
    const board = getBoardBySlug(db, req.params.slug);
    if (!board) {
      res.status(404).json({ error: 'Board not found' });
      return;
    }
    res.status(200).json(publicBoard(board));
  });

  // The viewer's own role at this table. Needs a session; exposes no ids.
  router.get('/boards/:slug/me', requireSession, (req, res) => {
    const session = req.session;
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const board = getBoardBySlug(db, req.params.slug);
    if (!board) {
      res.status(404).json({ error: 'Board not found' });
      return;
    }
    const participant = isParticipant(db, board.id, session.id);
    const creator = isBoardCreator(board, session);
    res.status(200).json({
      is_participant: participant,
      is_creator: creator,
      visibility: board.visibility,
      // The code is a capability: only the Host and seated players see it (spec 06 Req 3.5).
      join_code: participant || creator ? board.join_code : null,
    });
  });

  return router;
}
