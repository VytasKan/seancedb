# Design Document: Real-Time Posting

## Overview

Real-time posting is the live communication layer of SeanceDB. It owns the `posts` SQLite table, the HTTP endpoint that accepts story fragments, the WebSocket infrastructure that pushes events to all board participants, the in-memory rate limiter, and the two React views (Candlelit and Terminal) that render the live feed.

This spec depends on `01-board-management` for the `boards` table and slug resolution, on `04-user-session` for the session authentication middleware, and is consumed by `03-ai-medium` for the `broadcastMediumChanneling()` function it exports.

---

## Architecture

### HTTP Post Flow

```mermaid
sequenceDiagram
    participant Browser
    participant React (ui/)
    participant posts.ts (server/routes/)
    participant schema.ts (server/db/)
    participant rate-limiter
    participant broadcast.ts (server/realtime/)
    participant medium/ (server/medium/)
    participant SQLite

    Browser->>React (ui/): user submits story fragment
    React (ui/)->>posts.ts (server/routes/): POST /api/boards/:slug/posts
    posts.ts->>posts.ts: resolve session (middleware, spec 04)
    posts.ts->>schema.ts: getBoardBySlug(slug)
    schema.ts->>SQLite: SELECT boards WHERE slug=?
    SQLite-->>schema.ts: board row | null
    posts.ts->>rate-limiter: check(sessionId, boardId)
    alt rate limit exceeded
        posts.ts-->>React (ui/): 429 Too Many Requests
    else within limit
        posts.ts->>schema.ts: insertPost(row)
        schema.ts->>SQLite: INSERT posts; UPDATE boards.last_activity_at
        posts.ts-->>React (ui/): 201 Created { post }
        posts.ts->>broadcast.ts: broadcastToBoard(boardId, POST_CREATED)
        posts.ts->>medium/: triggerMedium(board, post) [async, fire-and-forget]
    end
```

### WebSocket Lifecycle

```mermaid
sequenceDiagram
    participant Browser
    participant ws-server.ts (server/realtime/)
    participant broadcast.ts (server/realtime/)
    participant resolveSession (spec 04)

    Browser->>ws-server.ts: WS upgrade /ws?boardSlug=<slug>
    ws-server.ts->>resolveSession: cookie / X-Session-Token query param
    alt invalid / missing session
        ws-server.ts-->>Browser: close(4001, "Unauthorized")
    else valid session
        ws-server.ts->>broadcast.ts: registerSocket(boardId, ws, session)
        broadcast.ts-->>Browser: PRESENCE_UPDATE { handles }
        loop while connected
            broadcast.ts-->>Browser: POST_CREATED | MEDIUM_CHANNELING
        end
        Browser-->>ws-server.ts: disconnect
        ws-server.ts->>broadcast.ts: unregisterSocket(ws)
        broadcast.ts-->>Browser (others): PRESENCE_UPDATE { handles }
    end
```

### Module Map

| Module | Responsibility |
|---|---|
| `server/routes/posts.ts` | HTTP handler for `POST /api/boards/:slug/posts`; validation, rate-limit check, insert, broadcast trigger, medium trigger |
| `server/db/schema.ts` | `posts` DDL (alongside `boards` and `sessions`); `insertPost()`, typed query helpers |
| `server/realtime/ws-server.ts` | Mounts WebSocket server on the shared HTTP server; authenticates upgrade requests; delegates room management to broadcast.ts |
| `server/realtime/broadcast.ts` | Room registry (`Map<boardId, Set<WebSocket>>`); presence tracking; exports broadcast and channeling functions |
| `server/realtime/rate-limiter.ts` | In-memory sliding-window rate limiter; no external dependencies |
| `ui/src/lib/useBoardSocket.ts` | React hook wrapping the WebSocket connection; dispatches incoming events into local state |
| `ui/src/pages/BoardView.tsx` | Route-level page; owns view-toggle state; passes state/events to child feed components |
| `ui/src/components/CandelitFeed.tsx` | Candlelit web feed; renders posts with typewriter animation for medium entries |
| `ui/src/components/TerminalFeed.tsx` | Phosphor-green BBS/IRC terminal feed; parses slash commands; character-by-character append for medium posts |

---

## Components and Interfaces

### `server/routes/posts.ts`

Registers one route:

```
POST /api/boards/:slug/posts
```

**Responsibilities:**

