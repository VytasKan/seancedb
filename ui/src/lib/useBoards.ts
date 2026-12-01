import { useState, useEffect } from 'react';

export interface BoardSummary {
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  post_count: number;
  last_activity_at: number;
}

export interface BoardDetail {
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  created_by: string;
  created_at: number;
  last_activity_at: number;
  post_count: number;
}

export interface UseBoardsResult {
  boards: BoardSummary[];
  loading: boolean;
  error: string | null;
}

export interface UseBoardResult {
  board: BoardDetail | null;
  loading: boolean;
  error: string | null;
}

export function useBoards(): UseBoardsResult {
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch('/api/boards')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ boards: BoardSummary[] }>;
      })
      .then((data) => {
        setBoards(data.boards);
        setError(null);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to load boards');
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  return { boards, loading, error };
}

export function useBoard(slug: string): UseBoardResult {
  const [board, setBoard] = useState<BoardDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    fetch(`/api/boards/${encodeURIComponent(slug)}`)
      .then((res) => {
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ board: BoardDetail }>;
      })
      .then((data) => {
        setBoard(data ? data.board : null);
        setError(null);
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to load board');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [slug]);

  return { board, loading, error };
}
