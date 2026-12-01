import { useReducer, useEffect, useCallback, useRef } from 'react';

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
}

type SocketEvent =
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

export default function useBoardSocket(boardSlug: string): BoardSocketState & {
  sendPost: (content: string, summon?: boolean) => void;
} {
  const [state, dispatch] = useReducer(boardSocketReducer, initialState);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    const ws = new WebSocket(`/ws?boardSlug=${encodeURIComponent(boardSlug)}`);
    wsRef.current = ws;

    ws.addEventListener('open', () => {
      dispatch({ type: '_CONNECTED' });
    });

    ws.addEventListener('close', () => {
      dispatch({ type: '_DISCONNECTED' });
      wsRef.current = null;
    });

    ws.addEventListener('message', (event: MessageEvent) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data as string);
      } catch {
        return;
      }
      dispatch(parsed as SocketEvent);
    });

    return () => {
      ws.close();
    };
  }, [boardSlug]);

  const sendPost = useCallback(
    async (content: string, summon?: boolean): Promise<void> => {
      await fetch(`/api/boards/${boardSlug}/posts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, summon }),
      });
    },
    [boardSlug],
  );

  return { ...state, sendPost };
}
