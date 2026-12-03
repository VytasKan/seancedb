# Design Document: User Session

## Overview

User sessions provide lightweight, persistent identity for SeanceDB visitors. Every post, presence entry, and moderation action is attributed to a session, so the haunted BBS has named participants without requiring email signups or OAuth flows.

This spec owns three HTTP endpoints (`POST /api/sessions`, `GET /api/sessions/me`, `PATCH /api/sessions/me`), the `sessions` SQLite table (initialized alongside the `boards` table in `server/db/schema.ts`), a reusable `requireSession` Express middleware and `resolveSession` helper, and the React hook and UI component that manage identity on the frontend.

It does not own WebSocket room management, the `broadcastPresenceUpdate` call (spec 02), or any AI Medium behaviour (spec 03).

---

## Architecture

### Request Flow

```mermaid
sequenceDiagram
    participant Browser
    participant useSession (ui/src/lib/)
    participant sessions.ts (server/routes/)
    participant session-middleware.ts (server/lib/)
    participant schema.ts (server/db/)
    participant SQLite

    %% First visit – no cookie
    Browser->>useSession (ui/src/lib/): mount (no seance_session cookie)
    useSession (ui/src/lib/)->>sessions.ts (server/routes/): POST /api/sessions
    sessions.ts (server/routes/)->>schema.ts (server/db/): insertSession(id, handle, sigil)
    schema.ts (server/db/)->>SQLite: INSERT INTO sessions
    SQLite-->>schema.ts (server/db/): ok
    schema.ts (server/db/)-->>sessions.ts (server/routes/): Session row
    sessions.ts (server/routes/)-->>Browser: Set-Cookie: seance_session=<token>; JSON {id, handle, sigil}
    Browser-->>useSession (ui/src/lib/): session state populated

    %% Return visit – cookie present
    Browser->>useSession (ui/src/lib/): mount (seance_session cookie present)
    useSession (ui/src/lib/)->>sessions.ts (server/routes/): GET /api/sessions/me
    sessions.ts (server/routes/)->>session-middleware.ts (server/lib/): resolveSession(req)
    session-middleware.ts (server/lib/)->>schema.ts (server/db/): getSessionById(id)
    schema.ts (server/db/)->>SQLite: SELECT FROM sessions
    SQLite-->>schema.ts (server/db/): row | undefined
    schema.ts (server/db/)-->>session-middleware.ts (server/lib/): Session | null
    session-middleware.ts (server/lib/)-->>sessions.ts (server/routes/): Session | null
    sessions.ts (server/routes/)-->>Browser: 200 {id, handle, sigil} or 401

    %% Handle update
    Browser->>sessions.ts (server/routes/): PATCH /api/sessions/me {handle}
    sessions.ts (server/routes/)->>session-middleware.ts (server/lib/): requireSession middleware
    session-middleware.ts (server/lib/)-->>sessions.ts (server/routes/): req.session attached
    sessions.ts (server/routes/)->>schema.ts (server/db/): updateSessionHandle(id, handle)
    schema.ts (server/db/)->>SQLite: UPDATE sessions
    sessions.ts (server/routes/)-->>Browser: 200 {id, handle, sigil}
    sessions.ts (server/routes/)->>broadcast.ts (server/realtime/): broadcastPresenceUpdate(boardId)
```

### Module Map

| Module                                 | Responsibility                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------- |
| `server/routes/sessions.ts`            | HTTP handler registration for all three session endpoints; request validation; response shaping |
| `server/db/schema.ts`                  | `CREATE TABLE IF NOT EXISTS sessions` DDL (additive); typed query helpers for sessions      |
| `server/lib/session-middleware.ts`     | `resolveSession(req)` helper; `requireSession` Express middleware                           |
| `ui/src/lib/useSession.ts`             | React hook: checks for existing session on mount, mints new one if absent                  |
| `ui/src/components/HandleEditor.tsx`   | Presentational component for editing the user's display handle                             |

---

## Components and Interfaces

### `server/routes/sessions.ts`

Registers three routes on the Express app:

```
POST   /api/sessions
GET    /api/sessions/me
PATCH  /api/sessions/me
```

**`POST /api/sessions`** — public, no auth required.

1. Generate a UUID v4 session ID.
2. Pick a random handle from `<Adjective>_<number>` format using a wordlist of spooky adjectives and a random 3-digit integer (100–999).
3. Pick a random sigil from a fixed array of safe Unicode glyphs (1–3 characters).
4. Call `insertSession(id, handle, sigil, created_at)`.
5. Set the `seance_session` HTTP-only cookie: `SameSite=Strict; Path=/`.
6. Return `201 { id, handle, sigil }`.

