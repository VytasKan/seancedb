import { afterEach, describe, expect, it, vi } from 'vitest';
import { callAgent, setCrewAgentCall, AGENT_TIMEOUT_MS } from './agent.js';

const prompt = { system: 'SECRET-SYSTEM', user: 'SECRET-USER' };

afterEach(() => {
  setCrewAgentCall(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('callAgent', () => {
  it('returns the agent text', async () => {
    setCrewAgentCall(async () => 'The candles gutter.');
    expect(await callAgent(prompt, 'b1')).toBe('The candles gutter.');
  });

  it('returns null for whitespace, null, or thrown errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setCrewAgentCall(async () => '  \n ');
    expect(await callAgent(prompt)).toBeNull();
    setCrewAgentCall(async () => null);
    expect(await callAgent(prompt)).toBeNull();
    setCrewAgentCall(async () => {
      throw new TypeError('boom');
    });
    expect(await callAgent(prompt)).toBeNull();
  });

  it('times out after 30s, aborts, and never logs prompt content', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let signal: AbortSignal | undefined;
    setCrewAgentCall((_a, _p, opts) => {
      signal = opts.signal;
      return new Promise(() => {});
    });
    const p = callAgent(prompt, 'b1');
    await vi.advanceTimersByTimeAsync(AGENT_TIMEOUT_MS);
    expect(await p).toBeNull();
    expect(signal?.aborted).toBe(true);
    expect(JSON.stringify(spy.mock.calls)).not.toContain('SECRET');
    expect(JSON.stringify(spy.mock.calls)).toContain('AbortError');
    expect(vi.getTimerCount()).toBe(0);
  });
});
