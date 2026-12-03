import { useState, useEffect, useCallback } from 'react';
import { apiFetch, getSessionToken, setSessionToken, clearSessionToken } from './api';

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

/** Restores the stored session, or returns null if there is none or it is unknown. */
async function fetchCurrentSession(): Promise<Session | null> {
  if (!getSessionToken()) return null;
  const res = await apiFetch('/sessions/me');
  if (res.ok) {
    return res.json() as Promise<Session>;
  }
  if (res.status === 401) {
    // The server no longer knows this token; mint a fresh one.
    clearSessionToken();
    return null;
  }
  throw new Error(`GET /api/sessions/me → ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
}

async function mintSession(): Promise<Session> {
  const res = await apiFetch('/sessions', { method: 'POST' });
  if (!res.ok) {
    throw new Error(`POST /api/sessions → ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  }
  const session = (await res.json()) as Session;
  // The session id is the token the server resolves (04-user-session Amendment A).
  setSessionToken(session.id);
  return session;
}

export default function useSession(): UseSessionResult {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const existing = await fetchCurrentSession();
        if (cancelled) return;
        if (existing !== null) {
          setSession(existing);
        } else {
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
    const res = await apiFetch('/sessions/me', {
      method: 'PATCH',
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
