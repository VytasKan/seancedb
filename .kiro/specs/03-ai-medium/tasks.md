# Implementation Plan: AI Medium

## Overview

Implement the AI Medium narrative engine in four TypeScript server modules (`server/medium/`), one Kiro Crew agent manifest (`agents/medium-agent.json`), and a suite of property-based and integration tests in `tests/ai-medium/`. The implementation must satisfy all nine correctness properties defined in the design and the triggering, prompt, enforcement, and failure-handling requirements.

## Tasks

- [ ] 1. Implement `server/medium/truncate.ts`
  - Create `truncateToSentence(text: string, maxChars: number): string` as a pure function with no imports from other project modules
  - Return `text` unchanged when `text.length <= maxChars`
  - When over limit, scan backwards from index `maxChars - 1` for the last `.`, `!`, or `?` and return the substring up to and including that character
  - If no sentence boundary is found, scan backwards for the last space and return the prefix up to that space with `…` appended
  - If neither boundary exists, truncate hard at index 599 and append `…` so the result is always ≤ `maxChars` characters
  - Colocate unit tests in `server/medium/truncate.test.ts` covering: strings at boundary (600 chars), strings under limit, no sentence boundary, no word boundary, empty string
  - _Requirements: 2.3_

  - [ ]\* 1.1 Write unit tests for `truncateToSentence`
    - Cover the five cases listed above in `server/medium/truncate.test.ts`
    - _Requirements: 2.3_

  - [ ]\* 1.2 Write property tests for `truncateToSentence` (Properties 5 & 6)
    - **Property 5: Output length is always ≤ 600 characters**
    - **Validates: Requirements 2.3**
    - **Property 6: Sentence truncation preserves a valid prefix**
    - **Validates: Requirements 2.3**
    - Use `fc.string({ minLength: 1, maxLength: 1200 })` for P5 and `fc.string({ minLength: 601, maxLength: 2000 })` for P6
    - Place in `tests/ai-medium/truncate.test.ts`

- [ ] 2. Implement `server/medium/prompt.ts`
  - Define `MEDIUM_RULES` as a hardcoded string constant (never read from disk or user input) containing the six rules verbatim from the design
  - Implement `assemblePrompt(board: Board, recentPosts: Post[]): { system: string; user: string }`
  - System message: `MEDIUM_RULES` + persona, theme, title, and length instruction exactly as shown in the design
  - User message: `recentPosts` (at most 12, chronologically oldest-first) formatted as `[handle]: content` lines; if empty, use `"This board is newly opened. Begin the séance."`
  - Export `MEDIUM_RULES` as a named export so property tests can verify its presence verbatim
  - _Requirements: 2.1, 2.2, 3.1, 3.2, 3.3_

  - [ ]\* 2.1 Write unit tests for `assemblePrompt`
    - Cover: `MEDIUM_RULES` present in system message, correct board fields, post count capped at 12, chronological order, empty-posts case
    - Colocate in `server/medium/prompt.test.ts`
    - _Requirements: 2.1, 2.2_

  - [ ]\* 2.2 Write property tests for `assemblePrompt` (Properties 7 & 9)
    - **Property 7: Medium Rules are invariant under any board configuration**
    - **Validates: Requirements 2.1, 3.1, 3.2, 3.3**
    - **Property 9: Prompt includes board context and at most 12 posts**
    - **Validates: Requirements 2.2**
    - Use `fc.record({ title: fc.string(), theme_prompt: fc.string(), medium_persona: fc.string() })` for P7 and `fc.array(fc.record(...), { minLength: 0, maxLength: 50 })` for P9
    - Place in `tests/ai-medium/prompt.test.ts`

- [ ] 3. Implement `server/medium/agent.ts`
  - Implement `callAgent(prompt: { system: string; user: string }): Promise<string | null>`
  - Wrap the Kiro Crew agent API call (`crewAgentCall('medium-agent', prompt, { signal })`) using `AbortController` with a 30-second timeout via `Promise.race` or `setTimeout`
  - Return `null` on timeout (`AbortError`), any other thrown error, or empty/whitespace-only response
  - Log failure class and `boardId` context on error — never log the prompt content
  - Clear the timeout in a `finally` block
  - _Requirements: 5.1, 6.1, 6.2_

- [ ] 4. Create `agents/medium-agent.json`
  - Define the Kiro Crew agent manifest with fields: `name`, `description`, `skills`, `systemPrompt`, and `timeout`
  - Set `name` to `"medium-agent"`, `description` to match the design, `skills` to `["spirits-voice"]`, `timeout` to `30`
  - Embed the `MEDIUM_RULES` text plus persona placeholder instructions in `systemPrompt` — no API keys, no hard-coded model names
  - _Requirements: 6.1, 6.2_

- [ ] 5. Checkpoint — verify modules compile and unit tests pass
  - Ensure `truncate.ts`, `prompt.ts`, and `agent.ts` compile without TypeScript errors
  - Ensure all colocated unit tests pass (`server/medium/*.test.ts`)
  - Ask the user if any questions arise before proceeding.