1. Session authentication via `req.session` (attached by spec 04 middleware before this handler runs). Returns `401` if absent.
2. Resolve `board_id` from `:slug` via `getBoardBySlug`. Returns `404` if not found.
3. Validate `content`: non-empty, ≤ 1,000 characters. Returns `400` if invalid.
4. Check the sliding-window rate limiter via `checkRateLimit(sessionId, boardId)`. Returns `429` if exceeded; does **not** call `triggerMedium`.
5. Insert post via `insertPost(...)`. Returns `201 { post }`.
6. Broadcast `POST_CREATED` via `broadcastToBoard(boardId, payload)`.
7. Fire-and-forget `triggerMedium(board, post)` from `server/medium/`.

**Request body:**

```ts
{
  content: string;   // 1–1000 characters
  summon?: boolean;  // optional; true signals immediate Medium trigger (spec 03)
}
```

**Success `201`:**

```ts
{
  post: {
    id: string;
    board_id: string;
    author_type: "human";
    handle: string;
    content: string;
    created_at: number; // Unix ms
  }
}
```

---

### `server/db/schema.ts` — posts additions

New DDL run at startup (alongside existing `boards` and `sessions` tables):

```sql
CREATE TABLE IF NOT EXISTS posts (
  id          TEXT    PRIMARY KEY,
  board_id    TEXT    NOT NULL REFERENCES boards(id),
  author_type TEXT    NOT NULL CHECK(author_type IN ('human', 'medium')),
  handle      TEXT    NOT NULL,
  content     TEXT    NOT NULL,
  created_at  INTEGER NOT NULL
);
```

New trigger to maintain `boards.last_activity_at`:

```sql
CREATE TRIGGER IF NOT EXISTS update_board_activity
AFTER INSERT ON posts
FOR EACH ROW
BEGIN
  UPDATE boards SET last_activity_at = NEW.created_at WHERE id = NEW.board_id;
END;
```

New exports:

```ts
insertPost(row: Omit<Post, never>): Post
getRecentPosts(boardId: string, limit: number): Post[]
```

`Post` type:

```ts
interface Post {
  id: string;
  board_id: string;
  author_type: "human" | "medium";
  handle: string;
  content: string;
  created_at: number;
}
```

---

### `server/realtime/rate-limiter.ts`

Pure in-memory sliding-window implementation with no external dependencies.

```ts
// Internal state
const windows: Map<string, number[]> = new Map(); // key: `${sessionId}:${boardId}`

function checkRateLimit(sessionId: string, boardId: string): boolean
// Returns true if the request is allowed (within limit), false if it exceeds the limit.
// Internally prunes timestamps older than 10 seconds and checks count <= 5.

function resetRateLimit(sessionId: string, boardId: string): void
// Used in tests only — resets the window for a given key.
```

Window key: `${sessionId}:${boardId}` — this scopes the limit per session per board, matching the requirement.

---

### `server/realtime/ws-server.ts`

Mounts a `ws` WebSocket server on the existing Node.js HTTP server instance:

```ts
function mountWebSocketServer(httpServer: http.Server): void
```

**Upgrade handling:**

1. Parse `boardSlug` from the query string.
2. Resolve the session via `seance_session` cookie or `X-Session-Token` query parameter using `resolveSession()` (spec 04).
3. If no valid session: close the WebSocket with code `4001`, reason `"Unauthorized"`. Do **not** call `registerSocket`.
4. Resolve `board_id` from slug. If not found: close with code `4404`, reason `"Board not found"`.
5. Call `registerSocket(boardId, ws, session)`.
6. Attach a `close` handler that calls `unregisterSocket(ws)`.

---

### `server/realtime/broadcast.ts`

Room and presence registry. This module holds two data structures in module scope:

```ts
const rooms: Map<string, Set<WebSocket>> = new Map();      // boardId → sockets
const presence: Map<string, Map<string, string>> = new Map(); // boardId → sessionId → handle
```

Exports:

```ts
function registerSocket(boardId: string, ws: WebSocket, session: Session): void
// Adds ws to rooms[boardId]. Adds session to presence[boardId]. Calls broadcastPresenceUpdate(boardId).

function unregisterSocket(ws: WebSocket): void
// Removes ws from its room (tracked via a WeakMap<WebSocket, boardId>).
// Removes the session from presence. Calls broadcastPresenceUpdate(boardId).

function broadcastToBoard(boardId: string, payload: object): void
// Serializes payload as JSON and sends to every socket in rooms[boardId].

function broadcastPresenceUpdate(boardId: string): void
// Collects all handles from presence[boardId] and sends PRESENCE_UPDATE to all sockets in the room.

function broadcastMediumChanneling(boardId: string, active: boolean, persona?: string): void
// Sends MEDIUM_CHANNELING event to all sockets in rooms[boardId].
// Called by server/medium/ (spec 03).
```

A private `WeakMap<WebSocket, string>` maps each socket back to its `boardId` so `unregisterSocket` can locate the right room without a full scan.

---

### `ui/src/lib/useBoardSocket.ts`

```ts
interface BoardSocketState {
  posts: Post[];
  handles: string[];         // current presence list
  mediumChanneling: boolean;
  mediumPersona: string | null;
  connected: boolean;
}

function useBoardSocket(boardSlug: string): BoardSocketState & {
  sendPost: (content: string, summon?: boolean) => void;
}
```

**Behavior:**

- Opens a WebSocket to `/ws?boardSlug=${boardSlug}` on mount; closes on unmount.
- Dispatches incoming events into local state using `useReducer`:
  - `POST_CREATED` → appends to `posts`, deduplicates by `id`.
  - `PRESENCE_UPDATE` → replaces `handles`.
  - `MEDIUM_CHANNELING` → sets `mediumChanneling` and `mediumPersona`.
- `sendPost` calls `POST /api/boards/:slug/posts` over HTTP (not via the WebSocket), then lets the server broadcast back via the socket.

---

### `ui/src/pages/BoardView.tsx`

Owns the view-toggle state:

```ts
type ViewMode = "candlelit" | "terminal";
const [viewMode, setViewMode] = useState<ViewMode>("candlelit");
```

Calls `useBoardSocket(slug)` once and passes `posts`, `handles`, `mediumChanneling`, `sendPost` as props to whichever feed component is active. The WebSocket connection is shared — toggling the view does **not** reconnect.

Also calls `useBoard(slug)` (from spec 01) for the initial board metadata (title, theme, persona) needed before any posts arrive.

---

### `ui/src/components/CandelitFeed.tsx`

```ts
interface CandelitFeedProps {
  posts: Post[];
  handles: string[];
  mediumChanneling: boolean;
  mediumPersona: string | null;
  onSendPost: (content: string) => void;
}
```

- Renders posts as styled cards; human posts left-aligned, medium posts centered with atmospheric styling.
- When `mediumChanneling` is true, renders a pulsing "the medium stirs…" indicator.
- Medium posts (`author_type === 'medium'`) animate character-by-character via a CSS `@keyframes` typewriter on the content `<span>`.

---

### `ui/src/components/TerminalFeed.tsx`

```ts
interface TerminalFeedProps {
  posts: Post[];
  handles: string[];
  mediumChanneling: boolean;
  mediumPersona: string | null;
  onSendPost: (content: string, summon?: boolean) => void;
  onNick: (name: string) => void;
  onClear: () => void;
}
```

**Slash command parsing** (pure function, exported for testing):

```ts
type ParsedCommand =
  | { type: "nick"; name: string }
  | { type: "who" }
  | { type: "summon"; content: string }
  | { type: "clear" }
  | { type: "post"; content: string };

function parseTerminalInput(input: string): ParsedCommand
```

- `/nick <name>` → `{ type: "nick", name }` → calls `PATCH /api/sessions/me` via `onNick`.
- `/who` → `{ type: "who" }` → renders presence list from `handles` prop; no server call.
- `/summon <text>` → `{ type: "summon", content }` → calls `onSendPost(content, true)`.
- `/clear` → `{ type: "clear" }` → calls `onClear`, which resets local scroll buffer only.
- Anything else → `{ type: "post", content: input }`.

Medium posts animate via character-by-character append in a `useEffect` that steps through the content string at ~40 ms per character.

---

## Data Models

### `posts` DDL

```sql
CREATE TABLE IF NOT EXISTS posts (
  id          TEXT    PRIMARY KEY,
  board_id    TEXT    NOT NULL REFERENCES boards(id),
  author_type TEXT    NOT NULL CHECK(author_type IN ('human', 'medium')),
  handle      TEXT    NOT NULL,
  content     TEXT    NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE TRIGGER IF NOT EXISTS update_board_activity
AFTER INSERT ON posts
FOR EACH ROW
BEGIN
  UPDATE boards SET last_activity_at = NEW.created_at WHERE id = NEW.board_id;
END;
```

