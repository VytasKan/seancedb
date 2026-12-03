# Design Document: Board Management

## Overview

Board management is the foundational data layer for SeanceDB. It owns the `boards` SQLite table, the three REST endpoints that read and write it (`POST /api/boards`, `GET /api/boards`, `GET /api/boards/:slug`), and the two React pages that display boards to users (Lobby and BoardView).

This spec does not own WebSocket broadcasting, session minting, the `posts` table, or the AI Medium orchestrator — those belong to specs 02–04. Board creation has a soft dependency on the AI Medium (opening post) and a hard compile-time dependency on the `posts` table (reading post counts and post history), both handled with graceful fallbacks.

---

## Architecture

### Request Flow

```mermaid
sequenceDiagram
    participant Browser
    participant React (ui/)
    participant boards.ts (server/routes/)
    participant schema.ts (server/db/)
    participant SQLite
    participant Medium (server/medium/)

    Browser->>React (ui/): navigate to /lobby or /board/:slug
    React (ui/)->>boards.ts (server/routes/): HTTP GET /api/boards or /api/boards/:slug
    boards.ts (server/routes/)->>schema.ts (server/db/): query boards [+ LEFT JOIN posts]
    schema.ts (server/db/)->>SQLite: SQL
    SQLite-->>schema.ts (server/db/): rows
    schema.ts (server/db/)-->>boards.ts (server/routes/): typed result
    boards.ts (server/routes/)-->>React (ui/): JSON response
    React (ui/)-->>Browser: render Lobby / BoardView

    Browser->>React (ui/): submit create-board form
    React (ui/)->>boards.ts (server/routes/): POST /api/boards
    boards.ts (server/routes/)->>schema.ts (server/db/): insert board row
    boards.ts (server/routes/)->>Medium (server/medium/): generateOpeningPost() [async, non-blocking board 201]
    Medium (server/medium/)-->>boards.ts (server/routes/): post text | null
    boards.ts (server/routes/)-->>React (ui/): 201 { board, opening_post }
```

### Module Map

| Module                            | Responsibility                                                               |
| --------------------------------- | ---------------------------------------------------------------------------- |
| `server/routes/boards.ts`         | HTTP handler registration, request validation, response shaping              |
| `server/db/schema.ts`             | Schema init (CREATE TABLE IF NOT EXISTS), typed query helpers                |
| `server/medium/`                  | AI Medium call; owned by spec 03, consumed here via a single function import |
| `ui/src/pages/Lobby.tsx`          | Board directory page; lists all boards                                       |
| `ui/src/pages/BoardView.tsx`      | Single-board page; shows metadata + post feed                                |
| `ui/src/components/BoardCard.tsx` | Presentational card for one board row in Lobby                               |
| `ui/src/lib/useBoards.ts`         | `@kirocrew/app-sdk` data-fetching hooks for board list and single board      |

---

## Components and Interfaces

### `server/routes/boards.ts`

Registers three routes on the Express app:

```
POST   /api/boards
GET    /api/boards
GET    /api/boards/:slug
```

**Responsibilities:**

- Parse and validate request body / path params.
- Call db helpers from `server/db/schema.ts`.
- For `POST /api/boards`, call `generateOpeningPost()` from `server/medium/`; on failure, set `opening_post: null` without aborting board creation.
- Shape the final JSON response.

**Slug generation** (inline in the route):

1. Lowercase the title, replace non-alphanumeric sequences with `-`, trim leading/trailing `-`.
2. Attempt to insert with the bare slug.
3. On a `UNIQUE` constraint violation, append a 6-character random alphanumeric suffix and retry (up to 5 attempts; after that, surface a 500).

### `server/db/schema.ts`

Runs `CREATE TABLE IF NOT EXISTS boards (...)` on startup, making initialization idempotent.

Exports typed query helpers:

- `insertBoard(row): Board` — inserts and returns the new board.
- `listBoards(): BoardSummary[]` — `SELECT ... LEFT JOIN posts GROUP BY boards.id ORDER BY last_activity_at DESC`.
- `getBoardBySlug(slug): BoardDetail | null` — board metadata + last 100 posts ordered chronologically.

### `ui/src/lib/useBoards.ts`

Two `@kirocrew/app-sdk` hooks:

```ts
useBoards(): { boards: BoardSummary[], loading, error }
useBoard(slug: string): { board: BoardDetail | null, loading, error }
```

