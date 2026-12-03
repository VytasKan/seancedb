import { useReducer, useEffect, useCallback } from 'react';
import { apiFetch } from './api';
import type { BoardStatus } from './boardState';

export interface Post {
  id: string;
  board_id: string;
  author_type: 'human' | 'medium';
  handle: string;
  content: string;
  created_at: number;
}

export interface BoardSocketState {
  posts: Post[];
  handles: string[];
  mediumChanneling: boolean;
  mediumPersona: string | null;
  connected: boolean;
  /** True once a BOARD_CLOSED event arrives (spec 05-session-table). */
  closed: boolean;
  /** Latest seat count and status pushed by PARTICIPANT_JOINED; null until one arrives. */
  participantCount: number | null;
  tableStatus: BoardStatus | null;
}
type SocketEvent =
  | { type: 'PARTICIPANT_JOINED'; handle: string; participant_count: number; status: BoardStatus }
  | { type: 'BOARD_CLOSED' }
  | { type: 'POST_CREATED'; post: Post }
  | { type: 'PRESENCE_UPDATE'; handles: string[] }
  | { type: 'MEDIUM_CHANNELING'; active: true; persona: string }
  | { type: 'MEDIUM_CHANNELING'; active: false }
  | { type: '_CONNECTED' }
  | { type: '_DISCONNECTED' };

const initialState: BoardSocketState = {
  posts: [],
  handles: [],
  mediumChanneling: false,
  mediumPersona: null,
  connected: false,
  closed: false,
  participantCount: null,
  tableStatus: null,
};

export function boardSocketReducer(
  state: BoardSocketState,
  event: SocketEvent,
): BoardSocketState {
  switch (event.type) {
    case 'POST_CREATED': {
      // Deduplicate by id — ignore if already present
      if (state.posts.some((p) => p.id === event.post.id)) {
        return state;
      }
      return { ...state, posts: [...state.posts, event.post] };
    }
    case 'PRESENCE_UPDATE': {
      return { ...state, handles: event.handles };
    }
    case 'MEDIUM_CHANNELING': {
      if (event.active) {
        return { ...state, mediumChanneling: true, mediumPersona: event.persona };
      }
      return { ...state, mediumChanneling: false, mediumPersona: null };
    }
    case 'PARTICIPANT_JOINED': {
      return { ...state, participantCount: event.participant_count, tableStatus: event.status };
    }
    case 'BOARD_CLOSED': {
      return { ...state, closed: true, tableStatus: 'closed' };
    }
    case '_CONNECTED': {
      return { ...state, connected: true };
    }
    case '_DISCONNECTED': {
      return { ...state, connected: false };
    }
    default: {
      return state;
    }
  }
}

/**
 * Splits buffered Server-Sent Events text into complete `data:` payloads.
 * Returns the parsed payload strings and the unconsumed remainder.
 * Comment lines (`: keep-alive`) and other fields are ignored.
 */
export function parseSseBuffer(buffer: string): { events: string[]; rest: string } {
  const normalised = buffer.replace(/\r\n/g, '\n');
  const blocks = normalised.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: string[] = [];
  for (const block of blocks) {
    const data = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''));
    if (data.length > 0) events.push(data.join('\n'));
  }
  return { events, rest };
}

const BACKOFF_START_MS = 1_000;
const BACKOFF_MAX_MS = 15_000;

/**
 * Subscribes to a board's live events over SSE (02-real-time-posting
 * Amendment A). The Kiro Crew gateway does not proxy WebSockets, so the
 * stream is read with `fetch`, which can send the session header.
 * Reconnects with exponential backoff while mounted.
 */
export default function useBoardSocket(boardSlug: string): BoardSocketState & {
  sendPost: (content: string, summon?: boolean) => void;
} {
  const [state, dispatch] = useReducer(boardSocketReducer, initialState);

  useEffect(() => {
    let stopped = false;
    let ctrl: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let backoff = BACKOFF_START_MS;

    async function connect(): Promise<void> {
      ctrl = new AbortController();
      try {
        const res = await apiFetch(`/boards/${encodeURIComponent(boardSlug)}/events`, {
          headers: { Accept: 'text/event-stream' },
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error(`event stream failed: ${res.status}`);
        dispatch({ type: '_CONNECTED' });
        backoff = BACKOFF_START_MS;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const { events, rest } = parseSseBuffer(buffer);
          buffer = rest;
          for (const raw of events) {
            try {
              dispatch(JSON.parse(raw) as SocketEvent);
            } catch {
              /* ignore malformed frames */
            }
          }
        }
      } catch {
        /* fall through to reconnect */
      }
      if (stopped) return;
      dispatch({ type: '_DISCONNECTED' });
      retryTimer = setTimeout(() => {
        if (!stopped) void connect();
      }, backoff);
      backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
    }

    void connect();

    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
      ctrl?.abort();
    };
  }, [boardSlug]);

  const sendPost = useCallback(
    async (content: string, summon?: boolean): Promise<void> => {
      await apiFetch(`/boards/${encodeURIComponent(boardSlug)}/posts`, {
        method: 'POST',
        body: JSON.stringify({ content, summon }),
      });
    },
    [boardSlug],
  );

  return { ...state, sendPost };
}
