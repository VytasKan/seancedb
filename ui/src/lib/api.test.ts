import { describe, it, expect, beforeEach, vi } from 'vitest';

// Minimal localStorage for the node test environment.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

const fetchMock = vi.fn(async () => new Response('{}'));
vi.stubGlobal('fetch', fetchMock);

const { apiFetch, apiUrl, setSessionToken, clearSessionToken, getSessionToken } = await import('./api.js');

beforeEach(() => {
  store.clear();
  fetchMock.mockClear();
});

describe('apiUrl', () => {
  it('prefixes the gateway proxy path', () => {
    expect(apiUrl('/boards')).toBe('/apps/seancedb/api/boards');
    expect(apiUrl('boards/x')).toBe('/apps/seancedb/api/boards/x');
  });
});

describe('session token storage', () => {
  it('stores, reads and clears the token', () => {
    setSessionToken('abc');
    expect(getSessionToken()).toBe('abc');
    clearSessionToken();
    expect(getSessionToken()).toBeNull();
  });
});

describe('apiFetch', () => {
  it('sends X-Seance-Session when a token is stored', async () => {
    setSessionToken('tok-1');
    await apiFetch('/boards');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/apps/seancedb/api/boards');
    expect(new Headers(init.headers).get('X-Seance-Session')).toBe('tok-1');
  });

  it('omits the header when no token is stored', async () => {
    await apiFetch('/boards');
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).has('X-Seance-Session')).toBe(false);
  });

  it('sets a JSON content type only when a body is sent', async () => {
    await apiFetch('/boards', { method: 'POST', body: '{}' });
    await apiFetch('/boards');
    const first = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const second = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(new Headers(first[1].headers).get('Content-Type')).toBe('application/json');
    expect(new Headers(second[1].headers).has('Content-Type')).toBe(false);
  });
});

describe('apiFetch with a host transport', () => {
  it('routes through the transport with the proxied path and session header', async () => {
    const { setApiTransport } = await import('./api.js');
    const raw = vi.fn(async () => new Response('[]', { status: 200 }));
    setApiTransport(raw);
    setSessionToken('tok-2');
    const res = await apiFetch('/boards');
    setApiTransport(null);
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    const [url, init] = raw.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/apps/seancedb/api/boards');
    expect(new Headers(init.headers).get('X-Seance-Session')).toBe('tok-2');
  });

  it('turns a thrown HTTP error into a Response with that status', async () => {
    const { setApiTransport } = await import('./api.js');
    setApiTransport(async () => {
      throw Object.assign(new Error('401'), { status: 401, body: '{"error":"Unauthorized"}' });
    });
    const res = await apiFetch('/sessions/me');
    setApiTransport(null);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });

  it('rethrows network errors', async () => {
    const { setApiTransport } = await import('./api.js');
    setApiTransport(async () => {
      throw new TypeError('network down');
    });
    await expect(apiFetch('/boards')).rejects.toThrow('network down');
    setApiTransport(null);
  });
});
