import { describe, it, expect } from 'vitest';
import { boardSocketReducer, type BoardSocketState, type Post } from './useBoardSocket.js';

function makePost(overrides: Partial<Post> = {}): Post {
  return {
    id: 'post-1',
    board_id: 'board-abc',
    author_type: 'human',
    handle: 'spectre',
    content: 'A whisper from beyond.',
    created_at: 1_700_000_000_000,
    ...overrides,
  };
}

const emptyState: BoardSocketState = {
  posts: [],
  handles: [],
  mediumChanneling: false,
  mediumPersona: null,
  connected: false,
  closed: false,
  participantCount: null,
  tableStatus: null,
};

describe('boardSocketReducer — POST_CREATED', () => {
  it('appends a new post to an empty list', () => {
    const post = makePost();
    const next = boardSocketReducer(emptyState, { type: 'POST_CREATED', post });
    expect(next.posts).toHaveLength(1);
    expect(next.posts[0]).toEqual(post);
  });

  it('deduplicates: appending the same id twice leaves only one entry', () => {
    const post = makePost({ id: 'dup-1' });
    const afterFirst = boardSocketReducer(emptyState, { type: 'POST_CREATED', post });
    const afterSecond = boardSocketReducer(afterFirst, { type: 'POST_CREATED', post });
    expect(afterSecond.posts).toHaveLength(1);
  });

  it('keeps both posts when ids differ', () => {
    const a = makePost({ id: 'a-1' });
    const b = makePost({ id: 'b-2' });
    const s1 = boardSocketReducer(emptyState, { type: 'POST_CREATED', post: a });
    const s2 = boardSocketReducer(s1, { type: 'POST_CREATED', post: b });
    expect(s2.posts).toHaveLength(2);
  });

  it('does not mutate state on deduplication — returns same reference', () => {
    const post = makePost({ id: 'same' });
    const after = boardSocketReducer(emptyState, { type: 'POST_CREATED', post });
    const again = boardSocketReducer(after, { type: 'POST_CREATED', post });
    // Same reference because nothing changed
    expect(again).toBe(after);
  });

  it('leaves other state fields unchanged', () => {
    const state: BoardSocketState = {
      ...emptyState,
      handles: ['ghost', 'wraith'],
      mediumChanneling: true,
      mediumPersona: 'The Oracle',
    };
    const next = boardSocketReducer(state, { type: 'POST_CREATED', post: makePost() });
    expect(next.handles).toEqual(['ghost', 'wraith']);
    expect(next.mediumChanneling).toBe(true);
    expect(next.mediumPersona).toBe('The Oracle');
  });
});

describe('boardSocketReducer — PRESENCE_UPDATE', () => {
  it('replaces the full handles array', () => {
    const state: BoardSocketState = {
      ...emptyState,
      handles: ['old-ghost', 'old-wraith'],
    };
    const next = boardSocketReducer(state, {
      type: 'PRESENCE_UPDATE',
      handles: ['new-specter'],
    });
    expect(next.handles).toEqual(['new-specter']);
  });

  it('removes all handles when given an empty array', () => {
    const state: BoardSocketState = { ...emptyState, handles: ['someone'] };
    const next = boardSocketReducer(state, { type: 'PRESENCE_UPDATE', handles: [] });
    expect(next.handles).toEqual([]);
  });

  it('replaces with multiple handles', () => {
    const next = boardSocketReducer(emptyState, {
      type: 'PRESENCE_UPDATE',
      handles: ['a', 'b', 'c'],
    });
    expect(next.handles).toEqual(['a', 'b', 'c']);
  });

  it('leaves posts unchanged', () => {
    const state: BoardSocketState = { ...emptyState, posts: [makePost()] };
    const next = boardSocketReducer(state, { type: 'PRESENCE_UPDATE', handles: ['x'] });
    expect(next.posts).toHaveLength(1);
  });
});

describe('boardSocketReducer — MEDIUM_CHANNELING', () => {
  it('sets mediumChanneling to true and records the persona', () => {
    const next = boardSocketReducer(emptyState, {
      type: 'MEDIUM_CHANNELING',
      active: true,
      persona: 'The Mourning Duchess',
    });
    expect(next.mediumChanneling).toBe(true);
    expect(next.mediumPersona).toBe('The Mourning Duchess');
  });

  it('sets mediumChanneling to false and clears the persona', () => {
    const state: BoardSocketState = {
      ...emptyState,
      mediumChanneling: true,
      mediumPersona: 'The Mourning Duchess',
    };
    const next = boardSocketReducer(state, { type: 'MEDIUM_CHANNELING', active: false });
    expect(next.mediumChanneling).toBe(false);
    expect(next.mediumPersona).toBeNull();
  });

  it('overwrites persona when a second channeling starts with a different persona', () => {
    const s1 = boardSocketReducer(emptyState, {
      type: 'MEDIUM_CHANNELING',
      active: true,
      persona: 'First Spirit',
    });
    const s2 = boardSocketReducer(s1, {
      type: 'MEDIUM_CHANNELING',
      active: true,
      persona: 'Second Spirit',
    });
    expect(s2.mediumPersona).toBe('Second Spirit');
    expect(s2.mediumChanneling).toBe(true);
  });

  it('active:false does not affect posts or handles', () => {
    const state: BoardSocketState = {
      ...emptyState,
      posts: [makePost()],
      handles: ['ghost'],
      mediumChanneling: true,
      mediumPersona: 'Specter',
    };
    const next = boardSocketReducer(state, { type: 'MEDIUM_CHANNELING', active: false });
    expect(next.posts).toHaveLength(1);
    expect(next.handles).toEqual(['ghost']);
  });
});

describe('parseSseBuffer', () => {
  it('returns complete data frames and keeps the partial remainder', async () => {
    const { parseSseBuffer } = await import('./useBoardSocket.js');
    const { events, rest } = parseSseBuffer(
      ': connected\n\ndata: {"type":"_CONNECTED"}\n\n: keep-alive\n\ndata: {"type":"PRES',
    );
    expect(events).toEqual(['{"type":"_CONNECTED"}']);
    expect(rest).toBe('data: {"type":"PRES');
  });

  it('handles CRLF line endings and multi-line data', async () => {
    const { parseSseBuffer } = await import('./useBoardSocket.js');
    const { events } = parseSseBuffer('data: a\r\ndata: b\r\n\r\n');
    expect(events).toEqual(['a\nb']);
  });
});

describe('table events (spec 05-session-table)', () => {
  it('PARTICIPANT_JOINED records seat count and status', () => {
    const next = boardSocketReducer(
      { posts: [], handles: [], mediumChanneling: false, mediumPersona: null, connected: true, closed: false, participantCount: null, tableStatus: null },
      { type: 'PARTICIPANT_JOINED', handle: 'a', participant_count: 2, status: 'in_progress' },
    );
    expect(next).toMatchObject({ participantCount: 2, tableStatus: 'in_progress', closed: false });
  });

  it('BOARD_CLOSED marks the table closed', () => {
    const next = boardSocketReducer(
      { posts: [], handles: [], mediumChanneling: false, mediumPersona: null, connected: true, closed: false, participantCount: 2, tableStatus: 'in_progress' },
      { type: 'BOARD_CLOSED' },
    );
    expect(next).toMatchObject({ closed: true, tableStatus: 'closed' });
  });
});