Both call the REST endpoints above; no WebSocket subscription (live updates are handled in spec 02).

### `ui/src/pages/Lobby.tsx`

- Fetches the board list via `useBoards()`.
- Renders a grid of `<BoardCard>` components.
- Contains a "Create Board" form (title, theme_prompt, medium_persona fields) that POSTs to `/api/boards`.

### `ui/src/pages/BoardView.tsx`

- Receives `:slug` from the router.
- Fetches board detail via `useBoard(slug)`.
- Renders board metadata (title, theme, persona) and the post feed.
- Shows a loading skeleton while fetching; shows a 404 message if `board` is null.

### `ui/src/components/BoardCard.tsx`

Stateless presentational component. Props:

```ts
interface BoardCardProps {
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  post_count: number;
  last_activity_at: number; // Unix timestamp
}
```

---

## Data Models

### `boards` Table

```sql
CREATE TABLE IF NOT EXISTS boards (
  id               TEXT    PRIMARY KEY,          -- UUID v4
  slug             TEXT    UNIQUE NOT NULL,       -- URL-safe, lowercase, dash-separated
  title            TEXT    NOT NULL,
  theme_prompt     TEXT    NOT NULL,
  medium_persona   TEXT    NOT NULL,
  created_by       TEXT    NOT NULL,             -- session handle from req.session.handle
  created_at       INTEGER NOT NULL,             -- Unix ms
  last_activity_at INTEGER NOT NULL              -- denormalized; updated by spec 02 on new post
);
```

`post_count` is not stored. It is computed at query time:

```sql
SELECT boards.*, COUNT(posts.id) AS post_count
FROM boards
LEFT JOIN posts ON posts.board_id = boards.id
GROUP BY boards.id
ORDER BY boards.last_activity_at DESC;
```

### Request / Response Shapes

#### `POST /api/boards`

**Request body:**

```ts
{
  title: string; // 1–200 chars
  theme_prompt: string; // 1–200 chars
  medium_persona: string; // 1–500 chars
}
```

**Success `201`:**

```ts
{
  board: {
    id: string;
    slug: string;
    title: string;
    theme_prompt: string;
    medium_persona: string;
    created_by: string;
    created_at: number;
    last_activity_at: number;
  };
  opening_post: {
    id: string;
    content: string;
    created_at: number;
  } | null;
}
```

**Errors:**

- `400` — validation failure (body has `error: string`).
- `401` — missing or invalid session.

#### `GET /api/boards`

**Success `200`:**

```ts
Array<{
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  post_count: number;
  last_activity_at: number;
}>;
```

#### `GET /api/boards/:slug`

**Success `200`:**

```ts
{
  id: string;
  slug: string;
  title: string;
  theme_prompt: string;
  medium_persona: string;
  created_by: string;
  created_at: number;
  last_activity_at: number;
  posts: Array<{
    id: string;
    author_type: "human" | "medium";
    handle: string;
    content: string;
    created_at: number;
  }>; // at most 100, oldest-first
}
```

**Errors:**

- `404` — slug not found.

---

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees._

### Property 1: Slug uniqueness

_For any_ sequence of board creation requests that share the same `title`, all resulting slugs stored in the database SHALL be pairwise distinct.

**Validates: Requirements 1.6**

### Property 2: Validation rejects out-of-range inputs

_For any_ request body where `title` or `theme_prompt` has length 0 or length > 200, or `medium_persona` has length 0 or length > 500, the server SHALL return `400 Bad Request` and SHALL NOT insert a row into the `boards` table.

**Validates: Requirements 1.4, 1.5**

### Property 3: Board list includes all required fields

_For any_ set of boards persisted in the database, `GET /api/boards` SHALL return objects each containing `id`, `slug`, `title`, `theme_prompt`, `medium_persona`, `post_count`, and `last_activity_at`.

**Validates: Requirements 2.2**

### Property 4: Board list is ordered by last_activity_at descending

_For any_ set of boards with distinct `last_activity_at` values, `GET /api/boards` SHALL return them in strictly descending order of `last_activity_at`.

**Validates: Requirements 2.1**

### Property 5: Post window is capped at 100, most-recent, chronological

_For any_ board with N posts (N > 100), `GET /api/boards/:slug` SHALL return exactly 100 posts; they SHALL be the N posts with the highest `created_at` values; and within that window they SHALL be ordered oldest-first (ascending `created_at`).