**`GET /api/sessions/me`** — calls `resolveSession(req)` directly (not the full middleware, so it can distinguish missing vs. invalid).

- Valid session → `200 { id, handle, sigil }`.
- Missing or invalid token → `401 Unauthorized`.

**`PATCH /api/sessions/me`** — protected by `requireSession`.

1. Validate `body.handle` against `/^[a-zA-Z0-9_]{2,24}$/`.
2. If invalid → `400 Bad Request` with a descriptive `error` field.
3. Call `updateSessionHandle(req.session.id, handle)`.
4. Call `broadcastPresenceUpdate` for every board room the session currently occupies (the Broadcast Manager from spec 02 tracks active WebSocket sessions by ID).
5. Return `200 { id, handle, sigil }` reflecting the updated state.

### `server/db/schema.ts` (additive)

Adds to the existing schema init:

```sql
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT    PRIMARY KEY,
  handle     TEXT    NOT NULL,
  sigil      TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
```

Exports typed query helpers:

- `insertSession(id, handle, sigil, created_at): Session` — inserts and returns the new row.
- `getSessionById(id): Session | null` — look up by primary key.
- `updateSessionHandle(id, handle): Session` — `UPDATE sessions SET handle = ? WHERE id = ?`, returns the updated row.

### `server/lib/session-middleware.ts`

**`resolveSession(req: Request): Promise<Session | null>`**

Reads the token from, in order:
1. The `seance_session` HTTP-only cookie.
2. The `X-Session-Token` request header.

Calls `getSessionById(token)`. Returns the `Session` row or `null` if not found.

**`requireSession` Express middleware**

```ts
async function requireSession(req, res, next) {
  const session = await resolveSession(req);
  if (!session) return res.status(401).json({ error: "Unauthorized" });
  req.session = session;
  next();
}
```

Applied to: `POST /api/boards`, `POST /api/boards/:slug/posts`, `PATCH /api/sessions/me`, and any future authenticated write endpoints.

The `resolveSession` function is also exported and called by the WebSocket Broadcast Manager (spec 02) to authenticate incoming connections.

### `ui/src/lib/useSession.ts`

```ts
interface Session {
  id: string;
  handle: string;
  sigil: string;
}

function useSession(): {
  session: Session | null;
  loading: boolean;
  error: string | null;
  updateHandle: (handle: string) => Promise<void>;
}
```

**Mount logic:**

1. Attempt `GET /api/sessions/me` via the `@kirocrew/app-sdk` HTTP helper.
2. If `200` → store the returned session in state.
3. If `401` → call `POST /api/sessions`, store the returned session in state.
4. Any network error → surface via the `error` field; `session` remains `null`.

**`updateHandle(handle)`:**

Calls `PATCH /api/sessions/me { handle }`. On success, updates local state. On `400`, propagates the error message so the caller can display it.

### `ui/src/components/HandleEditor.tsx`

Stateless-ish controlled component. Props:

```ts
interface HandleEditorProps {
  currentHandle: string;
  sigil: string;
  onSave: (handle: string) => Promise<void>; // calls useSession().updateHandle
}
```

Renders an inline text input pre-filled with `currentHandle`. Shows the `sigil` as a non-editable prefix badge. Validates the input locally (same regex) before calling `onSave`; shows inline error on `400` responses.

---

## Data Models

### `sessions` Table

```sql
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT    PRIMARY KEY,     -- UUID v4, used as the session token
  handle     TEXT    NOT NULL,        -- display name shown on posts and presence lists
  sigil      TEXT    NOT NULL,        -- 1–3 Unicode glyphs, decorative avatar
  created_at INTEGER NOT NULL         -- Unix ms
);
```

No uniqueness constraint on `handle` — two sessions may share a display name. The UI distinguishes them by `sigil`.

### `Session` TypeScript type (shared shape, not a barrel export)

```ts
interface Session {
  id: string;       // UUID v4
  handle: string;
  sigil: string;
  created_at: number; // Unix ms; not returned to the browser in GET /sessions/me
}
```

### `req.session` type (Express request augmentation)

```ts
// server/lib/session-middleware.ts
declare global {
  namespace Express {
    interface Request {
      session?: { id: string; handle: string; sigil: string };
    }
  }
}
```

### Request / Response Shapes

#### `POST /api/sessions`

**Request:** no body required.

**Success `201`:**

