import { Router } from 'express';
import type Database from 'better-sqlite3';
import { v4 as uuidv4 } from 'uuid';
import { insertSession, updateSessionHandle } from '../db/schema.js';
import { resolveSession, makeRequireSession } from '../lib/session-middleware.js';

// ---------------------------------------------------------------------------
// Optional broadcast import — spec 02 may not be implemented yet
// ---------------------------------------------------------------------------

let updatePresenceHandle: ((sessionId: string, handle: string) => void) | null = null;
try {
  // broadcast.ts is added by spec 02; guard so this module loads cleanly without it
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore — module may not exist until spec 02 is implemented
  const mod = await import('../realtime/broadcast.js'); // eslint-disable-line
  updatePresenceHandle = (mod as unknown as { updatePresenceHandle?: (sessionId: string, handle: string) => void }).updatePresenceHandle ?? null;
} catch {
  console.warn('[sessions] realtime/broadcast.ts not found — presence broadcast disabled');
}

// ---------------------------------------------------------------------------
// Wordlists
// ---------------------------------------------------------------------------

const SPOOKY_ADJECTIVES = [
  'Spectral',
  'Phantom',
  'Eerie',
  'Cursed',
  'Hollow',
  'Wraith',
  'Sinister',
  'Cryptic',
  'Ominous',
  'Haunted',
  'Macabre',
  'Eldritch',
  'Ghastly',
  'Sepulchral',
  'Foreboding',
];

const SIGILS = [
  '👁',
  '🕯',
  '🌙',
  '⚰',
  '🕸',
  '🦇',
  '🌑',
  '💀',
  '🌿',
  '🔮',
  '⛧',
  '☽',
  '🗝',
  '🕰',
  '🪦',
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function randomItem<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function generateHandle(): string {
  return `${randomItem(SPOOKY_ADJECTIVES)}_${randomInt(100, 999)}`;
}

function generateSigil(): string {
  return randomItem(SIGILS);
}

// ---------------------------------------------------------------------------
// Router factory
// ---------------------------------------------------------------------------

const HANDLE_REGEX = /^[a-zA-Z0-9_]{2,24}$/;

/**
 * Creates and returns the Express router for all `/api/sessions` endpoints.
 */
export function makeSessionsRouter(db: Database.Database): Router {
  const router = Router();
  const requireSession = makeRequireSession(db);

  // -------------------------------------------------------------------------
  // POST /api/sessions
  // Mints a new session, sets the HttpOnly cookie, and returns 201 { id, handle, sigil }.
  // -------------------------------------------------------------------------
  router.post('/sessions', (req, res) => {
    const id = uuidv4();
    const handle = generateHandle();
    const sigil = generateSigil();
    const created_at = Date.now();

    insertSession(db, id, handle, sigil, created_at);

    res.cookie('seance_session', id, {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
    });

    res.status(201).json({ id, handle, sigil });
  });

  // -------------------------------------------------------------------------
  // GET /api/sessions/me
  // Resolves session manually (not via middleware) so we can return 401 cleanly.
  // -------------------------------------------------------------------------
  router.get('/sessions/me', async (req, res) => {
    const session = await resolveSession(req, db);
    if (!session) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    res.status(200).json({ id: session.id, handle: session.handle, sigil: session.sigil });
  });

  // -------------------------------------------------------------------------
  // PATCH /api/sessions/me
  // Protected by requireSession. Validates the handle, updates the DB row,
  // and optionally broadcasts the presence update.
  // -------------------------------------------------------------------------
  router.patch('/sessions/me', requireSession, async (req, res) => {
    const { handle } = req.body as { handle?: unknown };

    if (typeof handle !== 'string' || !HANDLE_REGEX.test(handle)) {
      res.status(400).json({ error: 'handle must be 2–24 alphanumeric/underscore characters' });
      return;
    }

    const updated = updateSessionHandle(db, req.session!.id, handle);

    if (updatePresenceHandle) {
      try {
        updatePresenceHandle(updated.id, updated.handle);
      } catch (err) {
        console.error('[sessions] updatePresenceHandle failed:', err);
      }
    }

    res.status(200).json({ id: updated.id, handle: updated.handle, sigil: updated.sigil });
  });

  return router;
}