**Validates: Requirements 3.1, 3.2**

### Property 6: Idempotent schema initialization

_For any_ number of sequential calls to the schema initialization function, the resulting `boards` table structure (column names, types, and constraints) SHALL be identical to the structure produced by a single call.

**Validates: Requirements 4.1**

### Property 7: last_activity_at is never before created_at

_For any_ board record, `last_activity_at` SHALL be greater than or equal to `created_at` at all times.

**Validates: Requirements 4.1**

---

## Error Handling

### Validation errors (400)

The route validates the request body before touching the database. Failing checks return immediately:

```
{ "error": "title must be between 1 and 200 characters" }
```

Fields validated:

- `title`: non-empty, ≤ 200 characters.
- `theme_prompt`: non-empty, ≤ 200 characters.
- `medium_persona`: non-empty, ≤ 500 characters.

### Slug collision (500 after exhaustion)

The slug generation loop retries with a fresh 6-character alphanumeric suffix on each `UNIQUE` constraint error. After 5 failed attempts, the route returns `500 Internal Server Error`. In practice, 5 retries with a suffix drawn from a 36^6 ≈ 2.2 billion space makes exhaustion vanishingly unlikely.

### Board not found (404)

`getBoardBySlug` returns `null` when no row matches. The route handler maps this to a `404` with `{ "error": "Board not found" }`.

### AI Medium failure during board creation

`generateOpeningPost()` is called after the board row is committed. Any thrown error or rejection is caught; the response is sent with `opening_post: null`. The board record is already durable at that point. This matches Requirement 1 AC 3.

```ts
let openingPost: Post | null = null;
try {
  openingPost = await generateOpeningPost(board);
} catch {
  // board creation succeeds regardless
}
res.status(201).json({ board, opening_post: openingPost });
```

### Session authentication (401)

An Express middleware (owned by spec 04) attaches `req.session` on write endpoints. If the session is missing or invalid, the middleware returns `401` before the board route handler runs.

---

## Testing Strategy

**Unit tests** are colocated with their modules (e.g., `server/db/boards.test.ts`, `server/routes/boards.test.ts`). They cover:

- Slug generation logic: specific examples (title with spaces, special characters, Unicode) and boundary edge cases.
- Validation: each field's min and max boundary (length 0, length at limit, length at limit+1).
- 404 path: request for a non-existent slug.
- AI Medium failure path: board row is committed and response contains `opening_post: null`.

**Property-based tests** live in `tests/board-management/` and use [fast-check](https://github.com/dubzzz/fast-check) (TypeScript-native). Each test runs a minimum of 100 iterations.

| Property                                  | Test file                                     | fast-check arbitraries                                                                                                                             |
| ----------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1 Slug uniqueness                        | `tests/board-management/slug.test.ts`         | `fc.array(fc.string(), { minLength: 2 })` sharing a fixed title                                                                                    |
| P2 Validation rejects out-of-range inputs | `tests/board-management/validation.test.ts`   | `fc.oneof(fc.constant(''), fc.string({ minLength: 201 }))` for title/theme; `fc.oneof(fc.constant(''), fc.string({ minLength: 501 }))` for persona |
| P3 Board list fields                      | `tests/board-management/list.test.ts`         | `fc.array(fc.record({ title, theme_prompt, medium_persona }), { minLength: 1 })`                                                                   |
| P4 List ordering                          | `tests/board-management/list.test.ts`         | Same as P3 with controlled `last_activity_at` values                                                                                               |
| P5 Post window                            | `tests/board-management/board-detail.test.ts` | `fc.integer({ min: 101, max: 500 })` for post count                                                                                                |
| P6 Idempotent schema init                 | `tests/board-management/schema.test.ts`       | `fc.integer({ min: 2, max: 10 })` for call count                                                                                                   |
| P7 last_activity_at ≥ created_at          | `tests/board-management/schema.test.ts`       | `fc.record({ title, theme_prompt, medium_persona })`                                                                                               |

Each test is tagged with:

```
// Feature: 01-board-management, Property N: <property text>
```

**Integration tests** (1–2 examples each) cover:

- Full board creation with a mocked AI Medium returning a post.
- Full board creation with a mocked AI Medium that throws.
- `GET /api/boards/:slug` returns the opening post inserted by the board creation flow.

These use an in-memory SQLite instance spun up per test file.