```ts
{
  id: string;     // UUID v4
  handle: string; // e.g. "Specter_419"
  sigil: string;  // e.g. "👁"
}
```

Also sets `Set-Cookie: seance_session=<id>; HttpOnly; SameSite=Strict; Path=/`.

#### `GET /api/sessions/me`

**Success `200`:**

```ts
{
  id: string;
  handle: string;
  sigil: string;
}
```

**Errors:**

- `401` — missing or unrecognized token.

#### `PATCH /api/sessions/me`

**Request body:**

```ts
{
  handle: string; // 2–24 chars, [a-zA-Z0-9_]
}
```

**Success `200`:**

```ts
{
  id: string;
  handle: string; // the updated handle
  sigil: string;
}
```

**Errors:**

- `400` — `{ "error": "handle must be 2–24 alphanumeric/underscore characters" }`.
- `401` — missing or invalid session.

---

## Correctness Properties

_A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees._

### Property 1: Session mint always produces distinct IDs

_For any_ number of sequential calls to `POST /api/sessions`, each returned `id` SHALL be unique across all prior responses in that run. No two sessions may share an ID.

**Validates: Requirements 1.3**

### Property 2: Session retrieval round-trip

_For any_ session minted by `POST /api/sessions`, calling `GET /api/sessions/me` with the returned session token SHALL return an object with `{ id, handle, sigil }` values identical to those returned by the mint response.

**Validates: Requirements 1.4**

### Property 3: Unauthorized token always returns 401

_For any_ string that is not the `id` of an existing session, sending it as the `seance_session` cookie or `X-Session-Token` header to `GET /api/sessions/me` SHALL return `401 Unauthorized`. The response body SHALL NOT contain any session data.

**Validates: Requirements 1.4, 3.1**

### Property 4: Valid handle update is reflected in subsequent reads

_For any_ valid handle string matching `/^[a-zA-Z0-9_]{2,24}$/`, calling `PATCH /api/sessions/me { handle }` with an authenticated session and then `GET /api/sessions/me` SHALL return the new handle. The `id` and `sigil` SHALL be unchanged.

**Validates: Requirements 2.1**

### Property 5: Invalid handles are rejected without mutating the session

_For any_ string that does not match `/^[a-zA-Z0-9_]{2,24}$/` (empty, too long, or containing forbidden characters), calling `PATCH /api/sessions/me { handle }` SHALL return `400 Bad Request`, and a subsequent `GET /api/sessions/me` SHALL return the session's handle unchanged from before the PATCH.

**Validates: Requirements 2.2**

### Property 6: requireSession blocks all unauthenticated write requests

_For any_ write endpoint protected by `requireSession`, sending a request without a valid session token SHALL return `401 Unauthorized` and SHALL NOT invoke the downstream route handler (i.e., no database writes occur).

**Validates: Requirements 3.1**

### Property 7: Idempotent schema initialization

_For any_ number N ≥ 1 of sequential calls to the schema initialization function, the resulting `sessions` table structure (column names, types, and constraints) SHALL be identical to the structure produced by a single call, and no existing session rows SHALL be lost.

**Validates: Requirements 0.1**

### Property 8: Handle non-uniqueness at database level

_For any_ handle string, inserting two sessions with the same handle SHALL succeed without raising a constraint error. Both rows SHALL be retrievable by their distinct IDs.

**Validates: Requirements 0.2**

---

## Error Handling

### Missing or invalid session token (401)

`resolveSession` checks cookie then header, then queries `getSessionById`. If the token is absent or the query returns `null`, the response is `401 { "error": "Unauthorized" }`. The middleware short-circuits before the route handler runs; no DB writes happen.

### Invalid handle (400)

The `PATCH /api/sessions/me` handler validates `body.handle` against `/^[a-zA-Z0-9_]{2,24}$/` before touching the database. A failing check returns `400 { "error": "handle must be 2–24 alphanumeric/underscore characters" }`. The session row is not modified.

### Concurrent handle update

SQLite serializes writes. The last `PATCH` wins. No optimistic locking is needed for this hackathon scope.

### `broadcastPresenceUpdate` failure

If `broadcastPresenceUpdate` throws after a successful handle update, the error is caught and logged. The `PATCH` response is still `200` — the handle is durable in SQLite even if the live presence broadcast failed.

```ts
try {
  broadcastPresenceUpdate(activeBoardIds);
} catch (err) {
  console.error("[sessions] broadcastPresenceUpdate failed:", err);
}
```

### `useSession` network errors