- [ ] 6. Implement `server/medium/orchestrator.ts`
  - Declare module-level singletons: `activeBoardIds: Set<string>` and `lastTriggerAt: Map<string, number>` with `PACING_INTERVAL_MS = 30_000`
  - Export `triggerMedium(boardId: string, post: Post): void` — synchronous signature, internally `async`; all errors caught; never throws to caller
  - Implement the full 11-step decision sequence from the design:
    1. Drop if `activeBoardIds.has(boardId)`
    2. Skip pacing if elapsed < 30 s and post is neither summon nor ends with `...`
    3. Acquire lock
    4. `broadcastMediumChanneling(boardId, true, board.medium_persona)`
    5. Fetch board from DB
    6. `getRecentPosts(boardId, 12)`
    7. `assemblePrompt`
    8. `callAgent` (30 s, may return `null`)
    9. If non-null non-empty: `truncateToSentence`, build handle via `board.medium_persona.slice(0, 24)`, `insertPost`, broadcast `POST_CREATED`, update `lastTriggerAt`
    10. `broadcastMediumChanneling(boardId, false)` — in `finally`
    11. `activeBoardIds.delete(boardId)` — in `finally`
  - Wire imports from `./prompt`, `./agent`, `./truncate`, `server/db/schema`, `server/realtime/broadcast`
  - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 3.4, 4.1, 4.2, 5.1, 5.2_

  - [ ]\* 6.1 Write unit tests for orchestrator logic
    - Cover: concurrency lock drop (second call while first is active), pacing skip, summon bypasses pacing, `...` post bypasses pacing, failure modes (null response, thrown error) produce no DB insert
    - Colocate in `server/medium/orchestrator.test.ts`
    - _Requirements: 1.2, 1.3, 5.1_

  - [ ]\* 6.2 Write property tests for orchestrator logic (Properties 1–4 & 8)
    - **Property 1: Trigger decision correctness**
    - **Validates: Requirements 1.2, 1.3**
    - **Property 2: Pacing prevents back-to-back agent calls**
    - **Validates: Requirements 1.3**
    - **Property 3: Channeling broadcast always resets**
    - **Validates: Requirements 4.2, 5.1**
    - **Property 4: Failure produces no post**
    - **Validates: Requirements 5.1**
    - **Property 8: Handle is always ≤ 24 characters**
    - **Validates: Requirements 3.4**
    - Place in `tests/ai-medium/orchestrator.test.ts`; use fast-check arbitraries from the design's Testing Strategy table

- [ ] 7. Wire `triggerMedium` into the Post Route
  - In `server/routes/boards.ts`, import `triggerMedium` from `server/medium/orchestrator`
  - After `insertPost` succeeds and the HTTP `201` response is sent, call `triggerMedium(boardId, post)` as a fire-and-forget (no `await`)
  - Pass the `summon` flag from the request body through to the `Post` object before the call
  - _Requirements: 1.1_

- [ ] 8. Write integration tests in `tests/ai-medium/integration.test.ts`
  - Use an in-memory SQLite instance; mock `callAgent` and broadcast modules
  - Cover the five scenarios from the design's Testing Strategy:
    1. Full trigger flow — mocked agent returns valid text: assert `POST_CREATED` broadcast and DB row inserted with `author_type = 'medium'`
    2. Full trigger flow — mocked agent timeout: assert no DB insert and `broadcastMediumChanneling(boardId, false)` called
    3. Two simultaneous `triggerMedium` calls on the same board: assert only one `callAgent` invocation
    4. Post ending with `...` bypasses the 30-second pacing guard
    5. Board-creation opening post failure (agent throws): `server/routes/boards.ts` still returns `201` with `opening_post: null`
  - _Requirements: 1.1, 1.2, 1.3, 3.4, 4.1, 4.2, 5.1, 5.3_

- [ ] 9. Final checkpoint — full test suite passes
  - Run all tests: `server/medium/*.test.ts`, `tests/ai-medium/*.test.ts`
  - Ensure TypeScript compilation is clean across all new files
  - Ask the user if any questions arise before marking complete.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Property tests (P1–P9) use [fast-check](https://github.com/dubzzz/fast-check) with a minimum of 100 iterations each
- Colocated unit tests live in `server/medium/`; property-based and integration tests live in `tests/ai-medium/`
- `MEDIUM_RULES` must be a source-level constant — never read from disk, never constructed from user input
- `server/medium/agent.ts` is the only module that calls the Kiro Crew agent API; `server/medium/` is the only directory that reads `SEANCEDB_AI_API_KEY` (via host config, not directly)
- `triggerMedium` is fire-and-forget; the HTTP route must not `await` it

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "2.2", "3", "4"] },
    { "id": 2, "tasks": ["5"] },
    { "id": 3, "tasks": ["6.1", "6.2", "7"] },
    { "id": 4, "tasks": ["8"] },
    { "id": 5, "tasks": ["9"] }
  ]
}
```
