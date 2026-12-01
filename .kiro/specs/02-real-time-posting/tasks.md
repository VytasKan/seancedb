# Implementation Plan: Real-Time Posting

## Overview

Implement the live posting layer for SéanceDB: the `posts` SQLite table, in-memory rate limiter, WebSocket room/presence infrastructure, the HTTP post route, and the two React feed views. Each step builds on the previous and wires into the existing board management (`01-board-management`) and session (`04-user-session`) infrastructure.

## Tasks

- [x] 1. Extend `server/db/schema.ts` with `posts` table and activity trigger
  - Add `CREATE TABLE IF NOT EXISTS posts` DDL with all required columns and the `CHECK(author_type IN ('human','medium'))` constraint
  - Add `CREATE TRIGGER IF NOT EXISTS update_board_activity` to update `boards.last_activity_at` after every insert
  - Export `insertPost(row: Post): Post` and `getRecentPosts(boardId: string, limit: number): Post[]` helpers
  - Export the `Post` TypeScript interface (`id`, `board_id`, `author_type`, `handle`, `content`, `created_at`)
  - Run the new DDL in the same `initDb()` call used by existing tables
  - _Requirements: 0.1, 0.2_

  - [x] 1.1 Write unit tests for schema additions
    - Test that `insertPost` persists all fields and returns the inserted row
    - Test that `update_board_activity` trigger updates `boards.last_activity_at` to the post's `created_at`
    - Test that `getRecentPosts` returns rows ordered by `created_at` descending
    - _Requirements: 0.1, 0.2_

- [x] 2. Implement `server/realtime/rate-limiter.ts`
  - Implement the sliding-window logic: prune timestamps older than `Date.now() - 10_000`, check `length >= 5`
  - Export `checkRateLimit(sessionId: string, boardId: string): boolean` (returns `true` = allowed)
  - Export `resetRateLimit(sessionId: string, boardId: string): void` for test teardown only
  - Use `${sessionId}:${boardId}` as the map key; keep all state in module-level `Map`
  - _Requirements: 1.5_

  - [x] 2.1 Write property test for rate-limit boundary (Property 2)
    - **Property 2: Rate limit enforced at the boundary**
    - Use `fc.integer({ min: 6, max: 20 })` for post count and `fc.string()` for session/board ids
    - Assert every request beyond the 5th in a 10-second window returns `false` from `checkRateLimit`
    - Assert `triggerMedium` is never called on a blocked request (verify via mock in integration)
    - **Validates: Requirements 1.5**

  - [x] 2.2 Write unit tests for rate-limiter edge cases
    - Test boundary at exactly 5 (all pass) vs 6th (blocked)
    - Test that timestamps older than 10 s are pruned and the window resets correctly
    - Test `resetRateLimit` clears state between tests
    - _Requirements: 1.5_

- [x] 3. Implement `server/realtime/broadcast.ts`
  - Declare module-scope `rooms: Map<string, Set<WebSocket>>` and `presence: Map<string, Map<string, string>>`
  - Declare a private `WeakMap<WebSocket, string>` to map each socket back to its `boardId`
  - Implement `registerSocket(boardId, ws, session)`: add to room, add to presence, call `broadcastPresenceUpdate`
  - Implement `unregisterSocket(ws)`: remove from room via WeakMap, remove from presence, call `broadcastPresenceUpdate`
  - Implement `broadcastToBoard(boardId, payload)`: JSON-serialize and send to every socket in the room
  - Implement `broadcastPresenceUpdate(boardId)`: collect handles and send `PRESENCE_UPDATE` to all room sockets
  - Implement `broadcastMediumChanneling(boardId, active, persona?)`: send `MEDIUM_CHANNELING` event
  - _Requirements: 2.1, 2.2, 2.4_

  - [x] 3.1 Write property test for no-duplicate broadcast (Property 1)
    - **Property 1: No duplicate `POST_CREATED` delivery**
    - Use `fc.array(fc.record({ ... }), { minLength: 1 })` for sockets; mock WebSocket with `send` spy
    - Assert each spy is called exactly once per `broadcastToBoard` call
    - **Validates: Requirements 1.2**

  - [x] 3.2 Write property test for presence consistency (Property 3)
    - **Property 3: Presence consistency after connect/disconnect sequences**
    - Use `fc.array(fc.oneof(fc.constant('connect'), fc.constant('disconnect')))` for event sequences
    - After each sequence, assert `PRESENCE_UPDATE` payload matches the set of currently-open socket handles exactly
    - **Validates: Requirements 2.1, 2.2**

  - [x] 3.3 Write unit tests for broadcast module
    - Test `registerSocket` adds socket to room and presence and emits `PRESENCE_UPDATE`
    - Test `unregisterSocket` removes socket and re-emits `PRESENCE_UPDATE` with updated handles
    - Test `broadcastMediumChanneling` sends correct `active: true / false` payloads
    - _Requirements: 2.1, 2.2, 2.4_

