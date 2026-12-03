import { Router } from 'express';
import type { RequestHandler } from 'express';
import type Database from 'better-sqlite3';
import { getBoardBySlug } from '../db/schema.js';
import { registerSocket, unregisterSocket } from './broadcast.js';
import type { Subscriber } from './broadcast.js';

/** The gateway cuts a stream that is silent for 60 s; stay well under that. */
export const KEEP_ALIVE_MS = 25_000;

/**
 * Creates the router for `GET /api/boards/:slug/events`, the Server-Sent
 * Events stream the UI uses when hosted behind the Kiro Crew gateway (which
 * does not proxy WebSockets). See 02-real-time-posting Amendment A.
 */
export function makeEventsRouter(db: Database.Database, requireSession: RequestHandler): Router {
  const router = Router();

  router.get('/boards/:slug/events', requireSession, (req, res) => {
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

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const subscriber: Subscriber = {
      send(data: string) {
        res.write(`data: ${data}\n\n`);
      },
    };

    // Open the stream with a comment so proxies forward the headers at once.
    res.write(': connected\n\n');
    registerSocket(board.id, subscriber, session);

    const keepAlive = setInterval(() => {
      res.write(': keep-alive\n\n');
    }, KEEP_ALIVE_MS);

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(keepAlive);
      unregisterSocket(subscriber);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  return router;
}
