# Implementation Plan: Board Management

## Overview

Implement the foundational board data layer for SéanceDB: the `boards` SQLite table, three REST endpoints, two React pages, a presentational card component, and data-fetching hooks. Property-based tests validate the seven correctness properties from the design. All code is TypeScript (strict).

## Tasks

- [ ] 1. Create the boards SQLite schema module
  - In `server/db/schema.ts`, write the idempotent `CREATE TABLE IF NOT EXISTS boards (...)` statement matching the column spec in the design (id, slug, title, theme_prompt, medium_persona, created_by, created_at, last_activity_at).
  - Export `initSchema(db: Database): void` that runs the CREATE TABLE statement.
  - Export typed query helpers: `insertBoard`, `listBoards`, `getBoardBySlug` with return types `Board`, `BoardSummary[]`, and `BoardDetail | null`.
  - `listBoards` uses `LEFT JOIN posts GROUP BY boards.id ORDER BY last_activity_at DESC` and computes `post_count` at query time; `post_count` is NOT a stored column.
  - `getBoardBySlug` returns the 100 most-recent posts ordered chronologically (oldest-first within that window).
  - _Requirements: 4.1, 3.1, 3.2, 2.2_

- [ ] 2. Write property and unit tests for the schema module
  - [ ]* 2.1 Write property test for idempotent schema initialization (Property 6)
    - **Property 6: Idempotent schema initialization**
    - Use `fc.integer({ min: 2, max: 10 })` to randomize call count; assert the resulting table structure is identical each time.
    - **Validates: Requirements 4.1**
    - _File: `tests/board-management/schema.test.ts`_
  - [ ]* 2.2 Write property test for last_activity_at ≥ created_at (Property 7)
    - **Property 7: last_activity_at is never before created_at**
    - Use `fc.record({ title, theme_prompt, medium_persona })` to generate boards; assert `last_activity_at >= created_at` on every inserted row.
    - **Validates: Requirements 4.1**
    - _File: `tests/board-management/schema.test.ts`_
  - [ ]* 2.3 Write unit tests for schema module edge cases
    - Verify `getBoardBySlug` returns `null` for an unknown slug.
    - Verify `listBoards` returns an empty array when the table has no rows.
    - _File: `server/db/schema.test.ts`_

- [ ] 3. Implement the boards REST route handler
  - Create `server/routes/boards.ts` and register `POST /api/boards`, `GET /api/boards`, and `GET /api/boards/:slug` on the Express app.
  - Implement slug generation inline: lowercase title, replace non-alphanumeric sequences with `-`, trim leading/trailing `-`; on UNIQUE constraint violation append a 6-character random alphanumeric suffix and retry up to 5 times; surface a 500 after exhaustion.
  - `POST /api/boards`: validate request body fields (`title` 1–200 chars, `theme_prompt` 1–200 chars, `medium_persona` 1–500 chars), return 400 with `{ error: string }` on failure, 401 if session is missing, 201 `{ board, opening_post }` on success.
  - After persisting the board, call `generateOpeningPost()` from `server/medium/`; catch any error or rejection and set `opening_post: null` without aborting the 201 response.
  - `GET /api/boards`: call `listBoards()`, return 200 JSON array.
  - `GET /api/boards/:slug`: call `getBoardBySlug(slug)`, return 200 JSON or 404 `{ error: "Board not found" }` when null.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 3.1, 3.2, 3.3_

- [ ] 4. Write property and unit tests for the boards route
  - [ ]* 4.1 Write property test for validation rejects out-of-range inputs (Property 2)
    - **Property 2: Validation rejects out-of-range inputs**
    - Use `fc.oneof(fc.constant(''), fc.string({ minLength: 201 }))` for title/theme_prompt and `fc.oneof(fc.constant(''), fc.string({ minLength: 501 }))` for medium_persona; assert each yields 400 and no row is inserted.
    - **Validates: Requirements 1.4, 1.5**
    - _File: `tests/board-management/validation.test.ts`_
  - [ ]* 4.2 Write property test for slug uniqueness (Property 1)
    - **Property 1: Slug uniqueness**
    - Use `fc.array(fc.string(), { minLength: 2 })` where all entries share a fixed title; assert all resulting slugs stored in the DB are pairwise distinct.
    - **Validates: Requirements 1.6**
    - _File: `tests/board-management/slug.test.ts`_
  - [ ]* 4.3 Write unit tests for the route handler
    - Test AI Medium failure path: board row is committed and response contains `opening_post: null`.
    - Test 404 response when slug is not found.
    - Test 400 responses for each individual validation failure.
    - _File: `server/routes/boards.test.ts`_

