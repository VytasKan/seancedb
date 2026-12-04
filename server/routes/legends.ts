import { Router } from 'express';
import type { RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { createSeatedBoard } from '../db/schema.js';
import type { Board, Post } from '../db/schema.js';
import { getLegend, LEGENDS } from '../db/legends.js';
import { generateJoinCode } from '../lib/join-code.js';
import { generateOpeningPost } from '../medium/opening-post.js';
import { isUniqueViolation, randomSuffix, slugify } from './boards.js';

const MAX_RETRIES = 5;

/** Legends catalogue and one-click start (spec 06-legend-templates). */
export function makeLegendsRouter(
  db: Database.Database,
  requireSession: RequestHandler,
  generateOpening: (board: Board) => Promise<Post | null> = generateOpeningPost,
): Router {
  const router = Router();

  // The persona stays server-side (Req 1.2).
  router.get('/legends', (_req, res) => {
    res.status(200).json(LEGENDS.map(({ key, title, blurb }) => ({ key, title, blurb })));
  });

  router.post('/legends/:key/start', requireSession, (req, res) => {
    const session = req.session;
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const legend = getLegend(req.params.key);
    if (!legend) {
      res.status(404).json({ error: 'Legend not found' });
      return;
    }
    const baseSlug = slugify(legend.title);
    const now = Date.now();
    let board: Board | null = null;
    let joinCode = '';
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      // Every start gets its own slug, so two starts never share a table (Req 2.5).
      const slug = `${baseSlug}-${randomSuffix()}`;
      joinCode = generateJoinCode(legend.codeWord);
      try {
        board = createSeatedBoard(
          db,
          {
            id: randomUUID(),
            slug,
            title: legend.title,
            theme_prompt: legend.theme_prompt,
            medium_persona: legend.medium_persona,
            created_by: session.handle,
            created_at: now,
            last_activity_at: now,
            visibility: 'private',
            join_code: joinCode,
          },
          session,
        );
        break;
      } catch (err) {
        if (!isUniqueViolation(err)) {
          res.status(500).json({ error: 'Internal server error' });
          return;
        }
      }
    }
    if (!board) {
      res.status(500).json({ error: 'Could not generate a unique table' });
      return;
    }
    const { created_by_session: _s, join_code: _c, ...publicBoard } = board;
    res.status(201).json({ board: { ...publicBoard, participant_count: 1 }, join_code: joinCode });
    // Fire and forget: a Medium failure never fails the start (Req 2.6).
    try {
      Promise.resolve(generateOpening(board)).catch(() => {});
    } catch {
      // swallow
    }
  });

  return router;
}