- [x] 4. Checkpoint — schema, rate limiter, and broadcast core complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 5. Implement `server/realtime/ws-server.ts`
  - Export `mountWebSocketServer(httpServer: http.Server): void`
  - Parse `boardSlug` from upgrade request query string
  - Call `resolveSession()` (spec 04) using `seance_session` cookie or `X-Session-Token` query param
  - If no valid session: close with code `4001`, reason `"Unauthorized"`; do not call `registerSocket`
  - Resolve `board_id` via `getBoardBySlug`; if not found: close with code `4404`, reason `"Board not found"`
  - Call `registerSocket(boardId, ws, session)` and attach a `close` listener that calls `unregisterSocket(ws)`
  - _Requirements: 2.1, 2.2, 2.3_

  - [-] 5.1 Write property test for WebSocket auth gate (Property 5)
    - **Property 5: WebSocket auth gate**
    - Use `fc.oneof(fc.constant(undefined), fc.string())` for token; mock `resolveSession` returning `null`
    - Assert close code is always `4001` and `registerSocket` is never called
    - **Validates: Requirements 2.3**

  - [-] 5.2 Write unit tests for WebSocket upgrade handler
    - Test valid session + valid slug → `registerSocket` called, no close
    - Test missing session → close `4001`
    - Test valid session + unknown slug → close `4404`
    - _Requirements: 2.1, 2.3_

- [ ] 6. Implement `server/routes/posts.ts`
  - Register `POST /api/boards/:slug/posts` on the Express router
  - Return `401` if `req.session` is absent (set by spec 04 middleware)
  - Call `getBoardBySlug(slug)`; return `404` if null
  - Validate `content`: 1–1,000 characters; return `400` if invalid (before touching the rate limiter)
  - Call `checkRateLimit(sessionId, boardId)`; return `429` if blocked; do not call `triggerMedium`
  - Call `insertPost(...)` and return `201 { post }`
  - Call `broadcastToBoard(boardId, { type: 'POST_CREATED', post })`
  - Fire-and-forget `triggerMedium(board, post)` wrapped in a catch that swallows errors
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

  - [~] 6.1 Write unit tests for the posts route
    - Test `401` when session is absent
    - Test `404` when slug is unknown
    - Test `400` for empty content and for content exceeding 1,000 characters
    - Test `429` on the 6th post in a 10-second window; assert Medium mock is not called
    - Test `201` happy path: DB insert called, broadcast called, Medium trigger called
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

- [~] 7. Checkpoint — server-side implementation complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Implement `ui/src/lib/useBoardSocket.ts`
  - Define `BoardSocketState` interface and `Post` type (mirroring the server shape)
  - Implement `useBoardSocket(boardSlug: string)` returning state and `sendPost`
  - Open WebSocket to `/ws?boardSlug=${boardSlug}` on mount; close on unmount
  - Handle incoming events with `useReducer`:
    - `POST_CREATED` → append and deduplicate by `id`
    - `PRESENCE_UPDATE` → replace `handles`
    - `MEDIUM_CHANNELING` → set `mediumChanneling` and `mediumPersona`
  - Implement `sendPost(content, summon?)` as an HTTP `POST` via `fetch` (not over the socket)
  - _Requirements: 3.1, 3.2_

  - [-] 8.1 Write unit tests for `useBoardSocket` reducer
    - Test `POST_CREATED` deduplication: appending the same `id` twice leaves only one entry
    - Test `PRESENCE_UPDATE` replaces the full handles array
    - Test `MEDIUM_CHANNELING { active: true }` sets `mediumChanneling` and `mediumPersona`
    - Test `MEDIUM_CHANNELING { active: false }` clears `mediumChanneling`
    - _Requirements: 3.1_

