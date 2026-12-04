/**
 * HTTP access to the SéanceDB backend through the Kiro Crew gateway proxy.
 *
 * The gateway serves the app backend at `/apps/<app>/api/*` and strips the
 * `Cookie` and `X-Session-Token` headers, so the session travels in
 * `X-Seance-Session` instead
 * (04-user-session Amendment A).
 */

/** Must match `name` in app.json. */
export const APP_NAME = 'seancedb';
export const API_BASE = `/apps/${APP_NAME}/api`;

const TOKEN_KEY = 'seancedb:session-token';

/**
 * Session header the UI sends. Not `X-Session-Token`: the gateway proxy strips
 * that name (and `Cookie`) before forwarding.
 */
export const SESSION_HEADER = 'X-Seance-Session';

export function getSessionToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSessionToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* storage unavailable: the session lasts for this page load only */
  }
}

export function clearSessionToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

/** Builds the proxied URL for a backend path such as `/boards`. */
export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

/** A `fetch`-shaped call to a gateway path; the host SDK's `useAppApi().raw`. */
export type ApiTransport = (path: string, init?: RequestInit) => Promise<Response>;

let transport: ApiTransport | null = null;

/**
 * Routes backend calls through the host SDK so they carry the dashboard's
 * credentials. Plain `fetch` is refused by the gateway (403, sign-in required).
 * Without a transport (tests, local tools), global `fetch` is used.
 */
export function setApiTransport(next: ApiTransport | null): void {
  transport = next;
}

/** `raw()` throws on HTTP errors; callers here expect a Response with a status. */
function isHttpError(err: unknown): err is { status: number; body?: string } {
  return typeof err === 'object' && err !== null && typeof (err as { status?: unknown }).status === 'number';
}

/**
 * `fetch` against the app backend. Adds the session header and a JSON
 * content type when a body is sent.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getSessionToken();
  if (token && !headers.has(SESSION_HEADER)) headers.set(SESSION_HEADER, token);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const url = apiUrl(path);
  if (!transport) {
    return fetch(url, { credentials: 'same-origin', ...init, headers });
  }
  try {
    return await transport(url, { ...init, headers });
  } catch (err) {
    if (isHttpError(err)) {
      return new Response(err.body ?? '', {
        status: err.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw err;
  }
}

/** Reads `{ error }` from a failed response, falling back to `fallback`. */
export async function errorFrom(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    /* keep fallback */
  }
  return fallback;
}

/** Share link for a Join Code. The Lobby reads it on load (`#/join/CODE`). */
export function joinLink(code: string, base: string = typeof location !== 'undefined' ? location.href : ''): string {
  return `${base.split('#')[0]}#/join/${encodeURIComponent(code)}`;
}

/** Extracts a Join Code from a `#/join/CODE` hash, or null. */
export function codeFromHash(hash: string): string | null {
  const m = /^#\/join\/([^/?#]+)$/.exec(hash);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}
