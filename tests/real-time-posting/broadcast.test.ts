// Feature: 02-real-time-posting, Property 1: No duplicate POST_CREATED delivery

import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as fc from 'fast-check';
import {
  registerSocket,
  unregisterSocket,
  broadcastToBoard,
  _resetForTests,
} from '../../server/realtime/broadcast.js';

// ---------------------------------------------------------------------------
// Minimal WebSocket mock
// ---------------------------------------------------------------------------

/** Creates a mock WebSocket whose `send` method records each call. */
function makeMockWs(): { send: ReturnType<typeof vi.fn>; readyState: number } {
  return {
    send: vi.fn(),
    readyState: 1, // OPEN
  };
}

// ---------------------------------------------------------------------------
// Property 1: No duplicate POST_CREATED delivery
//
// Validates: Requirements 1.2
//
// For any single call to broadcastToBoard, each WebSocket socket registered
// in that board's room SHALL receive exactly one message — no more, no fewer.
// ---------------------------------------------------------------------------

describe('broadcast — Property 1: No duplicate POST_CREATED delivery', () => {
  beforeEach(() => {
    _resetForTests();
  });

  it(
    'each registered socket receives exactly one message per broadcastToBoard call',
    () => {
      fc.assert(
        fc.property(
          // Generate an array of unique-enough sessions to register sockets with
          fc.array(
            fc.record({
              id: fc.string({ minLength: 1 }),
              handle: fc.string({ minLength: 1 }),
            }),
            { minLength: 1 },
          ),
          // Generate a payload that resembles a POST_CREATED event
          fc.record({
            id: fc.string({ minLength: 1 }),
            handle: fc.string({ minLength: 1 }),
          }),
          (sessions, postRecord) => {
            _resetForTests();

            const boardId = 'test-board';
            const mocks = sessions.map(() => makeMockWs());

            // Register every mock socket in the same board room.
            sessions.forEach((session, i) => {
              registerSocket(boardId, mocks[i] as unknown as import('ws').WebSocket, session);
            });

            // Reset send call counts after the PRESENCE_UPDATE calls from registerSocket.
            mocks.forEach((m) => m.send.mockClear());

            // Broadcast one POST_CREATED event.
            const payload = { type: 'POST_CREATED', post: postRecord };
            broadcastToBoard(boardId, payload);

            // Every socket must have received exactly one message.
            for (const mock of mocks) {
              expect(mock.send).toHaveBeenCalledTimes(1);

              // Verify the message content is the correct payload.
              const received = JSON.parse(mock.send.mock.calls[0][0] as string);
              expect(received).toEqual(payload);
            }
          },
        ),
        { numRuns: 100 },
      );
    },
  );

  it('a socket registered in a different board does not receive the broadcast', () => {
    fc.assert(
      fc.property(
        fc.record({
          id: fc.string({ minLength: 1 }),
          handle: fc.string({ minLength: 1 }),
        }),
        fc.record({
          id: fc.string({ minLength: 1 }),
          handle: fc.string({ minLength: 1 }),
        }),
        (sessionA, sessionB) => {
          _resetForTests();

          const boardA = 'board-a';
          const boardB = 'board-b';

          const wsA = makeMockWs();
          const wsB = makeMockWs();

          registerSocket(boardA, wsA as unknown as import('ws').WebSocket, sessionA);
          registerSocket(boardB, wsB as unknown as import('ws').WebSocket, sessionB);

          wsA.send.mockClear();
          wsB.send.mockClear();

          broadcastToBoard(boardA, { type: 'POST_CREATED', post: {} });

          // boardA's socket receives the message
          expect(wsA.send).toHaveBeenCalledTimes(1);
          // boardB's socket must not receive it
          expect(wsB.send).toHaveBeenCalledTimes(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Property 3: Presence consistency after connect/disconnect sequences
//
// Feature: 02-real-time-posting, Property 3: Presence consistency after connect/disconnect sequences
//
// Validates: Requirements 2.1, 2.2
//
// For any sequence of connect/disconnect events across a pool of sessions,
// the PRESENCE_UPDATE payload emitted after the final event SHALL contain
// exactly the set of handles whose sockets are currently open in that board's
// room — no additions, no omissions.
// ---------------------------------------------------------------------------

describe('broadcast — Property 3: Presence consistency after connect/disconnect sequences', () => {
  beforeEach(() => {
    _resetForTests();
  });

  it(
    'PRESENCE_UPDATE handles after a connect/disconnect sequence match the set of open sockets exactly',
    () => {
      // Pool size: each run picks N sessions (1–8) and replays a sequence of
      // 'connect' / 'disconnect' events against them round-robin.
      fc.assert(
        fc.property(
          // Pool of distinct sessions (small to keep sequences tractable)
          fc.array(
            fc.record({
              id: fc.uuid(),
              handle: fc.string({ minLength: 1, maxLength: 20 }),
            }),
            { minLength: 1, maxLength: 8 },
          ).filter(
            // Ensure ids are unique so presence slots don't collide
            (sessions) => new Set(sessions.map((s) => s.id)).size === sessions.length,
          ),
          // Event sequence: each element is an index into the session pool
          fc.array(fc.integer({ min: 0, max: 7 }), { minLength: 0, maxLength: 30 }),
          fc.array(fc.oneof(fc.constant('connect' as const), fc.constant('disconnect' as const)), {
            minLength: 0,
            maxLength: 30,
          }),
          (pool, indices, eventTypes) => {
            _resetForTests();

            const boardId = 'board-p3';

            // Local truth: sessionId → { ws, handle } for currently-open sockets
            const openSockets = new Map<string, { ws: ReturnType<typeof makeMockWs>; handle: string }>();

            // Replay the event sequence; each event targets pool[index % pool.length]
            const len = Math.min(indices.length, eventTypes.length);
            for (let i = 0; i < len; i++) {
              const session = pool[indices[i] % pool.length];
              const eventType = eventTypes[i];

              if (eventType === 'connect') {
                // If already connected, treat as a no-op (same socket stays open)
                if (!openSockets.has(session.id)) {
                  const ws = makeMockWs();
                  registerSocket(
                    boardId,
                    ws as unknown as import('ws').WebSocket,
                    { id: session.id, handle: session.handle },
                  );
                  openSockets.set(session.id, { ws, handle: session.handle });
                }
              } else {
                // disconnect — only unregister if this session is currently open
                const entry = openSockets.get(session.id);
                if (entry) {
                  unregisterSocket(entry.ws as unknown as import('ws').WebSocket);
                  openSockets.delete(session.id);
                }
              }
            }

            // Collect the expected set of handles from our local truth
            const expectedHandles = new Set(Array.from(openSockets.values()).map((e) => e.handle));

            // Collect the last PRESENCE_UPDATE payload received by any open socket
            // (all sockets in the room receive the same broadcast, so we can read
            // from any of them; we also verify they all received the same content)
            if (openSockets.size === 0) {
              // No open sockets — nothing to assert about presence payloads
              return;
            }

            // Find the last PRESENCE_UPDATE from each open socket
            for (const { ws } of openSockets.values()) {
              const calls = ws.send.mock.calls as Array<[string]>;
              // Find the last PRESENCE_UPDATE among all send calls
              let lastPresenceUpdate: { type: string; handles: string[] } | null = null;
              for (const [msg] of calls) {
                const parsed = JSON.parse(msg) as { type: string; handles: string[] };
                if (parsed.type === 'PRESENCE_UPDATE') {
                  lastPresenceUpdate = parsed;
                }
              }

              expect(lastPresenceUpdate).not.toBeNull();
              const actualHandles = new Set(lastPresenceUpdate!.handles);

              // The sets must be identical
              expect(actualHandles).toEqual(expectedHandles);
            }
          },
        ),
        { numRuns: 100 },
      );
    },
  );

  it('handles list is empty after all sessions disconnect', () => {
    _resetForTests();

    const boardId = 'board-p3-empty';
    const sessions = [
      { id: 'sid-1', handle: 'GhostA' },
      { id: 'sid-2', handle: 'GhostB' },
    ];

    const sockets = sessions.map((session) => {
      const ws = makeMockWs();
      registerSocket(boardId, ws as unknown as import('ws').WebSocket, session);
      return { ws, session };
    });

    // Disconnect all
    for (const { ws } of sockets) {
      unregisterSocket(ws as unknown as import('ws').WebSocket);
    }

    // The last PRESENCE_UPDATE broadcast goes to remaining sockets. After
    // everyone disconnects the room is empty, so no sockets receive the
    // final update. We verify by re-connecting a fresh socket and checking
    // the initial PRESENCE_UPDATE it receives has an empty handles list.
    const latecomer = makeMockWs();
    registerSocket(boardId, latecomer as unknown as import('ws').WebSocket, {
      id: 'sid-latecomer',
      handle: 'Latecomer',
    });

    const presenceCalls = (latecomer.send.mock.calls as Array<[string]>)
      .map(([msg]) => JSON.parse(msg) as { type: string; handles: string[] })
      .filter((p) => p.type === 'PRESENCE_UPDATE');

    // The first PRESENCE_UPDATE to the latecomer should only contain 'Latecomer'
    expect(presenceCalls.length).toBeGreaterThanOrEqual(1);
    expect(presenceCalls[presenceCalls.length - 1].handles).toEqual(['Latecomer']);
  });
});
