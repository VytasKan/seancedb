// In-memory sliding-window rate limiter.
// Key: `${sessionId}:${boardId}` — scopes the limit per session per board.
// No external dependencies; never persisted to SQLite.

const windows: Map<string, number[]> = new Map();

/**
 * Returns `true` if the request is allowed (within the 5-per-10s limit),
 * or `false` if the session has exceeded the limit for this board.
 *
 * Side effect: records the current timestamp when the request is allowed.
 */
export function checkRateLimit(sessionId: string, boardId: string): boolean {
  const key = `${sessionId}:${boardId}`;
  const now = Date.now();
  const cutoff = now - 10_000;

  // Prune timestamps older than the 10-second window.
  const timestamps = (windows.get(key) ?? []).filter((ts) => ts > cutoff);

  if (timestamps.length >= 5) {
    // Store pruned window without adding the new timestamp.
    windows.set(key, timestamps);
    return false;
  }

  timestamps.push(now);
  windows.set(key, timestamps);
  return true;
}

/**
 * Clears the rate-limit window for a given session/board pair.
 * Intended for test teardown only — do not call in production paths.
 */
export function resetRateLimit(sessionId: string, boardId: string): void {
  const key = `${sessionId}:${boardId}`;
  windows.delete(key);
}

// Join-code guessing limit: 10 attempts per session per minute (spec 06-legend-templates Req 3.4).
const codeWindows: Map<string, number[]> = new Map();
export function checkJoinCodeLimit(sessionId: string): boolean {
  const now = Date.now();
  const recent = (codeWindows.get(sessionId) ?? []).filter((ts) => ts > now - 60_000);
  if (recent.length >= 10) {
    codeWindows.set(sessionId, recent);
    return false;
  }
  recent.push(now);
  codeWindows.set(sessionId, recent);
  return true;
}
/** Test teardown only. */
export function resetJoinCodeLimit(sessionId: string): void {
  codeWindows.delete(sessionId);
}
