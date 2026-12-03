import { Router } from 'express';
import type { RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';
import { getBoardBySlug, insertPost, isParticipant } from '../db/schema.js';
import type { Post } from '../db/schema.js';
import { checkRateLimit } from '../realtime/rate-limiter.js';
import { broadcastToBoard } from '../realtime/broadcast.js';

/** Spec 03 hook. Fire-and-forget; may return a promise. */
export type TriggerMedium = (boardId: string, post: Post & { summon?: boolean }) => unknown;

const MAX_CONTENT_LENGTH = 1000;

/**
 * Creates the router for `POST /api/boards/:slug/posts`.
 * `requireSession` and `triggerMedium` are injected so they can be stubbed.
 */
export function makePostsRouter(
  db: Database.Database,
  requireSession: RequestHandler,
  triggerMedium: TriggerMedium,
): Router {
  const router = Router();

  router.post('/boards/:slug/posts', requireSession, (req, res) => {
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

    if (board.status === 'closed') {
      res.status(409).json({ error: 'The candle is out: this table is closed' });
      return;
    }
    if (!isParticipant(db, board.id, session.id)) {
      res.status(403).json({ error: 'Join the table to take part' });
      return;
    }
    const { content, summon } = (req.body ?? {}) as { content?: unknown; summon?: unknown };
    if (typeof content !== 'string' || content.length < 1 || content.length > MAX_CONTENT_LENGTH) {
      res.status(400).json({ error: `content must be 1–${MAX_CONTENT_LENGTH} characters` });
      return;
    }

    if (!checkRateLimit(session.id, board.id)) {
      res.status(429).json({ error: 'Too many posts' });
      return;
    }

    const post = insertPost(db, {
      id: uuidv4(),
      board_id: board.id,
      author_type: 'human',
      handle: session.handle,
      content,
      created_at: Date.now(),
    });

    res.status(201).json({ post });

    broadcastToBoard(board.id, { type: 'POST_CREATED', post });

    try {
      Promise.resolve(triggerMedium(board.id, { ...post, summon: summon === true })).catch(() => {});
    } catch {
      // swallow: Medium failures must never affect the post flow
    }
  });

  return router;
}
