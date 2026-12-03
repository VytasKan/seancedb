import type { CrewAgentCall, MediumAgentPrompt } from './agent.js';

/**
 * Kiro Crew agent transport for the Medium (03-ai-medium Amendment A).
 *
 * 1. Exchange the app secret for an app token: `POST /api/apps/<app>/token`
 *    with `X-App-Secret`.
 * 2. Start one run of the app's own agent: `POST /api/spawn`. An app token may
 *    only start its own agents: those registered from `<app>--*.json` files.
 *    The run is named by the agent's own `name` (`medium-agent`), not the file.
 * 3. Wait for it: `GET /api/spawn/<id>?wait_secs=8` until `done`.
 *
 * The run is isolated from the owner's Crew memory, lessons and project
 * context, so nothing personal can leak into a shared story. Never logs the
 * secret, the token, or prompt content.
 */

export interface CrewTransportConfig {
  /** `KIROCREW_GATEWAY_ORIGIN`, e.g. `http://127.0.0.1:5476`. */
  origin: string;
  /** `KIROCREW_APP_NAME`. */
  appName: string;
  /** The per-app secret (`KIROCREW_PROXY_SECRET`). */
  secret: string;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
}

/** Longest hold the gateway accepts for `wait_secs`. */
const WAIT_SECS = 8;
/** Renew the token this long before the gateway says it expires. */
const TOKEN_MARGIN_MS = 60_000;

export class CrewTransportError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'CrewTransportError';
  }
}

/**
 * Builds an error from a gateway refusal. Keeps only the gateway's `error` and
 * `code` fields (refusal reasons, never prompt text), cut to 200 characters.
 */
async function refusal(what: string, res: Response): Promise<CrewTransportError> {
  let detail = '';
  try {
    const body = (await res.json()) as { error?: unknown; code?: unknown };
    const parts = [body.code, body.error].filter((v): v is string => typeof v === 'string' && v !== '');
    detail = parts.join(': ').slice(0, 200);
  } catch {
    /* no JSON body */
  }
  return new CrewTransportError(`${what} (${res.status})${detail ? ` ${detail}` : ''}`, res.status);
}

/** Joins the two prompt parts into the single task text a spawn takes. */
export function composeTask(prompt: MediumAgentPrompt): string {
  return `${prompt.system}\n\n---\n\n${prompt.user}\n\nReply with only the spirit's words.`;
}

export function makeCrewAgentCall(config: CrewTransportConfig): CrewAgentCall {
  const doFetch = config.fetchImpl ?? fetch;
  const base = config.origin.replace(/\/+$/, '');
  let token: string | null = null;
  let tokenDueAt = 0;

  async function getToken(signal: AbortSignal, force = false): Promise<string> {
    if (!force && token && Date.now() < tokenDueAt) return token;
    const sentAt = Date.now();
    const res = await doFetch(`${base}/api/apps/${encodeURIComponent(config.appName)}/token`, {
      method: 'POST',
      headers: { 'X-App-Secret': config.secret },
      signal,
    });
    if (!res.ok) throw await refusal('app token exchange refused', res);
    const body = (await res.json()) as { token?: unknown; expires_in?: unknown };
    if (typeof body.token !== 'string' || !body.token) {
      throw new CrewTransportError('app token exchange returned no token');
    }
    token = body.token;
    const expiresIn = typeof body.expires_in === 'number' && body.expires_in > 0 ? body.expires_in : 300;
    tokenDueAt = sentAt + expiresIn * 1000 - TOKEN_MARGIN_MS;
    return token;
  }

  /** Calls the gateway with the app token, renewing it once on 401/403. */
  async function authed(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const t = await getToken(signal, attempt > 0);
      const sep = path.includes('?') ? '&' : '?';
      const res = await doFetch(`${base}${path}${sep}token=${encodeURIComponent(t)}`, {
        ...init,
        signal,
      });
      if ((res.status === 401 || res.status === 403) && attempt === 0) continue;
      return res;
    }
    throw new CrewTransportError('unreachable');
  }

  return async function crewAgentCall(agent, prompt, { signal }) {
    const spawnRes = await authed(
      '/api/spawn',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: composeTask(prompt),
          agent,
          // Skips the owner's spawn-approval prompt. Safe because the Medium
          // agent declares no tools: "auto" has nothing else to approve.
          approval_mode: 'auto',
          label: 'SéanceDB Medium',
          silent: true,
          include_memory: false,
          include_lessons: false,
          include_project: false,
        }),
      },
      signal,
    );
    if (!spawnRes.ok) throw await refusal('spawn refused', spawnRes);
    const spawned = (await spawnRes.json()) as { id?: unknown };
    if (typeof spawned.id !== 'string' || !spawned.id) {
      throw new CrewTransportError('spawn returned no run id');
    }
    const runPath = `/api/spawn/${encodeURIComponent(spawned.id)}?wait_secs=${WAIT_SECS}`;

    // callAgent's 30 s timeout aborts `signal`, which ends this loop.
    for (;;) {
      const res = await authed(runPath, { method: 'GET' }, signal);
      if (!res.ok) throw await refusal('run status refused', res);
      const run = (await res.json()) as {
        done?: unknown;
        outcome?: unknown;
        result?: unknown;
      };
      if (run.done === true) {
        if (run.outcome !== 'completed') {
          const why = typeof (run as { error?: unknown }).error === 'string' ? `: ${(run as { error: string }).error}` : '';
        throw new CrewTransportError(`run ended: ${String(run.outcome ?? 'unknown')}${why}`.slice(0, 240));
        }
        return typeof run.result === 'string' ? run.result.trim() : null;
      }
    }
  };
}

/**
 * Builds the transport from the gateway-injected environment, or returns null
 * when the backend is not running under Kiro Crew.
 */
export function crewAgentCallFromEnv(env: NodeJS.ProcessEnv = process.env): CrewAgentCall | null {
  const origin = env.KIROCREW_GATEWAY_ORIGIN;
  const appName = env.KIROCREW_APP_NAME;
  const secret = env.KIROCREW_PROXY_SECRET;
  if (!origin || !appName || !secret) return null;
  return makeCrewAgentCall({ origin, appName, secret });
}