- [ ] 5. Checkpoint — Ensure all server-side tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Implement the useBoards data-fetching hooks
  - Create `ui/src/lib/useBoards.ts` using `@kirocrew/app-sdk` hooks.
  - Export `useBoards(): { boards: BoardSummary[], loading: boolean, error: unknown }` — calls `GET /api/boards`.
  - Export `useBoard(slug: string): { board: BoardDetail | null, loading: boolean, error: unknown }` — calls `GET /api/boards/:slug`.
  - No WebSocket subscription; live updates are handled in spec 02.
  - _Requirements: 2.1, 2.2, 3.1, 3.2_

- [ ] 7. Implement the BoardCard presentational component
  - Create `ui/src/components/BoardCard.tsx` as a stateless component accepting props: `id`, `slug`, `title`, `theme_prompt`, `medium_persona`, `post_count`, `last_activity_at` (Unix ms).
  - Render title, theme, persona, post count, and a human-readable relative time derived from `last_activity_at`.
  - Card links to `/board/:slug`.
  - _Requirements: 2.2_

- [ ] 8. Implement the Lobby page
  - Create `ui/src/pages/Lobby.tsx`.
  - Fetch the board list via `useBoards()` and render a grid of `<BoardCard>` components.
  - Show a loading skeleton while `loading` is true and an error message when `error` is set.
  - Include a "Create Board" form with `title`, `theme_prompt`, and `medium_persona` fields that POSTs to `/api/boards`; on success, prepend the new board to the list.
  - _Requirements: 1.1, 1.4, 1.5, 2.1, 2.2_

- [ ] 9. Implement the BoardView page
  - Create `ui/src/pages/BoardView.tsx`.
  - Receive `:slug` from the router and fetch board detail via `useBoard(slug)`.
  - Render board metadata (title, theme, persona) and the post feed (up to 100 posts, oldest-first).
  - Show a loading skeleton while `loading` is true; show a 404 message when `board` is null.
  - _Requirements: 3.1, 3.2, 3.3_

- [ ] 10. Write property and unit tests for board list and detail endpoints
  - [ ]* 10.1 Write property test for board list includes all required fields (Property 3)
    - **Property 3: Board list includes all required fields**
    - Use `fc.array(fc.record({ title, theme_prompt, medium_persona }), { minLength: 1 })` to seed boards; assert every object in the response contains `id`, `slug`, `title`, `theme_prompt`, `medium_persona`, `post_count`, and `last_activity_at`.
    - **Validates: Requirements 2.2**
    - _File: `tests/board-management/list.test.ts`_
  - [ ]* 10.2 Write property test for board list ordering (Property 4)
    - **Property 4: Board list is ordered by last_activity_at descending**
    - Extend the same arbitrary with controlled `last_activity_at` values; assert the response array is in strictly descending order.
    - **Validates: Requirements 2.1**
    - _File: `tests/board-management/list.test.ts`_
  - [ ]* 10.3 Write property test for post window cap (Property 5)
    - **Property 5: Post window is capped at 100, most-recent, chronological**
    - Use `fc.integer({ min: 101, max: 500 })` for post count; assert the response contains exactly 100 posts, they are the N highest-`created_at` posts, and they are ordered oldest-first.
    - **Validates: Requirements 3.1, 3.2**
    - _File: `tests/board-management/board-detail.test.ts`_

- [ ] 11. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Each task references specific requirements for traceability.
- Property tests use [fast-check](https://github.com/dubzzz/fast-check) (TypeScript-native) with a minimum of 100 iterations each; they are tagged `// Feature: 01-board-management, Property N: <property text>`.
- Unit tests are colocated with their modules (e.g., `server/db/schema.test.ts`); integration and property-based tests live under `tests/board-management/`.
- The `posts` table schema is owned by spec `02-real-time-posting`. Tests that join against `posts` must create that table in an in-memory SQLite fixture.
- The `generateOpeningPost()` stub from `server/medium/` should be mocked in tests so board route tests do not require a live AI call.
- Session authentication middleware (spec 04) must be mocked or stubbed when testing `POST /api/boards`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4.1", "4.2", "4.3"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6", "7"] },
    { "id": 6, "tasks": ["8", "9"] },
    { "id": 7, "tasks": ["10.1", "10.2", "10.3"] },
    { "id": 8, "tasks": ["11"] }
  ]
}
```
