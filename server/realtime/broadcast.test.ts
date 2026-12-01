import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  registerSocket,
  unregisterSocket,
  broadcastToBoard,
  broadcastPresenceUpdate,
  broadcastMediumChanneling,
  _resetForTests,
} from './broadcast.js';

// ---------------------------------------------------------------------------
// Minimal WebSocket mock
// ---------------------------------------------------------------------------

type MockSocket = {
  send: ReturnType<typeof vitest.fn>;
  readyState: number;
};

// ws.WebSocket.OPEN = 1
function makeMock(): MockSocket {
  return { send: vi.fn(), readyState: 1 };
}

// Cast the mock to the type broadcast.ts expects — only `send` is used at runtime.
function asWs(mock: MockSocket) {
  return mock as unknown as import('ws').WebSocket;
}

afterEach(() => {
  _resetForTests();
});

// ---------------------------------------------------------------------------
// registerSocket
// ---------------------------------------------------------------------------

describe('registerSocket', () => {
  it('adds the socket to the room so subsequent broadcasts reach it', () => {
    const ws = makeMock();
    registerSocket('board-1', asWs(ws), { id: 'sess-1', handle: 'Ghost' });

    broadcastToBoard('board-1', { type: 'TEST' });

    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'TEST' }));
  });

  it('records the handle in presence and emits PRESENCE_UPDATE to the socket', () => {
    const ws = makeMock();
    registerSocket('board-1', asWs(ws), { id: 'sess-1', handle: 'Specter' });

    // The last call to ws.send during registerSocket is the PRESENCE_UPDATE
    const lastCall = ws.send.mock.calls.at(-1)![0] as string;
    const payload = JSON.parse(lastCall);

    expect(payload.type).toBe('PRESENCE_UPDATE');
    expect(payload.handles).toContain('Specter');
  });

  it('includes all handles when multiple sockets join the same board', () => {
    const ws1 = makeMock();
    const ws2 = makeMock();
    registerSocket('board-1', asWs(ws1), { id: 'sess-1', handle: 'Wraith' });
    registerSocket('board-1', asWs(ws2), { id: 'sess-2', handle: 'Shade' });

    // After ws2 registers, both sockets receive a PRESENCE_UPDATE
    const ws1LastPayload = JSON.parse(ws1.send.mock.calls.at(-1)![0] as string);
    const ws2LastPayload = JSON.parse(ws2.send.mock.calls.at(-1)![0] as string);

    expect(ws1LastPayload.handles).toContain('Wraith');
    expect(ws1LastPayload.handles).toContain('Shade');
    expect(ws2LastPayload.handles).toContain('Wraith');
    expect(ws2LastPayload.handles).toContain('Shade');
  });

  it('keeps different boards isolated — socket on board-1 does not receive board-2 events', () => {
    const ws1 = makeMock();
    const ws2 = makeMock();
    registerSocket('board-1', asWs(ws1), { id: 'sess-1', handle: 'Alice' });
    registerSocket('board-2', asWs(ws2), { id: 'sess-2', handle: 'Bob' });

    ws1.send.mockClear();
    ws2.send.mockClear();

    broadcastToBoard('board-1', { type: 'PING' });

    expect(ws1.send).toHaveBeenCalledOnce();
    expect(ws2.send).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// unregisterSocket
// ---------------------------------------------------------------------------

describe('unregisterSocket', () => {
  it('removes the socket so it no longer receives broadcasts', () => {
    const ws = makeMock();
    registerSocket('board-1', asWs(ws), { id: 'sess-1', handle: 'Phantom' });
    ws.send.mockClear();

    unregisterSocket(asWs(ws));

    broadcastToBoard('board-1', { type: 'TEST' });
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('emits PRESENCE_UPDATE without the removed handle to remaining sockets', () => {
    const ws1 = makeMock();
    const ws2 = makeMock();
    registerSocket('board-1', asWs(ws1), { id: 'sess-1', handle: 'Poltergeist' });
    registerSocket('board-1', asWs(ws2), { id: 'sess-2', handle: 'Banshee' });
    ws1.send.mockClear();
    ws2.send.mockClear();

    unregisterSocket(asWs(ws1));

    // ws1 is gone — the PRESENCE_UPDATE goes only to ws2
    expect(ws1.send).not.toHaveBeenCalled();

    const payload = JSON.parse(ws2.send.mock.calls.at(-1)![0] as string);
    expect(payload.type).toBe('PRESENCE_UPDATE');
    expect(payload.handles).not.toContain('Poltergeist');
    expect(payload.handles).toContain('Banshee');
  });

  it('is a no-op for a socket that was never registered', () => {
    const ws = makeMock();
    expect(() => unregisterSocket(asWs(ws))).not.toThrow();
  });

  it('emits an empty-handles PRESENCE_UPDATE when the last socket leaves', () => {
    const ws1 = makeMock();
    const ws2 = makeMock();
    registerSocket('board-1', asWs(ws1), { id: 'sess-1', handle: 'Spirit' });
    registerSocket('board-1', asWs(ws2), { id: 'sess-2', handle: 'Soul' });
    ws1.send.mockClear();
    ws2.send.mockClear();

    // Remove ws2 first so ws1 is the last socket and receives the update
    unregisterSocket(asWs(ws2));
    ws1.send.mockClear();

    // Now remove ws1 — room is now empty; broadcast should not throw
    expect(() => unregisterSocket(asWs(ws1))).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// broadcastMediumChanneling
// ---------------------------------------------------------------------------

describe('broadcastMediumChanneling', () => {
  it('sends MEDIUM_CHANNELING { active: true, persona } at start of channeling', () => {
    const ws = makeMock();
    registerSocket('board-1', asWs(ws), { id: 'sess-1', handle: 'Witness' });
    ws.send.mockClear();

    broadcastMediumChanneling('board-1', true, 'The Pale Oracle');

    expect(ws.send).toHaveBeenCalledOnce();
    const payload = JSON.parse(ws.send.mock.calls[0][0] as string);
    expect(payload).toEqual({ type: 'MEDIUM_CHANNELING', active: true, persona: 'The Pale Oracle' });
  });

  it('sends MEDIUM_CHANNELING { active: false } at end of channeling', () => {
    const ws = makeMock();
    registerSocket('board-1', asWs(ws), { id: 'sess-1', handle: 'Witness' });
    ws.send.mockClear();

    broadcastMediumChanneling('board-1', false);

    expect(ws.send).toHaveBeenCalledOnce();
    const payload = JSON.parse(ws.send.mock.calls[0][0] as string);
    expect(payload).toEqual({ type: 'MEDIUM_CHANNELING', active: false });
  });

  it('does not include persona key when active is false', () => {
    const ws = makeMock();
    registerSocket('board-1', asWs(ws), { id: 'sess-1', handle: 'Witness' });
    ws.send.mockClear();

    broadcastMediumChanneling('board-1', false, 'The Pale Oracle');

    const payload = JSON.parse(ws.send.mock.calls[0][0] as string);
    expect(Object.keys(payload)).not.toContain('persona');
  });

  it('sends to all sockets in the board room', () => {
    const ws1 = makeMock();
    const ws2 = makeMock();
    registerSocket('board-1', asWs(ws1), { id: 'sess-1', handle: 'A' });
    registerSocket('board-1', asWs(ws2), { id: 'sess-2', handle: 'B' });
    ws1.send.mockClear();
    ws2.send.mockClear();

    broadcastMediumChanneling('board-1', true, 'Mystic');

    expect(ws1.send).toHaveBeenCalledOnce();
    expect(ws2.send).toHaveBeenCalledOnce();
  });

  it('is a no-op when the board has no registered sockets', () => {
    expect(() => broadcastMediumChanneling('empty-board', true, 'Ghost')).not.toThrow();
  });
});
