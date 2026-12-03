# Requirements Document

## Introduction

Users submit story fragments to a board and watch both human contributions and AI medium responses arrive live across the Candlelit Web UI and the CRT Terminal Client via WebSockets (`server/realtime/broadcast.ts`).

## Requirements

### Requirement 0: `posts` Table Schema

**User Story:** As a developer, I want posts persisted in a structured SQLite table, so that story fragments survive server restarts and can be queried by board.

#### Acceptance Criteria

1. WHEN `server/db/schema.ts` initializes, THE Database SHALL ensure a `posts` table exists with columns: `id TEXT PRIMARY KEY`, `board_id TEXT NOT NULL REFERENCES boards(id)`, `author_type TEXT NOT NULL CHECK(author_type IN ('human','medium'))`, `handle TEXT NOT NULL`, `content TEXT NOT NULL`, `created_at INTEGER NOT NULL`.
2. WHEN a new post is inserted into `posts`, THE Database SHALL update `boards.last_activity_at` to the post's `created_at` value for the corresponding board (satisfying the denormalized column defined in the `01-board-management` spec).

### Requirement 1: Submit a Story Fragment

**User Story:** As a connected user, I want to post a story fragment to a board, so that other participants and the AI medium can build upon it.

#### Acceptance Criteria

1. WHEN an authenticated session sends `POST /api/boards/:slug/posts` with non-empty `content` (1–1,000 characters), THE Server SHALL insert a row into the `posts` SQLite table with `board_id` (resolved from `:slug`), `author_type = 'human'`, the user's session `handle`, `content`, and `created_at`.
2. WHEN a post is saved, THE Server SHALL immediately broadcast a `POST_CREATED` JSON payload via `server/realtime/broadcast.ts` to all WebSocket clients subscribed to that `board_id`.
3. IF the request lacks a valid user session, THEN THE Server SHALL return `401 Unauthorized`.
4. IF `content` is empty or exceeds 1,000 characters, THEN THE Server SHALL return `400 Bad Request`.
5. IF a session submits more than 5 posts to the same board within any 10-second window, THEN THE Server SHALL return `429 Too Many Requests` and SHALL NOT trigger the AI Medium for that post.

### Requirement 2: WebSocket Room Broadcasting

**User Story:** As a participant viewing a board, I want new posts and medium channeling states pushed to my client without refreshing, so that the séance feels live.

#### Acceptance Criteria

1. WHEN a client opens a WebSocket connection to `/ws?boardSlug=<slug>` with a valid session credential passed as an `Authorization: Bearer <token>` header or an `X-Session-Token` query param (acceptable for WS where headers may not be settable), THE Broadcast Manager (`server/realtime/broadcast.ts`) SHALL resolve the slug to `board_id`, register the socket in that board's room, and emit a `PRESENCE_UPDATE` event listing active handles.
2. WHEN a socket disconnects, THE Broadcast Manager SHALL remove it from the room and emit an updated `PRESENCE_UPDATE`.
3. IF the session credential is missing or invalid, THE Broadcast Manager SHALL close the WebSocket with code 4001 and reason `"Unauthorized"`.
4. THE Broadcast Manager SHALL expose a `broadcastMediumChanneling(boardId, active, persona?)` function. WHEN called by the AI Medium orchestrator, THE Broadcast Manager SHALL emit `MEDIUM_CHANNELING` (`{ active: true, persona }`) at start and `MEDIUM_CHANNELING` (`{ active: false }`) at completion or failure.

### Requirement 3: Dual-View React Rendering

**User Story:** As a user, I want to experience the live story feed in either a modern candlelit web interface or a retro phosphor-green BBS/IRC terminal view, so that I can choose my preferred aesthetic.

#### Acceptance Criteria

1. WHEN new `POST_CREATED` events arrive over WebSocket, THE React UI SHALL append the post to the active board feed without duplicates.
2. WHEN the user toggles between **Candlelit UI** and **Terminal View**, THE React UI SHALL render the same underlying board state and live WebSocket stream in both views.
3. WHEN a post with `author_type = 'medium'` arrives, THE UI SHALL animate its text entry with a haunted typewriter effect.
4. WHEN using the Terminal View, THE Client SHALL support basic IRC/BBS slash commands:
   - `/nick <name>` — calls `PATCH /api/sessions/me` with the new handle and persists it server-side. See `04-user-session` Req 2 AC 3 for the authoritative definition.
   - `/who` — queries the current `PRESENCE_UPDATE` state already held in client memory; no server round-trip.
   - `/summon` — sends the post content (if any) with a `summon: true` flag in the POST body, signalling the AI Medium to trigger immediately regardless of pacing rules (behaviour defined in `03-ai-medium` spec).
   - `/clear` — clears the Terminal View's visible scroll buffer client-side only; does not delete posts.

## Dependencies

- `01-board-management` spec owns the `boards` table and `slug → board_id` resolution used in Requirement 1 and Requirement 2.
- `03-ai-medium` spec owns the Medium Orchestrator that calls `broadcastMediumChanneling()` defined in Requirement 2.
- `04-user-session` spec owns session credential validation (Req 1 AC 3, Req 2 AC 1) and the `/nick` handle-update endpoint (Req 3 AC 4).

## Amendment A: Kiro Crew hosting (Server-Sent Events transport)

The Kiro Crew gateway reverse-proxies app backends at `/apps/seancedb/api/*`. The proxy forwards plain HTTP and `text/event-stream` responses only. It does not proxy WebSocket upgrades. It strips the `Cookie` and `Authorization` request headers. An event stream must emit an event or a `:` comment at least every 60 seconds or the gateway cuts it. This amendment supersedes the WebSocket transport in Requirement 2 and Requirement 3 for the UI. Event payloads (`POST_CREATED`, `PRESENCE_UPDATE`, `MEDIUM_CHANNELING`) and their meaning are unchanged.

### Requirement 5: Board event stream

#### Acceptance Criteria

1. WHEN a client sends `GET /api/boards/:slug/events` with a valid session header (`X-Seance-Session`, see `04-user-session` Amendment A), THE Server SHALL respond `200` with `Content-Type: text/event-stream`, register the stream in the board's room through `server/realtime/broadcast.ts`, and emit a `PRESENCE_UPDATE` event listing active handles.
2. THE Server SHALL write each broadcast payload to every registered stream as one SSE `data:` frame containing the JSON payload, exactly once per stream.
3. THE Server SHALL write an SSE comment line (`: keep-alive`) to each open stream at least every 25 seconds.
4. IF the session credential is missing or invalid, THE Server SHALL respond `401 { error: "Unauthorized" }` and SHALL NOT register the stream.
5. IF the board slug does not exist, THE Server SHALL respond `404 { error: "Board not found" }` and SHALL NOT register the stream.
6. WHEN the client disconnects, THE Server SHALL unregister the stream, remove its presence entry, and emit an updated `PRESENCE_UPDATE` to the remaining streams.
7. THE React UI SHALL read the stream with `fetch` (so it can send the session header) and SHALL reconnect with backoff when the stream ends or fails, showing the existing "Reconnecting to the séance…" status while disconnected.
8. `server/realtime/ws-server.ts` MAY remain in the codebase for direct (non-proxied) use, but the UI SHALL NOT depend on it.
