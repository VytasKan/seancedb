// Medium orchestrator: concurrency lock, pacing, and the trigger pipeline.
// Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 3.4, 4.1, 4.2, 5.1, 5.2
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { getRecentPosts, insertPost } from '../db/schema.js';
import type { Board, Post } from '../db/schema.js';
import { broadcastMediumChanneling, broadcastToBoard } from '../realtime/broadcast.js';
import { assemblePrompt, assembleEpiloguePrompt } from './prompt.js';
import { callAgent } from './agent.js';
import { truncateToSentence } from './truncate.js';

export const PACING_INTERVAL_MS = 30_000;
const MAX_CONTEXT_POSTS = 12;
const MAX_CONTENT_CHARS = 600;
const MAX_HANDLE_CHARS = 24;

/** Boards with an active Medium run (concurrency lock). */
const activeBoardIds = new Set<string>();
/** boardId -> Unix ms of the last completed Medium post. */
const lastTriggerAt = new Map<string, number>();

let mediumDb: Database.Database | null = null;

/** Provides the SQLite handle the Medium reads and writes. Call once at startup. */
export function configureMedium(db: Database.Database | null): void {
  mediumDb = db;
}

/** The trigger-call post: a persisted Post plus the in-memory summon flag. */
export type TriggerPost = Post & { summon?: boolean };

/**
 * Runs one Medium trigger and resolves when finished. Never rejects.
 */
export async function runMedium(boardId: string, post: TriggerPost): Promise<void> {
  // 1. Concurrency drop.
  if (activeBoardIds.has(boardId)) return;

  // 2. Pacing skip.
  if (!post.summon && !post.content.endsWith('...')) {
    const last = lastTriggerAt.get(boardId);
    if (last !== undefined && Date.now() - last < PACING_INTERVAL_MS) return;
  }

  // 3. Lock.
  activeBoardIds.add(boardId);
  try {
    const db = mediumDb;
    if (!db) throw new Error('Medium database not configured');

    // 5 (hoisted): the persona for the channeling broadcast comes from the board.
    const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId) as Board | undefined;
    if (!board) throw new Error('Board not found');
    // Closed tables are silent; only the epilogue may speak (spec 05, Req 5.3).
    if (board.status === 'closed') return;

    // 4.
    broadcastMediumChanneling(boardId, true, board.medium_persona);

    // 6-7.
    const recentPosts = getRecentPosts(db, boardId, MAX_CONTEXT_POSTS);
    const prompt = assemblePrompt(board, recentPosts);

    // 8.
    const rawText = await callAgent(prompt, boardId);

    // 9.
    if (rawText && rawText.trim() !== '' && !isClosed(db, boardId)) {
      const content = truncateToSentence(rawText, MAX_CONTENT_CHARS);
      const handle = board.medium_persona.slice(0, MAX_HANDLE_CHARS);
      const created = insertPost(db, {
        id: randomUUID(),
        board_id: boardId,
        author_type: 'medium',
        handle,
        content,
        created_at: Date.now(),
      });
      broadcastToBoard(boardId, { type: 'POST_CREATED', post: created });
      lastTriggerAt.set(boardId, Date.now());
    }
  } catch (err) {
    console.error('[medium] trigger failed', {
      boardId,
      errorClass: err instanceof Error ? err.constructor.name : typeof err,
    });
  } finally {
    // 10-11. Each runs exactly once on every path after the lock is acquired.
    try {
      broadcastMediumChanneling(boardId, false);
    } catch {
      // never let a broadcast failure leak the lock
    }
    activeBoardIds.delete(boardId);
  }
}

function isClosed(db: Database.Database, boardId: string): boolean {
  const row = db.prepare('SELECT status FROM boards WHERE id = ?').get(boardId) as
    | { status: string }
    | undefined;
  return row?.status === 'closed';
}

export const EPILOGUE_LOCK_WAIT_MS = 90_000;
const EPILOGUE_POLL_MS = 250;

/**
 * Speaks the closing epilogue for a board that has just been closed. Waits for
 * any in-flight Medium run to finish (so the epilogue is the last post), skips
 * pacing, and is allowed to post on a closed board. Never rejects.
 */
export async function runEpilogue(boardId: string): Promise<void> {
  const deadline = Date.now() + EPILOGUE_LOCK_WAIT_MS;
  while (activeBoardIds.has(boardId)) {
    if (Date.now() > deadline) return;
    await new Promise((r) => setTimeout(r, EPILOGUE_POLL_MS));
  }
  activeBoardIds.add(boardId);
  try {
    const db = mediumDb;
    if (!db) throw new Error('Medium database not configured');
    const board = db.prepare('SELECT * FROM boards WHERE id = ?').get(boardId) as Board | undefined;
    if (!board) throw new Error('Board not found');
    broadcastMediumChanneling(boardId, true, board.medium_persona);
    const prompt = assembleEpiloguePrompt(board, getRecentPosts(db, boardId, MAX_CONTEXT_POSTS));
    const rawText = await callAgent(prompt, boardId);
    if (rawText && rawText.trim() !== '') {
      const created = insertPost(db, {
        id: randomUUID(),
        board_id: boardId,
        author_type: 'medium',
        handle: board.medium_persona.slice(0, MAX_HANDLE_CHARS),
        content: truncateToSentence(rawText, MAX_CONTENT_CHARS),
        created_at: Date.now(),
      });
      broadcastToBoard(boardId, { type: 'POST_CREATED', post: created });
    }
  } catch (err) {
    console.error('[medium] epilogue failed', {
      boardId,
      errorClass: err instanceof Error ? err.constructor.name : typeof err,
    });
  } finally {
    try {
      broadcastMediumChanneling(boardId, false);
    } catch {
      // never let a broadcast failure leak the lock
    }
    activeBoardIds.delete(boardId);
  }
}

/** Fire-and-forget epilogue. Never throws. */
export function triggerEpilogue(boardId: string): void {
  try {
    runEpilogue(boardId).catch(() => {});
  } catch {
    // swallow
  }
}

/** Fire-and-forget entry point. Never throws. */
export function triggerMedium(boardId: string, post: TriggerPost): void {
  try {
    runMedium(boardId, post).catch(() => {});
  } catch {
    // swallow
  }
}

/** Test-only: clears the lock set and pacing map. */
export function __resetMediumStateForTests(): void {
  activeBoardIds.clear();
  lastTriggerAt.clear();
  mediumDb = null;
}
