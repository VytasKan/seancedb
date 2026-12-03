export interface MediumAgentPrompt {
  system: string;
  user: string;
}

/**
 * Transport that performs the actual Kiro Crew agent invocation.
 * Must reject when `opts.signal` aborts and resolve to the agent's text.
 */
export type CrewAgentCall = (
  agent: string,
  prompt: MediumAgentPrompt,
  opts: { signal: AbortSignal },
) => Promise<string | null | undefined>;

export const AGENT_NAME = 'medium-agent';
/** Starting a Kiro Crew agent run takes seconds on its own (03-ai-medium Amendment A). */
export const AGENT_TIMEOUT_MS = 90_000;

/**
 * Default transport. @kirocrew/app-sdk exposes no server-side agent API in this
 * repo (only UI hooks), so until the host binding is known this fails and
 * callAgent degrades to null. Replace via setCrewAgentCall() or by editing this
 * function; nothing outside this module depends on the choice.
 */
const unconfiguredCrewAgentCall: CrewAgentCall = async () => {
  throw new Error('Crew agent transport not configured');
};

let crewAgentCall: CrewAgentCall = unconfiguredCrewAgentCall;

/** Install the Kiro Crew agent transport (also used by tests). */
export function setCrewAgentCall(fn: CrewAgentCall | null): void {
  crewAgentCall = fn ?? unconfiguredCrewAgentCall;
}

/**
 * Calls the medium agent with a 30 s hard timeout.
 * Returns null on timeout, any error, or an empty/whitespace response.
 * Logs only the failure class and boardId, never prompt content.
 */
export async function callAgent(
  prompt: MediumAgentPrompt,
  boardId?: string,
): Promise<string | null> {
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      const err = new Error('Agent call timed out');
      err.name = 'AbortError';
      reject(err);
    }, AGENT_TIMEOUT_MS);
  });

  try {
    const call = crewAgentCall(AGENT_NAME, prompt, { signal: controller.signal });
    call.catch(() => {}); // avoid unhandled rejection if the timeout wins the race
    const result = await Promise.race([call, timeout]);
    if (typeof result !== 'string' || result.trim() === '') {
      console.error('[medium] agent returned empty response', { boardId });
      return null;
    }
    return result;
  } catch (err) {
    const errorClass =
      err instanceof Error ? (err.name !== 'Error' ? err.name : err.constructor.name) : typeof err;
    // A transport refusal carries the gateway's reason (never prompt text).
    const reason =
      err instanceof Error && err.name === 'CrewTransportError' ? err.message.slice(0, 240) : undefined;
    console.error('[medium] agent call failed', { boardId, errorClass, ...(reason ? { reason } : {}) });
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}
