import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import type Database from 'better-sqlite3';
import { getBoardBySlug } from '../db/schema.js';
import { resolveSessionFromIncomingMessage } from '../lib/session-middleware.js';
import { registerSocket, unregisterSocket } from './broadcast.js';

/**
 * Mounts a WebSocket server on the existing HTTP server instance.
 *
 * Upgrade handling:
 * 1. Parse `boardSlug` from the query string.
 * 2. Resolve the session via `seance_session` cookie or `X-Session-Token`
 *    query parameter using `resolveSessionFromIncomingMessage`.
 * 3. If no valid session: close the WebSocket with code 4001, reason
 *    "Unauthorized". Do NOT call `registerSocket`.
 * 4. Resolve `board_id` from slug. If not found: close with code 4404,
 *    reason "Board not found".
 * 5. Call `registerSocket(boardId, ws, session)`.
 * 6. Attach a `close` handler that calls `unregisterSocket(ws)`.
 */
export function mountWebSocketServer(httpServer: HttpServer, db: Database.Database): void {
  const wss = new WebSocketServer({ server: httpServer });

  wss.on('connection', async (ws: WebSocket, req) => {
    // -----------------------------------------------------------------------
    // 1. Parse boardSlug from query string
    // -----------------------------------------------------------------------
    const url = req.url ?? '';
    const qIndex = url.indexOf('?');
    const params = qIndex !== -1 ? new URLSearchParams(url.slice(qIndex + 1)) : new URLSearchParams();
    const boardSlug = params.get('boardSlug') ?? '';

    // -----------------------------------------------------------------------
    // 2. Resolve session
    // -----------------------------------------------------------------------
    const session = await resolveSessionFromIncomingMessage(req, db);

    if (!session) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    // -----------------------------------------------------------------------
    // 3. Resolve board
    // -----------------------------------------------------------------------
    const board = getBoardBySlug(db, boardSlug);
    if (!board) {
      ws.close(4404, 'Board not found');
      return;
    }

    // -----------------------------------------------------------------------
    // 4. Register the socket and attach cleanup
    // -----------------------------------------------------------------------
    registerSocket(board.id, ws, session);

    ws.on('close', () => {
      unregisterSocket(ws);
    });
  });
}
