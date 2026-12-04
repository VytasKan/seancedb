import { useState, useEffect } from 'react';
import { apiFetch } from './api';
import type { BoardStatus } from './boardState';

/** Row shape returned by GET /api/boards. */
export interface BoardSummary {
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  post_count: number;
  last_activity_at: number;
  status: BoardStatus;
  max_participants?: number;
  participant_count?: number;
  is_host?: boolean;
  join_code?: string | null;
}

export interface BoardPost {
  id: string;
  author_type: 'human' | 'medium';
  handle: string;
  content: string;
  created_at: number;
}

/** Shape returned by GET /api/boards/:slug (at most 100 posts, oldest first). */
export interface BoardDetail {
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  created_by: string;
  created_at: number;
  last_activity_at: number;
  status: BoardStatus;
  max_participants: number;
  participant_count: number;
  posts: BoardPost[];
}

export interface Legend {
  key: string;
  title: string;
  blurb: string;
}

export interface UseBoardsResult {
  boards: BoardSummary[];
  loading: boolean;
  error: unknown;
}

export interface UseBoardResult {
  board: BoardDetail | null;
  loading: boolean;
  error: unknown;
}

export type BoardScope = 'mine' | 'public' | 'archived';

/** Lists one Lobby scope (spec 06). */
export function useBoards(scope: BoardScope = 'public'): UseBoardsResult {
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    apiFetch(`/boards?scope=${scope}`)
      .then((res) => {
        if (!res.ok) throw new Error(`GET /api/boards failed: ${res.status}`);
        return res.json() as Promise<BoardSummary[]>;
      })
      .then((data) => {
        if (cancelled) return;
        setBoards(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return { boards, loading, error };
}

/** A 404 resolves to `board: null` with no error. */
export function useBoard(slug: string): UseBoardResult {
  const [board, setBoard] = useState<BoardDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setBoard(null);

    apiFetch(`/boards/${encodeURIComponent(slug)}`)
      .then((res) => {
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`GET /api/boards/${slug} failed: ${res.status}`);
        return res.json() as Promise<BoardDetail>;
      })
      .then((data) => {
        if (cancelled) return;
        setBoard(data);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  return { board, loading, error };
}