If both `GET /api/sessions/me` and `POST /api/sessions` fail (network down, server error), `useSession` sets `error` to a human-readable message and leaves `session: null`. The UI should render an error state rather than a blank session.

---

## Testing Strategy

**Unit tests** are colocated with their modules:

- `server/db/sessions.test.ts` — `insertSession`, `getSessionById`, `updateSessionHandle`, duplicate handle insertion.
- `server/lib/session-middleware.test.ts` — `resolveSession` with cookie, with header, with absent token, with unknown token; `requireSession` calls `next()` on success and returns 401 on failure.
- `server/routes/sessions.test.ts` — `POST /api/sessions` response shape; `GET /api/sessions/me` valid and invalid cases; `PATCH /api/sessions/me` valid, too-short, too-long, invalid-chars cases.

Unit tests focus on specific examples and edge cases; they do not replace the property tests below.

**Property-based tests** live in `tests/user-session/` and use [fast-check](https://github.com/dubzzz/fast-check) (TypeScript-native). Each test runs a minimum of 100 iterations.

| Property                                          | Test file                                           | fast-check arbitraries                                                                                                                           |
| ------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1 Session mint produces distinct IDs             | `tests/user-session/session-mint.test.ts`           | `fc.integer({ min: 2, max: 50 })` for mint count; assert all returned IDs are pairwise distinct                                                  |
| P2 Session retrieval round-trip                   | `tests/user-session/session-round-trip.test.ts`     | Mint one session per iteration; GET /api/sessions/me and compare fields                                                                          |
| P3 Unauthorized token returns 401                 | `tests/user-session/session-auth.test.ts`           | `fc.string()` filtered to exclude known valid IDs; assert 401                                                                                    |
| P4 Valid handle update is reflected               | `tests/user-session/handle-update.test.ts`          | `fc.stringMatching(/^[a-zA-Z0-9_]{2,24}$/)` for valid handles; PATCH then GET and compare                                                       |
| P5 Invalid handles rejected without mutation      | `tests/user-session/handle-validation.test.ts`      | `fc.oneof(fc.constant(''), fc.constant('x'), fc.string({ minLength: 25 }), fc.string().filter(s => /[^a-zA-Z0-9_]/.test(s)))` for invalid handles |
| P6 requireSession blocks unauthenticated writes   | `tests/user-session/middleware.test.ts`             | `fc.string()` for arbitrary tokens not in DB; assert 401 and that mock route handler was not called                                              |
| P7 Idempotent schema init                         | `tests/user-session/schema.test.ts`                 | `fc.integer({ min: 2, max: 10 })` for call count; inspect PRAGMA table_info                                                                      |
| P8 Handle non-uniqueness                          | `tests/user-session/schema.test.ts`                 | `fc.string({ minLength: 2, maxLength: 24 })` for shared handle; insert two sessions and verify both are retrievable                              |

Each test is tagged with:

```ts
// Feature: 04-user-session, Property N: <property text>
```

**Integration tests** (1–2 examples each, in `tests/user-session/`):

- Full POST → GET round-trip via an in-process Express app with an in-memory SQLite instance.
- WebSocket connection refused (code 4001) when no session token is provided.
- WebSocket connection accepted and presence emitted when a valid session token is provided.

These use an in-memory SQLite instance spun up per test file.

## Amendment A: Kiro Crew hosting (header token)

See requirements Amendment A. `resolveSession` (`server/lib/session-middleware.ts`) checks the cookie, then `X-Seance-Session`, then `X-Session-Token`. The gateway strips `X-Session-Token`, so the UI uses `X-Seance-Session`.

| File | Change |
|---|---|
| `ui/src/lib/api.ts` | `apiFetch(path, init)` prefixes `/apps/seancedb/api`, adds `X-Seance-Session` from `localStorage`, and sets `Content-Type: application/json` when a body is sent. `setSessionToken` and `clearSessionToken` manage the stored value. |
| `ui/src/lib/useSession.ts` | Uses `apiFetch`. Stores the token after mint or restore; clears it on a 401 before minting. |
| `ui/src/App.tsx` | Calls `useSession()` and renders the Lobby or BoardView only once a session exists. |
| `ui/src/App.tsx` (transport) | Hands `useAppApi().raw` to `setApiTransport` so every backend call carries the dashboard's credentials. The gateway refuses a plain `fetch` to `/apps/seancedb/api/*` with 403. `app.json` declares `/apps/seancedb/api/*` in `permissions.api` (the SDK matches an entry without `*` only as an exact path or a `/`-separated child of it) so the SDK admits the path. |
