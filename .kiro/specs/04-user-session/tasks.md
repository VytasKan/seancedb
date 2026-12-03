# Implementation Plan: User Session

## Overview

Implement lightweight persistent identity for SeanceDB: a `sessions` SQLite table, three HTTP endpoints, an Express session middleware, a React hook, and a handle-editor component. Property-based tests cover all eight correctness properties from the design.

## Tasks

- [x] 1. Add sessions table DDL and typed query helpers to `server/db/schema.ts`
  - [x] 1.1 Add sessions DDL and `Session` interface
    - Add `CREATE TABLE IF NOT EXISTS sessions` DDL (additive, using `IF NOT EXISTS`) alongside the existing `boards` table init
    - Define and export the `Session` TypeScript interface (`id`, `handle`, `sigil`, `created_at`)
    - _Requirements: 0.1, 0.2_

  - [x] 1.2 Implement `insertSession`, `getSessionById`, `updateSessionHandle`
    - Export `insertSession(id, handle, sigil, created_at): Session`
    - Export `getSessionById(id: string): Session | null`
    - Export `updateSessionHandle(id: string, handle: string): Session`
    - _Requirements: 0.1, 0.2_

  - [x] 1.3 Write unit tests for session query helpers (`server/db/sessions.test.ts`)
    - Test `insertSession` returns the inserted row
    - Test `getSessionById` returns `null` for unknown IDs
    - Test `updateSessionHandle` returns the updated row
    - Test two sessions with the same handle can both be inserted without a constraint error (Req 0.2)
    - _Requirements: 0.1, 0.2_

- [x] 2. Create `server/lib/session-middleware.ts`
  - [x] 2.1 Implement `resolveSession` and `requireSession`
    - Implement `resolveSession(req: Request): Promise<Session | null>` — reads token from `seance_session` cookie first, then `X-Session-Token` header; calls `getSessionById`
    - Implement `requireSession` Express middleware — calls `resolveSession`, attaches `req.session`, or returns `401`
    - Add the Express `Request` interface augmentation (`req.session?: { id, handle, sigil }`)
    - _Requirements: 3.1_

  - [x] 2.2 Write unit tests for session middleware (`server/lib/session-middleware.test.ts`)
    - Test `resolveSession` reads from cookie
    - Test `resolveSession` falls back to `X-Session-Token` header
    - Test `resolveSession` returns `null` for absent token
    - Test `resolveSession` returns `null` for unknown token
    - Test `requireSession` calls `next()` and attaches `req.session` on success
    - Test `requireSession` returns `401` without calling `next()` on failure
    - _Requirements: 3.1_

- [x] 3. Create `server/routes/sessions.ts` with all three session endpoints
  - [x] 3.1 Implement `POST /api/sessions`
    - Generate UUID v4 ID, random `<Adjective>_<number>` handle, random sigil from a fixed Unicode glyph array
    - Call `insertSession`; set `seance_session` HTTP-only cookie (`HttpOnly; SameSite=Strict; Path=/`); return `201 { id, handle, sigil }`
    - _Requirements: 1.3_

  - [x] 3.2 Implement `GET /api/sessions/me` and `PATCH /api/sessions/me`
    - `GET`: call `resolveSession` directly; return `200 { id, handle, sigil }` or `401`
    - `PATCH`: protect with `requireSession`; validate `body.handle` against `/^[a-zA-Z0-9_]{2,24}$/`; call `updateSessionHandle`; call `broadcastPresenceUpdate` in a try/catch (log on failure, still return `200`); return `200 { id, handle, sigil }`
    - Register the router on the Express app; apply `requireSession` to `POST /api/boards` and `POST /api/boards/:slug/posts`
    - _Requirements: 1.4, 2.1, 2.2, 3.1_

  - [x] 3.3 Write unit tests for session routes (`server/routes/sessions.test.ts`)
    - Test `POST /api/sessions` response shape and cookie presence
    - Test `GET /api/sessions/me` returns session for valid token
    - Test `GET /api/sessions/me` returns `401` for missing/invalid token
    - Test `PATCH /api/sessions/me` valid handle update returns `200`
    - Test `PATCH /api/sessions/me` empty handle returns `400`
    - Test `PATCH /api/sessions/me` handle too long (>24 chars) returns `400`
    - Test `PATCH /api/sessions/me` handle with invalid chars returns `400`
    - _Requirements: 1.3, 1.4, 2.1, 2.2_

- [x] 4. Checkpoint — Ensure all server-side tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Create `ui/src/lib/useSession.ts`
  - Define the `Session` interface (`id`, `handle`, `sigil`) in the hook file
  - On mount: call `GET /api/sessions/me` via `@kirocrew/app-sdk` HTTP helper; on `200` store the session in state; on `401` call `POST /api/sessions` and store the result
  - Set `loading: true` during the async init and `false` once resolved
  - Surface any network or unexpected error via the `error: string | null` field; leave `session: null` on failure
  - Implement `updateHandle(handle: string): Promise<void>`: call `PATCH /api/sessions/me { handle }`; on success update local state; on `400` throw so the caller can display the error message
  - Export the hook as the default export
  - _Requirements: 1.1, 1.2, 2.1, 2.2, 2.3_

