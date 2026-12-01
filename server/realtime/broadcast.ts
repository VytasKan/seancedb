import type { WebSocket } from 'ws';
import type { Session } from '../db/schema.js';

// ---------------------------------------------------------------------------
// Module-scope state
// ---------------------------------------------------------------------------

/** Maps boardId → set of open WebSocket connections in that room. */
const rooms: Map<string, Set<WebSocket>> = new Map();

/** Maps boardId → (sessionId → handle) for presence tracking. */
const presence: Map<string, Map<string, string>> = new Map();

/**
 * Maps socket → boardId so `unregisterSocket` can locate the right room
 * without scanning all rooms.
 */
const socketBoard: WeakMap<WebSocket, string> = new WeakMap();

/**
 * Maps socket → sessionId so `unregisterSocket` can remove the correct
 * presence entry.
 */
const socketSession: WeakMap<WebSocket, string> = new WeakMap();

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function getRoom(boardId: string): Set<WebSocket> {
  if (!rooms.has(boardId)) rooms.set(boardId, new Set());
  return rooms.get(boardId)!;
}

function getPresence(boardId: string): Map<string, string> {
  if (!presence.has(boardId)) presence.set(boardId, new Map());
  return presence.get(boardId)!;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

/**
 * Registers a WebSocket connection in a board room and records the session's
 * handle in the presence list. Immediately emits a `PRESENCE_UPDATE` to all
 * sockets in the room.
 */
export function registerSocket(
  boardId: string,
  ws: WebSocket,
  session: Pick<Session, 'id' | 'handle'>,
): void {
  getRoom(boardId).add(ws);
  getPresence(boardId).set(session.id, session.handle);
  socketBoard.set(ws, boardId);
  socketSession.set(ws, session.id);
  broadcastPresenceUpdate(boardId);
}

/**
 * Removes a WebSocket from its board room and presence list. Emits an
 * updated `PRESENCE_UPDATE` to remaining sockets.
 */
export function unregisterSocket(ws: WebSocket): void {
  const boardId = socketBoard.get(ws);
  if (!boardId) return;

  const room = rooms.get(boardId);
  if (room) {
    room.delete(ws);
    if (room.size === 0) rooms.delete(boardId);
  }

  const sessionId = socketSession.get(ws);
  if (sessionId) {
    const presenceMap = presence.get(boardId);
    if (presenceMap) {
      presenceMap.delete(sessionId);
      if (presenceMap.size === 0) presence.delete(boardId);
    }
  }

  broadcastPresenceUpdate(boardId);
}

/**
 * Serialises `payload` as JSON and sends it to every open socket in
 * `boardId`'s room. Each socket receives exactly one copy.
 */
export function broadcastToBoard(boardId: string, payload: object): void {
  const room = rooms.get(boardId);
  if (!room) return;
  const message = JSON.stringify(payload);
  for (const ws of room) {
    ws.send(message);
  }
}

/**
 * Collects all handles currently in `boardId`'s presence list and broadcasts
 * a `PRESENCE_UPDATE` event to all sockets in the room.
 */
export function broadcastPresenceUpdate(boardId: string): void {
  const handles = Array.from(getPresence(boardId).values());
  broadcastToBoard(boardId, { type: 'PRESENCE_UPDATE', handles });
}

/**
 * Broadcasts a `MEDIUM_CHANNELING` event to all sockets in the room.
 * Call with `active: true, persona` at the start and `active: false` at the
 * end (or on failure).
 */
export function broadcastMediumChanneling(
  boardId: string,
  active: boolean,
  persona?: string,
): void {
  if (active) {
    broadcastToBoard(boardId, { type: 'MEDIUM_CHANNELING', active: true, persona });
  } else {
    broadcastToBoard(boardId, { type: 'MEDIUM_CHANNELING', active: false });
  }
}

// ---------------------------------------------------------------------------
// Test-only helpers (never call in production code)
// ---------------------------------------------------------------------------

/**
 * Resets all module-scope state. Used in tests to ensure isolation between
 * test cases. Do not call in production.
 */
export function _resetForTests(): void {
  rooms.clear();
  presence.clear();
}
