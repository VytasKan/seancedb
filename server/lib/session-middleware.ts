import type { Request, Response, NextFunction } from 'express';
import type { IncomingMessage } from 'http';
import type Database from 'better-sqlite3';
import { getSessionById } from '../db/schema.js';
import type { Session } from '../db/schema.js';

// ---------------------------------------------------------------------------
// Express Request augmentation
// ---------------------------------------------------------------------------

declare global {
  namespace Express {
    interface Request {
      session?: { id: string; handle: string; sigil: string };
    }
  }
}

// ---------------------------------------------------------------------------
// resolveSession
// ---------------------------------------------------------------------------

/**
 * Reads the session token from the `seance_session` cookie first, then the
 * `X-Seance-Session` header, then the `X-Session-Token` header. Returns the matching Session
 * row, or null if the token is absent or unrecognised.
 */
export async function resolveSession(
  req: Request,
  db: Database.Database,
): Promise<Session | null> {
  // `X-Seance-Session` is what the UI sends inside Kiro Crew: the gateway proxy
  // strips `Cookie` and `X-Session-Token` (04-user-session Amendment A).
  const token: string | undefined =
    (req.cookies as Record<string, string | undefined>)['seance_session'] ??
    (req.headers['x-seance-session'] as string | undefined) ??
    (req.headers['x-session-token'] as string | undefined);

  if (!token) return null;

  return getSessionById(db, token);
}

// ---------------------------------------------------------------------------
// resolveSessionFromIncomingMessage (WebSocket upgrade requests)
// ---------------------------------------------------------------------------

/**
 * Reads the session token from the `seance_session` cookie header first, then
 * falls back to the `X-Session-Token` query parameter. Used for WebSocket
 * upgrade requests that arrive as raw `http.IncomingMessage` objects (not
 * Express `Request`s).
 *
 * Cookie parsing is intentionally minimal — it handles the `name=value` case
 * without depending on `cookie-parser`.
 */
export async function resolveSessionFromIncomingMessage(
  req: IncomingMessage,
  db: Database.Database,
): Promise<Session | null> {
  // 1. Try seance_session cookie from the Cookie header.
  const cookieHeader = req.headers['cookie'] ?? '';
  let token: string | undefined;
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name.trim() === 'seance_session') {
      token = rest.join('=').trim();
      break;
    }
  }

  // 2. Fall back to X-Session-Token query param (useful when WS clients can't
  //    set cookies — e.g. plain WebSocket API in browsers).
  if (!token) {
    const url = req.url ?? '';
    const qIndex = url.indexOf('?');
    if (qIndex !== -1) {
      const params = new URLSearchParams(url.slice(qIndex + 1));
      token = params.get('X-Session-Token') ?? undefined;
    }
  }

  if (!token) return null;
  return getSessionById(db, token);
}

// ---------------------------------------------------------------------------
// requireSession middleware factory
// ---------------------------------------------------------------------------

/**
 * Returns an Express middleware that resolves the session from the request.
 * On success it attaches `req.session` and calls `next()`.
 * On failure it returns `401 { error: "Unauthorized" }` without calling `next()`.
 */
export function makeRequireSession(db: Database.Database) {
  return async function requireSession(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    const session = await resolveSession(req, db);
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    req.session = { id: session.id, handle: session.handle, sigil: session.sigil };
    next();
  };
}

/** Like `makeRequireSession` but continues without a session instead of returning 401. */
export function makeOptionalSession(db: Database.Database) {
  return async function optionalSession(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    const session = await resolveSession(req, db);
    if (session) req.session = { id: session.id, handle: session.handle, sigil: session.sigil };
    next();
  };
}
