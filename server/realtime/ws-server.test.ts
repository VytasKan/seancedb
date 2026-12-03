import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import http from 'http';
import { WebSocket } from 'ws';
import { mountWebSocketServer } from './ws-server.js';

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('../lib/session-middleware.js', () => ({
  resolveSessionFromIncomingMessage: vi.fn(),
}));

vi.mock('../db/schema.js', () => ({
  getBoardBySlug: vi.fn(),
}));

vi.mock('./broadcast.js', () => ({
  registerSocket: vi.fn(),
  unregisterSocket: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Import mocked modules so we can configure them per-test
// ---------------------------------------------------------------------------

import { resolveSessionFromIncomingMessage } from '../lib/session-middleware.js';
import { getBoardBySlug } from '../db/schema.js';
import { registerSocket } from './broadcast.js';
import type { Session, Board } from '../db/schema.js';

const mockResolveSession = vi.mocked(resolveSessionFromIncomingMessage);
const mockGetBoardBySlug = vi.mocked(getBoardBySlug);
const mockRegisterSocket = vi.mocked(registerSocket);

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const VALID_SESSION: Session = {
  id: 'sess-1111-2222-3333-444444444444',
  handle: 'Specter_42',
  sigil: '🕯',
  created_at: 1700000000000,
};

const VALID_BOARD: Board = {
  id: 'board-aaaa-bbbb-cccc-dddddddddddd',
  slug: 'haunted-manor',
  title: 'Haunted Manor',
  theme_prompt: 'A dark manor at midnight',
  medium_persona: 'The Duchess',
  created_by: 'Specter_42',
  created_at: 1700000000000,
  last_activity_at: 1700000000000,
};

// ---------------------------------------------------------------------------
// Server helpers
// ---------------------------------------------------------------------------

/** Start a fresh HTTP server on a random port and mount the WebSocket server. */
function startServer(): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer();
    // Pass a dummy db — all db calls go through mocked functions anyway
    mountWebSocketServer(server, {} as never);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Could not obtain port'));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

/** Close the HTTP server. */
function stopServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Open a WebSocket to the test server and wait for it to either receive an
 * open event or a close event (whichever comes first).
 *
 * Returns a promise that resolves to `{ opened, closeCode, closeReason }`.
 */
function connectWs(
  port: number,
  boardSlug: string,
): Promise<{ opened: boolean; closeCode: number; closeReason: string }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}/ws?boardSlug=${boardSlug}`,
    );

    let opened = false;

    ws.on('open', () => {
      opened = true;
      // For the happy-path test we close manually after a short delay so the
      // promise can resolve.  Real tests that expect a close code will get it
      // from the server-initiated close before `open` fires, so this branch
      // should only be reached on the happy-path.
      setTimeout(() => ws.close(), 50);
    });

    ws.on('close', (code, reason) => {
      resolve({
        opened,
        closeCode: code,
        closeReason: reason.toString(),
      });
    });

    // Safety: resolve if the WebSocket errors (e.g. ECONNREFUSED)
    ws.on('error', () => {
      resolve({ opened: false, closeCode: -1, closeReason: 'error' });
    });
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ws-server: WebSocket upgrade handler', () => {
  let server: http.Server;
  let port: number;

  beforeEach(async () => {
    vi.clearAllMocks();
    const result = await startServer();
    server = result.server;
    port = result.port;
  });

  afterEach(async () => {
    await stopServer(server);
  });

  // -------------------------------------------------------------------------
  // 5.2.1 — Valid session + valid slug → registerSocket called, no forced close
  // -------------------------------------------------------------------------

  it('registers the socket when the session is valid and the board exists', async () => {
    mockResolveSession.mockResolvedValue(VALID_SESSION);
    mockGetBoardBySlug.mockReturnValue({ ...VALID_BOARD, posts: [] });

    const result = await connectWs(port, VALID_BOARD.slug);

    // The connection opened successfully
    expect(result.opened).toBe(true);

    // registerSocket was invoked with the resolved board id and session
    expect(mockRegisterSocket).toHaveBeenCalledOnce();
    expect(mockRegisterSocket).toHaveBeenCalledWith(
      VALID_BOARD.id,
      expect.any(Object), // the WebSocket instance
      VALID_SESSION,
    );
  });

  // -------------------------------------------------------------------------
  // 5.2.2 — Missing session → server closes with 4001
  // -------------------------------------------------------------------------

  it('closes with code 4001 and reason "Unauthorized" when session is missing', async () => {
    mockResolveSession.mockResolvedValue(null);
    // getBoardBySlug should NOT be reached — but configure it to return a
    // board anyway so the test would fail loudly if it were called.
    mockGetBoardBySlug.mockReturnValue({ ...VALID_BOARD, posts: [] });

    const result = await connectWs(port, VALID_BOARD.slug);

    expect(result.closeCode).toBe(4001);
    expect(result.closeReason).toBe('Unauthorized');

    // registerSocket must never be called on an unauthorized connection
    expect(mockRegisterSocket).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // 5.2.3 — Valid session + unknown slug → server closes with 4404
  // -------------------------------------------------------------------------

  it('closes with code 4404 and reason "Board not found" when slug is unknown', async () => {
    mockResolveSession.mockResolvedValue(VALID_SESSION);
    mockGetBoardBySlug.mockReturnValue(null); // slug not found

    const result = await connectWs(port, 'unknown-slug');

    expect(result.closeCode).toBe(4404);
    expect(result.closeReason).toBe('Board not found');

    // registerSocket must not be called if the board cannot be resolved
    expect(mockRegisterSocket).not.toHaveBeenCalled();
  });
});
