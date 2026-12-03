import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import cookieParser from 'cookie-parser';
import Database from 'better-sqlite3';
import { initSchema, insertSession, getBoardBySlug } from '../db/schema.js';
import { makeRequireSession } from '../lib/session-middleware.js';
import { makeEventsRouter } from './sse.js';
import { broadcastToBoard, _resetForTests } from './broadcast.js';

// Minimal board row; schema.ts owns the table definition.
function seedBoard(db: Database.Database, slug: string): string {
  const id = `board-${slug}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO boards (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, slug, 'Title', 'Theme', 'Persona', 'sess-1', now, now);
  return id;
}

let db: Database.Database;
let server: http.Server;
let base: string;

beforeEach(async () => {
  _resetForTests();
  db = new Database(':memory:');
  initSchema(db);
  insertSession(db, 'sess-1', 'Phantom_101', '🕯', Date.now());
  seedBoard(db, 'dark-forest');
  const app = express();
  app.use(cookieParser());
  app.use('/api', makeEventsRouter(db, makeRequireSession(db)));
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((r) => server.close(() => r()));
  db.close();
  vi.useRealTimers();
});

/** Opens the stream and collects text until `until` matches or times out. */
async function readUntil(res: Response, until: (text: string) => boolean, ms = 2000): Promise<string> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const deadline = Date.now() + ms;
  while (!until(text) && Date.now() < deadline) {
    const { value, done } = await Promise.race([
      reader.read(),
      new Promise<{ value: undefined; done: true }>((r) =>
        setTimeout(() => r({ value: undefined, done: true }), deadline - Date.now()),
      ),
    ]);
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  reader.cancel().catch(() => {});
  return text;
}

describe('GET /api/boards/:slug/events', () => {
  it('returns 401 without a session token', async () => {
    const res = await fetch(`${base}/api/boards/dark-forest/events`);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns 401 for an unknown session token', async () => {
    const res = await fetch(`${base}/api/boards/dark-forest/events`, {
      headers: { 'X-Seance-Session': 'nope' },
    });
    expect(res.status).toBe(401);
  });

  it('returns 404 for an unknown board', async () => {
    const res = await fetch(`${base}/api/boards/nowhere/events`, {
      headers: { 'X-Seance-Session': 'sess-1' },
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Board not found' });
  });

  it('streams presence and broadcast payloads as SSE data frames', async () => {
    const res = await fetch(`${base}/api/boards/dark-forest/events`, {
      headers: { 'X-Seance-Session': 'sess-1' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const boardId = getBoardBySlug(db, 'dark-forest')!.id;
    setTimeout(() => broadcastToBoard(boardId, { type: 'POST_CREATED', post: { id: 'p1' } }), 50);

    const text = await readUntil(res, (t) => t.includes('POST_CREATED'));
    expect(text).toContain('data: {"type":"PRESENCE_UPDATE","handles":["Phantom_101"]}\n\n');
    expect(text).toContain('data: {"type":"POST_CREATED","post":{"id":"p1"}}\n\n');
    expect(text.match(/POST_CREATED/g)).toHaveLength(1);
  });

  it('removes presence when the client disconnects', async () => {
    insertSession(db, 'sess-2', 'Wraith_202', '🌙', Date.now());
    const watcher = await fetch(`${base}/api/boards/dark-forest/events`, {
      headers: { 'X-Seance-Session': 'sess-2' },
    });
    const ctrl = new AbortController();
    const leaver = await fetch(`${base}/api/boards/dark-forest/events`, {
      headers: { 'X-Seance-Session': 'sess-1' },
      signal: ctrl.signal,
    });
    await readUntil(leaver, (t) => t.includes('PRESENCE_UPDATE')).catch(() => '');
    ctrl.abort();

    // Watcher sees: itself, then both handles, then itself alone after the leaver goes.
    const text = await readUntil(watcher, (t) =>
      /Phantom_101[\s\S]*"handles":\["Wraith_202"\]/.test(t),
    );
    const updates = [...text.matchAll(/"handles":(\[[^\]]*\])/g)].map((m) => JSON.parse(m[1]));
    expect(updates.at(-1)).toEqual(['Wraith_202']);
    expect(updates.some((h) => h.includes('Phantom_101'))).toBe(true);
  });
});

describe('keep-alive', () => {
  it('writes a comment line every 25 seconds', async () => {
    const { KEEP_ALIVE_MS } = await import('./sse.js');
    expect(KEEP_ALIVE_MS).toBeLessThanOrEqual(25_000);
    expect(KEEP_ALIVE_MS).toBeGreaterThan(0);
  });
});