- [x] 6. Create `ui/src/components/HandleEditor.tsx`
  - Accept props: `currentHandle: string`, `sigil: string`, `onSave: (handle: string) => Promise<void>`
  - Render the `sigil` as a non-editable prefix badge next to a controlled text input pre-filled with `currentHandle`
  - Validate the input locally against `/^[a-zA-Z0-9_]{2,24}$/` before calling `onSave`
  - Display an inline error message when local validation fails or when `onSave` rejects with a `400` error
  - Provide accessible labels (ARIA) for the input and badge per refusals rule 25
  - _Requirements: 2.1, 2.2_

- [x] 7. Checkpoint — Ensure UI compiles without TypeScript errors
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Write property-based tests in `tests/user-session/` using fast-check
  - [x] 8.1 P1 — Session mint produces distinct IDs (`session-mint.test.ts`)
    - **Property 1: Session mint always produces distinct IDs**
    - Use `fc.integer({ min: 2, max: 50 })` to drive the number of sequential `POST /api/sessions` calls; assert all returned IDs are pairwise distinct
    - **Validates: Requirements 1.3**

  - [x] 8.2 P2 — Session retrieval round-trip (`session-round-trip.test.ts`)
    - **Property 2: Session retrieval round-trip**
    - Mint one session per iteration; call `GET /api/sessions/me` with the returned token; assert `{ id, handle, sigil }` are identical
    - **Validates: Requirements 1.4**

  - [x] 8.3 P3 — Unauthorized token returns 401 (`session-auth.test.ts`)
    - **Property 3: Unauthorized token always returns 401**
    - Use `fc.string()` filtered to exclude known valid session IDs; assert `GET /api/sessions/me` returns `401` and no session data in body
    - **Validates: Requirements 1.4, 3.1**

  - [x] 8.4 P4 — Valid handle update reflected in reads (`handle-update.test.ts`)
    - **Property 4: Valid handle update is reflected in subsequent reads**
    - Use `fc.stringMatching(/^[a-zA-Z0-9_]{2,24}$/)` for valid handles; `PATCH` then `GET`; assert new handle is returned, `id` and `sigil` unchanged
    - **Validates: Requirements 2.1**

  - [x] 8.5 P5 — Invalid handles rejected without mutation (`handle-validation.test.ts`)
    - **Property 5: Invalid handles are rejected without mutating the session**
    - Use `fc.oneof(fc.constant(''), fc.constant('x'), fc.string({ minLength: 25 }), fc.string().filter(s => /[^a-zA-Z0-9_]/.test(s)))` for invalid handles; assert `400` and handle unchanged on subsequent `GET`
    - **Validates: Requirements 2.2**

  - [x] 8.6 P6 — `requireSession` blocks unauthenticated writes (`middleware.test.ts`)
    - **Property 6: requireSession blocks all unauthenticated write requests**
    - Use `fc.string()` for arbitrary tokens not in DB; assert all protected endpoints return `401` and mock route handler is not called
    - **Validates: Requirements 3.1**

  - [x] 8.7 P7 & P8 — Schema idempotency and handle non-uniqueness (`schema.test.ts`)
    - **Property 7: Idempotent schema initialization**
    - Use `fc.integer({ min: 2, max: 10 })` for call count; call schema init N times; inspect `PRAGMA table_info` and assert column structure is unchanged, existing rows not lost
    - **Validates: Requirements 0.1**
    - **Property 8: Handle non-uniqueness at database level**
    - Use `fc.string({ minLength: 2, maxLength: 24 })` for a shared handle; insert two sessions with the same handle; assert both rows are retrievable by their distinct IDs
    - **Validates: Requirements 0.2**

- [x] 9. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests run a minimum of 100 iterations each (fast-check default)
- All property tests use an in-memory SQLite instance spun up per test file
- `broadcastPresenceUpdate` failure is non-fatal: `PATCH /api/sessions/me` returns `200` regardless (error logged only)
- Sessions do not expire (Req 4.1); no logout endpoint is in scope

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1"] },
    { "id": 3, "tasks": ["2.2", "3.1"] },
    { "id": 4, "tasks": ["3.2"] },
    { "id": 5, "tasks": ["3.3"] },
    { "id": 6, "tasks": ["4"] },
    { "id": 7, "tasks": ["5", "6"] },
    { "id": 8, "tasks": ["7"] },
    { "id": 9, "tasks": ["8.1", "8.2", "8.3", "8.4", "8.5", "8.6", "8.7"] },
    { "id": 10, "tasks": ["9"] }
  ]
}
```