### WebSocket Event Payloads

#### `POST_CREATED`

```ts
{
  type: "POST_CREATED";
  post: {
    id: string;
    board_id: string;
    author_type: "human" | "medium";
    handle: string;
    content: string;
    created_at: number;
  };
}
```

#### `PRESENCE_UPDATE`

```ts
{
  type: "PRESENCE_UPDATE";
  handles: string[]; // all currently connected handles for the board room
}
```

#### `MEDIUM_CHANNELING`

```ts
// Start of channeling
{ type: "MEDIUM_CHANNELING"; active: true; persona: string }

// End of channeling (success or failure)
{ type: "MEDIUM_CHANNELING"; active: false }
```

### Rate-Limit Window Structure

In-memory only; never persisted to SQLite.

```ts
// Key: `${sessionId}:${boardId}`
// Value: array of Unix ms timestamps of recent posts
const windows: Map<string, number[]>;
```

On each `checkRateLimit` call:

1. Prune timestamps older than `Date.now() - 10_000`.
2. If `timestamps.length >= 5` → return `false` (blocked).
3. Push `Date.now()` → return `true` (allowed).

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: No duplicate `POST_CREATED` delivery

*For any* single post insert, the broadcast manager SHALL emit exactly one `POST_CREATED` event to each WebSocket socket currently registered in that board's room — no more, no fewer.

**Validates: Requirements 1.2**

### Property 2: Rate limit enforced at the boundary

*For any* session and board, if that session submits more than 5 posts to that board within any 10-second window, every request beyond the 5th SHALL return `429 Too Many Requests`, and `triggerMedium` SHALL NOT be called for any of those blocked requests.

**Validates: Requirements 1.5**

### Property 3: Presence consistency after connect/disconnect sequences

*For any* sequence of WebSocket connect and disconnect events on a board, the `PRESENCE_UPDATE` payload emitted after the final event SHALL contain exactly the set of handles whose sockets are currently open in that board's room — no additions, no omissions.

**Validates: Requirements 2.1, 2.2**

### Property 4: `last_activity_at` monotonicity

*For any* sequence of post inserts to a board, `boards.last_activity_at` SHALL be greater than or equal to its value before each insert, and SHALL equal the `created_at` of the most recently inserted post when that post's `created_at` is the maximum in the sequence.

**Validates: Requirements 0.2**

### Property 5: WebSocket auth gate

*For any* WebSocket upgrade attempt that carries a missing or unrecognized session token, the connection SHALL be closed with code `4001` before `registerSocket` is ever called — meaning no room entry, no presence entry, and no `PRESENCE_UPDATE` broadcast occurs for that connection attempt.

**Validates: Requirements 2.3**

---

## Error Handling

### `400 Bad Request` — content validation

Returned when `content` is absent, empty (zero characters), or exceeds 1,000 characters.

```json
{ "error": "content must be between 1 and 1000 characters" }
```

The check runs before the rate-limit window is incremented — an invalid request does not consume a rate-limit slot.

### `401 Unauthorized` — missing or invalid session

The session middleware (spec 04) intercepts the request before the post handler runs. No session means no access to any write endpoint.

### `404 Not Found` — slug not found

```json
{ "error": "Board not found" }
```

Returned by the post route if `getBoardBySlug(slug)` returns `null`.

### `429 Too Many Requests` — rate limit exceeded

```json
{ "error": "Rate limit exceeded. Please wait before posting again." }
```

The post is not inserted, `broadcastToBoard` is not called, and `triggerMedium` is not called.

### WebSocket close `4001` — unauthorized upgrade

Triggered by `ws-server.ts` when `resolveSession` returns null. The socket is closed before `registerSocket` runs. The client UI should surface a re-authentication prompt on receiving this code.

### WebSocket close `4404` — board not found

Triggered when the `boardSlug` query parameter cannot be resolved to a `board_id`. Closes the connection before room registration.

### Medium trigger failure

`triggerMedium` is fire-and-forget; any error it throws is caught inside `server/medium/` (spec 03) and does not affect the HTTP `201` response or the `POST_CREATED` broadcast.

---

## Testing Strategy