- [-] 9. Implement `ui/src/pages/BoardView.tsx`
  - Declare `type ViewMode = 'candlelit' | 'terminal'` and `useState<ViewMode>('candlelit')`
  - Call `useBoardSocket(slug)` once; pass socket state as props to the active feed component
  - Call `useBoard(slug)` (spec 01) for board metadata (title, theme, persona)
  - Render a toggle control that switches `viewMode` without disconnecting the WebSocket
  - Conditionally render `<CandelitFeed>` or `<TerminalFeed>` based on `viewMode`
  - Add appropriate ARIA labels and keyboard accessibility to the toggle control
  - _Requirements: 3.2_

- [ ] 10. Implement `ui/src/components/CandelitFeed.tsx`
  - Accept `CandelitFeedProps` (`posts`, `handles`, `mediumChanneling`, `mediumPersona`, `onSendPost`)
  - Render human posts left-aligned and medium posts centered with atmospheric styling
  - Render a pulsing "the medium stirs…" indicator when `mediumChanneling` is `true`
  - Animate `author_type === 'medium'` posts with a CSS `@keyframes` typewriter on the content `<span>`
  - Provide a text input wired to `onSendPost`; label it accessibly
  - _Requirements: 3.1, 3.3_

- [ ] 11. Implement `ui/src/components/TerminalFeed.tsx` and `parseTerminalInput`
  - Export `parseTerminalInput(input: string): ParsedCommand` as a pure function
  - Implement the four commands: `/nick <name>` → `{ type: 'nick', name }`, `/who` → `{ type: 'who' }`, `/summon <text>` → `{ type: 'summon', content }`, `/clear` → `{ type: 'clear' }`
  - Everything else → `{ type: 'post', content: input }`
  - In the component, dispatch parsed commands to `onNick`, `onSendPost(content, true)`, `onClear`, or the handles-prop display
  - Animate medium posts character-by-character via a `useEffect` stepping at ~40 ms per character
  - Apply phosphor-green terminal styling; ensure sufficient color contrast (WCAG AA)
  - _Requirements: 3.2, 3.4_

  - [~] 11.1 Write unit tests for `parseTerminalInput`
    - Test each slash command variant including edge cases: `/summon` with no text, `/nick` with no name, unknown slash command treated as post
    - _Requirements: 3.4_

- [~] 12. Write property-based tests for `last_activity_at` monotonicity (Property 4)
  - Create `tests/real-time-posting/schema.test.ts`
  - Use `fc.array(fc.integer({ min: 1 }), { minLength: 1 })` for `created_at` sequences
  - Assert `boards.last_activity_at` is non-decreasing after each insert and equals the max `created_at` in the sequence
  - Tag: `// Feature: 02-real-time-posting, Property 4: last_activity_at monotonicity`
  - **Validates: Requirements 0.2**

- [~] 13. Write integration tests in `tests/real-time-posting/integration.test.ts`
  - Full post flow with in-memory SQLite: insert via route, assert broadcast spy called once, assert `last_activity_at` updated
  - WebSocket connect with valid session: assert `registerSocket` called, `PRESENCE_UPDATE` emitted with correct handle
  - WebSocket disconnect: assert socket removed, updated `PRESENCE_UPDATE` emitted
  - Rate-limit integration: 5 posts succeed, 6th returns `429`, Medium mock not called on 6th
  - _Requirements: 1.1, 1.2, 0.2, 2.1, 2.2, 1.5_

- [~] 14. Final checkpoint — all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Property tests live in `tests/real-time-posting/` using fast-check; each runs a minimum of 100 iterations
- Unit tests are colocated with their modules (e.g., `server/realtime/rate-limiter.test.ts`)
- Spec 04 (`resolveSession` and session middleware) must be in place before tasks 5 and 6 can be fully integrated end-to-end; stub `resolveSession` in tests
- Spec 01 (`getBoardBySlug`, `useBoard`) is a dependency; import from the existing module path, not an index re-export
- `triggerMedium` (spec 03) is fire-and-forget; stub it in unit tests for the post route
- All UI elements must be keyboard-reachable with ARIA labels (see refusals.md rule 25)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "3.1", "3.2", "3.3"] },
    { "id": 2, "tasks": ["4"] },
    { "id": 3, "tasks": ["5.1", "5.2", "8.1", "9", "10", "11.1"] },
    { "id": 4, "tasks": ["6.1", "12"] },
    { "id": 5, "tasks": ["7"] },
    { "id": 6, "tasks": ["13"] },
    { "id": 7, "tasks": ["14"] }
  ]
}
```
