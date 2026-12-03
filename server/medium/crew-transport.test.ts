import { describe, it, expect, vi } from 'vitest';
import { makeCrewAgentCall, composeTask, crewAgentCallFromEnv } from './crew-transport.js';

const prompt = { system: 'RULES', user: 'Recent story fragments:\n[A]: hello' };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function makeGateway(responses: Array<(url: string, init: RequestInit) => Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected call ${u}`);
    return next(u, init ?? {});
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const config = { origin: 'http://127.0.0.1:5476/', appName: 'seancedb', secret: 's3cret' };

describe('composeTask', () => {
  it('puts the rules first and the fragments after', () => {
    const task = composeTask(prompt);
    expect(task.indexOf('RULES')).toBeLessThan(task.indexOf('[A]: hello'));
  });
});

describe('makeCrewAgentCall', () => {
  it('exchanges the secret, spawns the app agent, and returns the result', async () => {
    const { fetchImpl, calls } = makeGateway([
      () => json({ token: 'tok', expires_in: 600 }),
      () => json({ id: 'run-1', status: 'spawned' }),
      () => json({ id: 'run-1', done: false }),
      () => json({ id: 'run-1', done: true, outcome: 'completed', result: '  The lamp gutters.  ' }),
    ]);
    const call = makeCrewAgentCall({ ...config, fetchImpl });
    const text = await call('medium-agent', prompt, { signal: new AbortController().signal });
    expect(text).toBe('The lamp gutters.');

    expect(calls[0].url).toBe('http://127.0.0.1:5476/api/apps/seancedb/token');
    expect(new Headers(calls[0].init.headers).get('X-App-Secret')).toBe('s3cret');

    expect(calls[1].url).toBe('http://127.0.0.1:5476/api/spawn?token=tok');
    const body = JSON.parse(String(calls[1].init.body));
    expect(body.agent).toBe('medium-agent');
    expect(body.approval_mode).toBe('auto');
    expect(body.include_memory).toBe(false);
    expect(body.include_lessons).toBe(false);
    expect(body.include_project).toBe(false);
    expect(body.silent).toBe(true);
    expect(body.task).toContain('RULES');

    expect(calls[2].url).toBe('http://127.0.0.1:5476/api/spawn/run-1?wait_secs=8&token=tok');
  });

  it('reuses the token across calls', async () => {
    const { fetchImpl, calls } = makeGateway([
      () => json({ token: 'tok', expires_in: 600 }),
      () => json({ id: 'a' }),
      () => json({ done: true, outcome: 'completed', result: 'one' }),
      () => json({ id: 'b' }),
      () => json({ done: true, outcome: 'completed', result: 'two' }),
    ]);
    const call = makeCrewAgentCall({ ...config, fetchImpl });
    const signal = new AbortController().signal;
    await call('medium-agent', prompt, { signal });
    await call('medium-agent', prompt, { signal });
    expect(calls.filter((c) => c.url.endsWith('/token'))).toHaveLength(1);
  });

  it('renews the token once when the gateway refuses it', async () => {
    const { fetchImpl, calls } = makeGateway([
      () => json({ token: 'old', expires_in: 600 }),
      () => json({ error: 'expired' }, 401),
      () => json({ token: 'new', expires_in: 600 }),
      () => json({ id: 'r' }),
      () => json({ done: true, outcome: 'completed', result: 'ok' }),
    ]);
    const call = makeCrewAgentCall({ ...config, fetchImpl });
    expect(await call('medium-agent', prompt, { signal: new AbortController().signal })).toBe('ok');
    expect(calls[3].url).toContain('token=new');
  });

  it('rejects when the run does not complete', async () => {
    const { fetchImpl } = makeGateway([
      () => json({ token: 'tok', expires_in: 600 }),
      () => json({ id: 'r' }),
      () => json({ done: true, outcome: 'failed', result: '' }),
    ]);
    const call = makeCrewAgentCall({ ...config, fetchImpl });
    await expect(call('medium-agent', prompt, { signal: new AbortController().signal })).rejects.toThrow(
      'run ended: failed',
    );
  });

  it('rejects when the token exchange is refused', async () => {
    const { fetchImpl } = makeGateway([() => json({ error: 'invalid secret' }, 403)]);
    const call = makeCrewAgentCall({ ...config, fetchImpl });
    await expect(call('medium-agent', prompt, { signal: new AbortController().signal })).rejects.toThrow(
      'app token exchange refused (403) invalid secret',
    );
  });

  it('stops when the signal aborts', async () => {
    const ctrl = new AbortController();
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
      ctrl.abort();
      throw new DOMException('aborted', 'AbortError');
    }) as unknown as typeof fetch;
    const call = makeCrewAgentCall({ ...config, fetchImpl });
    await expect(call('medium-agent', prompt, { signal: ctrl.signal })).rejects.toThrow();
  });
});

describe('crewAgentCallFromEnv', () => {
  it('returns null outside Kiro Crew', () => {
    expect(crewAgentCallFromEnv({})).toBeNull();
    expect(crewAgentCallFromEnv({ KIROCREW_APP_NAME: 'seancedb' })).toBeNull();
  });

  it('builds a transport when the gateway variables are present', () => {
    const call = crewAgentCallFromEnv({
      KIROCREW_GATEWAY_ORIGIN: 'http://127.0.0.1:5476',
      KIROCREW_APP_NAME: 'seancedb',
      KIROCREW_PROXY_SECRET: 'x',
    });
    expect(typeof call).toBe('function');
  });
});
