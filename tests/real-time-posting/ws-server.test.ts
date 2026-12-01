// Feature: 02-real-time-posting, Property 5: WebSocket auth gate
//
// Validates: Requirements 2.1, 2.3
//
// For any WebSocket upgrade attempt that carries a missing or unrecognised
// session token, the connection SHALL be closed with code 4001 before
// registerSocket is ever called.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { createServer } from 'http';
import type { Server as HttpServer } from 'http';
import WebSocket from 'ws';

// ---------------------------------------------------------------------------
// Module mocks — must be declared before any imports that pull these in
// ---------------------------------------------------------------------------

// Mock resolveSessionFromIncomingMessage to always return null (invalid session)
vi.mock('../../server/lib/session-middleware.js', () => ({
  resolveSessionFromIncomingMessage: vi.fn().mockResolvedValue(null),
  resolveSession: vi.fn().mockResolvedValue(null),
  makeRequireSession: vi.fn(),
}));

// Mock registerSocket so we can assert it was never called
vi.mock('../../server/realtime/broadcast.js', () => ({
  registerSocket: vi.fn(),
  unregisterSocket: vi.fn(),
  broadcastToBoard: vi.fn(),
  broadcastPresenceUpdate: vi.fn(),
  broadcastMediumChanneling: vi.fn(),
  _resetForTests: vi.fn(),
}));

// Mock getBoardBySlug — it doesn't matter what it returns since auth check
// must reject before we ever reach board resolution
vi.mock('../../server/db/schema.js', () => ({
  getBoardBySlug: vi.fn().mockReturnValue({
    id: 'board-id-123',
    slug: 'haunted-parlour',
    title: 'Haunted Parlour',
    theme_prompt: '',
    medium_persona: '',
    created_by: '',
    created_at: 0,
    last_activity_at: 0,
  }),
  getSessionById: vi.fn().mockReturnValue(null),
  initSchema: vi.fn(),
}));

import { mountWebSocketServer } from '../../server/realtime/ws-server.js';
import { registerSocket } from '../../server/realtime/broadcast.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Spins up a fresh HTTP server with the WS server mounted, waits for it to
 * listen on a random port, and returns both the server and the port.
 */
function startServer(): Promise<{ server: HttpServer; port: number }> {
  return new Promise((resolve, reject) => {
    // Use a fresh in-memory DB stub — getBoardBySlug is mocked anyway
    const fakeDb = {} as import('better-sqlite3').Database;
    const server = createServer();
    mountWebSocketServer(server, fakeDb);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Could not determine port'));
        return;
      }
      resolve({ server, port: addr.port });
    });
  });
}

/**
 * Closes the HTTP server and waits for it to fully stop.
 */
function stopServer(server: HttpServer): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

/**
 * Connects a WebSocket client to the given URL and resolves with the close
 * event details (code and reason).
 */
function connectAndAwaitClose(url: string): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timeout = setTimeout(() => {
      ws.terminate();
      reject(new Error('Timed out waiting for close event'));
    }, 2000);

    ws.on('close', (code, reasonBuf) => {
      clearTimeout(timeout);
      resolve({ code, reason: reasonBuf.toString() });
    });

    ws.on('error', (err) => {
      clearTimeout(timeout);
      // An ECONNRESET after close is normal; treat connection errors the same
      // way as a close — they still mean the server rejected the socket.
      reject(err);
    });
  });
}

// ---------------------------------------------------------------------------
// Property 5: WebSocket auth gate
//
// **Validates: Requirements 2.3**
//
// For any token value (including undefined / missing), if resolveSession
// returns null the upgrade MUST be closed with code 4001 and registerSocket
// MUST NOT be called.
// ---------------------------------------------------------------------------

describe('ws-server — Property 5: WebSocket auth gate', () => {
  let server: HttpServer;
  let port: number;

  beforeEach(async () => {
    vi.clearAllMocks();
    ({ server, port } = await startServer());
  });

  afterEach(async () => {
    await stopServer(server);
  });

  it(
    'closes with code 4001 for any token value when resolveSession returns null',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          // Any token value: undefined/missing or an arbitrary string
          fc.oneof(fc.constant(undefined), fc.string()),
          async (token) => {
            vi.clearAllMocks();

            // Build the WebSocket URL — if there's a token, pass it as a query param
            const url =
              token !== undefined
                ? `ws://127.0.0.1:${port}/ws?boardSlug=haunted-parlour&X-Session-Token=${encodeURIComponent(token)}`
                : `ws://127.0.0.1:${port}/ws?boardSlug=haunted-parlour`;

            const { code } = await connectAndAwaitClose(url);

            // The close code must always be 4001 (Unauthorized)
            expect(code).toBe(4001);

            // registerSocket must never be called for an invalid/missing session
            expect(registerSocket).not.toHaveBeenCalled();
          },
        ),
        { numRuns: 100 },
      );
    },
    // Allow ample time for 100 real network round-trips
    { timeout: 60_000 },
  );
});