**Unit tests** are colocated with their modules (e.g., `server/realtime/rate-limiter.test.ts`, `server/realtime/broadcast.test.ts`, `ui/src/components/TerminalFeed.test.ts`). They cover:

- Rate limiter: boundary at exactly 5 posts, boundary crossing into 6th, window expiry after 10 s.
- Slug-not-found 404 path in the post route.
- `parseTerminalInput`: each slash command variant and edge cases (unknown command, `/summon` with empty content, `/nick` with invalid characters).
- `useBoardSocket` reducer: deduplication of `POST_CREATED` events with matching `id`.

**Property-based tests** live in `tests/real-time-posting/` and use [fast-check](https://github.com/dubzzz/fast-check) (TypeScript-native). Each test runs a minimum of 100 iterations.

| Property | Test file | fast-check arbitraries |
|---|---|---|
| P1 No duplicate broadcast | `tests/real-time-posting/broadcast.test.ts` | `fc.array(fc.record({ ... }), { minLength: 1 })` for sockets; mock WebSocket with send spy |
| P2 Rate limit boundary | `tests/real-time-posting/rate-limiter.test.ts` | `fc.integer({ min: 6, max: 20 })` for post count; `fc.string()` for sessionId/boardId |
| P3 Presence consistency | `tests/real-time-posting/broadcast.test.ts` | `fc.array(fc.oneof(fc.constant('connect'), fc.constant('disconnect')))` for event sequences |
| P4 `last_activity_at` monotonicity | `tests/real-time-posting/schema.test.ts` | `fc.array(fc.integer({ min: 1 }), { minLength: 1 })` for `created_at` sequences |
| P5 WS auth gate | `tests/real-time-posting/ws-server.test.ts` | `fc.oneof(fc.constant(undefined), fc.string())` for token; mock `resolveSession` returning null |

Each test is tagged:

```ts
// Feature: 02-real-time-posting, Property N: <property text>
```

**Integration tests** (1–3 examples each, in `tests/real-time-posting/integration.test.ts`) cover:

- Full post submission flow with an in-memory SQLite instance: insert, broadcast spy, `last_activity_at` updated.
- WebSocket connection with a valid session: socket registered, `PRESENCE_UPDATE` emitted with correct handle.
- WebSocket disconnection: socket removed, updated `PRESENCE_UPDATE` emitted.
- Rate-limit integration: 5 posts succeed, 6th returns 429, Medium mock not called on the 6th.

## Amendment A: Kiro Crew hosting (Server-Sent Events transport)

See requirements Amendment A. The gateway proxy cannot carry WebSockets, so the UI receives board events over SSE.

```mermaid
sequenceDiagram
    participant Browser
    participant Gateway as Kiro Crew gateway
    participant sse as server/realtime/sse.ts
    participant broadcast as server/realtime/broadcast.ts
    Browser->>Gateway: GET /apps/seancedb/api/boards/:slug/events (X-Seance-Session)
    Gateway->>sse: GET /api/boards/:slug/events (signed)
    sse->>broadcast: registerSocket(boardId, subscriber, session)
    broadcast-->>Browser: data: {"type":"PRESENCE_UPDATE",...}
    loop every 25s
        sse-->>Browser: : keep-alive
    end
    Browser--xsse: disconnect
    sse->>broadcast: unregisterSocket(subscriber)
```

| File | Change |
|---|---|
| `server/realtime/broadcast.ts` | Rooms hold a `Subscriber` (`{ send(data: string): void }`) instead of a concrete `WebSocket`. A `ws` WebSocket satisfies the interface, so existing callers and tests are unchanged. |
| `server/realtime/sse.ts` | `makeEventsRouter(db, requireSession)` mounts `GET /boards/:slug/events`. It wraps the response in a `Subscriber` whose `send` writes `data: <json>\n\n`, registers it, starts a 25 s keep-alive timer, and unregisters on `close`. |
| `ui/src/lib/useBoardSocket.ts` | Opens the stream with `fetch`, parses `data:` frames, and dispatches them into the existing reducer. Reconnects with exponential backoff (1 s doubling to 15 s). The hook name and return shape are unchanged. |

### Property 6: SSE auth gate

*For any* request to `/api/boards/:slug/events` without a valid session token, the server SHALL respond 401 and `registerSocket` SHALL never be called.

Tests: `server/realtime/sse.test.ts` covers the 401 and 404 paths, frame format, keep-alive interval, and unregistering on disconnect.
