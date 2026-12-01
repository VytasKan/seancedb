import { useState, useEffect, useCallback } from 'react';

export interface Session {
  id: string;
  handle: string;
  sigil: string;
}

interface UseSessionResult {
  session: Session | null;
  loading: boolean;
  error: string | null;
  updateHandle: (handle: string) => Promise<void>;
}

async function fetchCurrentSession(): Promise<Session | null> {
  const res = await fetch('/api/sessions/me');
  if (res.ok) {
    return res.json() as Promise<Session>;
  }
  if (res.status === 401) {
    return null;
  }
  throw new Error(`Unexpected response from GET /api/sessions/me: ${res.status}`);
}

async function mintSession(): Promise<Session> {
  const res = await fetch('/api/sessions', { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Failed to mint session: ${res.status}`);
  }
  return res.json() as Promise<Session>;
}

export default function useSession(): UseSessionResult {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        // Try to restore an existing session first.
        const existing = await fetchCurrentSession();

        if (cancelled) return;

        if (existing !== null) {
          setSession(existing);
        } else {
          // No active session — mint a new one.
          const created = await mintSession();
          if (!cancelled) {
            setSession(created);
          }
        }
      } catch (err) {
        if (!cancelled) {
          const message =
            err instanceof Error ? err.message : 'Failed to initialise session';
          setError(message);
          setSession(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    init();

    return () => {
      cancelled = true;
    };
  }, []);

  const updateHandle = useCallback(async (handle: string): Promise<void> => {
    const res = await fetch('/api/sessions/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle }),
    });

    if (res.ok) {
      const updated = (await res.json()) as Session;
      setSession(updated);
      return;
    }

    if (res.status === 400) {
      const body = (await res.json()) as { error?: string };
      throw new Error(body.error ?? 'Invalid handle');
    }

    throw new Error(`Failed to update handle: ${res.status}`);
  }, []);

  return { session, loading, error, updateHandle };
}
