# Requirements Document

## Introduction

User sessions provide lightweight, zero-friction identity for hackathon participants and judges so every post, presence list entry, and board moderation action is attributed to an author without requiring email signups or OAuth flows.

## Glossary

- **Session**: A server-side record identifying a visitor, stored in the `sessions` SQLite table and referenced by a cookie or header token.
- **Handle**: The user-chosen or auto-generated display name shown on posts and presence lists.
- **Sigil**: A short decorative ASCII/Unicode symbol (1–3 characters, drawn from a fixed set of safe Unicode glyphs) assigned at session creation and used as a visual avatar in post attributions. Sigils are decorative only; they are not unique.
- **Session token**: The opaque string stored in the HTTP-only cookie and optionally in the `X-Session-Token` header, used to authenticate requests.
- **Presence**: The set of active WebSocket-connected handles on a board at a given moment.

## Requirements

### Requirement 0: `sessions` Table Schema

**User Story:** As a developer, I want sessions persisted in a structured SQLite table, so that identity survives page refreshes and server restarts within a session's lifetime.

#### Acceptance Criteria

1. WHEN `server/db/schema.ts` initializes, THE Database SHALL ensure a `sessions` table exists with columns: `id TEXT PRIMARY KEY`, `handle TEXT NOT NULL`, `sigil TEXT NOT NULL`, `created_at INTEGER NOT NULL`.
2. THE `sessions` table SHALL NOT enforce global handle uniqueness at the database level. Handle display uniqueness is a UI concern; two sessions may share a handle.

### Requirement 1: Automatic Session Creation

**User Story:** As a first-time visitor, I want an identity automatically assigned when I open SeanceDB, so that I can start reading and posting immediately.

#### Acceptance Criteria

1. WHEN a client loads the app without an active session token, THE Frontend SHALL call `POST /api/sessions` to mint a new session.
2. WHEN a client loads the app WITH an active valid session cookie, THE Frontend SHALL call `GET /api/sessions/me` to verify and retrieve the existing session rather than minting a new one.
3. WHEN `POST /api/sessions` is called, THE Server SHALL generate a unique `sessionId` (UUID v4), a default spooky handle in the format `<Adjective>_<number>` (e.g., `Seeker_419`), and a sigil chosen randomly from a fixed set of safe Unicode glyphs (1–3 characters). THE Server SHALL store them in the `sessions` table and return them as: (a) an HTTP-only cookie named `seance_session` with attributes `SameSite=Strict; Path=/`; and (b) a JSON payload `{ id, handle, sigil }`.
4. WHEN `GET /api/sessions/me` is called with a valid session cookie or `X-Session-Token` header, THE Server SHALL return `{ id, handle, sigil }` for the current session. IF the token is absent or unrecognized, THE Server SHALL return `401 Unauthorized`.

### Requirement 2: Custom Handle Selection

**User Story:** As a user, I want to customize my display handle (via UI input or `/nick <name>` in terminal mode), so that I can choose my own pseudonym in the séance.

#### Acceptance Criteria

1. WHEN an authenticated user sends `PATCH /api/sessions/me` with a valid `handle` (2–24 alphanumeric/underscore characters), THE Server SHALL update the session's `handle` and broadcast a `PRESENCE_UPDATE` to all board rooms in which the session currently has an active WebSocket connection. THE Server SHALL NOT enforce global handle uniqueness; two sessions may share the same handle. The UI distinguishes them by their sigil.
2. IF the requested `handle` contains invalid characters or is empty, THEN THE Server SHALL return `400 Bad Request`.
3. WHEN a user enters `/nick <name>` in the Terminal View, THE Client SHALL call `PATCH /api/sessions/me` with the new handle. The `/nick` command is NOT a client-local-only change; it persists to the session via this endpoint. (Spec `02-real-time-posting` Req 3 AC 4 is superseded by this requirement on the question of `/nick` persistence.)

### Requirement 3: Request & WebSocket Authentication

**User Story:** As a backend developer, I want every write endpoint and WebSocket connection to resolve the caller's session, so that posts cannot be spoofed without an author.

#### Acceptance Criteria

1. WHEN a client sends any authenticated HTTP request (`POST /api/boards`, `POST /api/boards/:slug/posts`, `PATCH /api/sessions/me`, or future write endpoints), THE Server SHALL resolve the caller's session via the `seance_session` HTTP-only cookie or the `X-Session-Token` request header (checked in that order) and attach `req.session` (`id`, `handle`, `sigil`) to the request. IF neither is present or the token is unrecognized, THE Server SHALL return `401 Unauthorized`.
2. WHEN a client opens a WebSocket connection to `/ws?boardSlug=<slug>`, THE Server SHALL resolve the session via the `seance_session` cookie (sent automatically by the browser) or the `X-Session-Token` query parameter. IF the session is absent or invalid, THE Server SHALL close the WebSocket with code 4001 and reason `"Unauthorized"`.

### Requirement 4: Session Lifetime

**User Story:** As a developer, I want session lifetime to be explicitly defined, so that session expiry behavior is not an accidental omission.

#### Acceptance Criteria

1. Sessions SHALL NOT expire automatically. For this hackathon deployment, sessions are permanent for the lifetime of the server process. This is an explicit design decision, not an omission.
2. THE Server SHALL NOT provide a logout or session-deletion endpoint in this spec. A visitor who clears their cookies will receive a new session on next load.

## Dependencies

- `server/db/schema.ts` is owned by `01-board-management` for the `boards` table init; this spec adds the `sessions` table to the same init file.
- `02-real-time-posting` spec owns `broadcastPresenceUpdate()` called in Req 2 AC 1 and the WebSocket room management referenced in Req 3 AC 2.
- All other specs (01, 02, 03) depend on this spec's `req.session` middleware for authenticated endpoints.

## Amendment A: Kiro Crew hosting (header token)

The Kiro Crew gateway proxy strips the `Cookie` header from every forwarded request, so the `seance_session` cookie never reaches the server when the app runs inside Kiro Crew. It also strips `X-Session-Token`, which the gateway treats as one of its own credential headers. This amendment adds an app-specific header, `X-Seance-Session`, as the credential the UI uses.

### Requirement 5: Header-token sessions

#### Acceptance Criteria

1. WHEN the Frontend mints or restores a session, THE Frontend SHALL store the session token in `localStorage` under the key `seancedb:session-token`.
2. THE Frontend SHALL send the stored token as the `X-Seance-Session` header on every request to the app backend, including the board event stream (`02-real-time-posting` Amendment A).
3. WHEN `GET /api/sessions/me` returns `401` for a stored token, THE Frontend SHALL discard the stored token and mint a new session.
4. THE Server SHALL resolve the session from the `seance_session` cookie, then the `X-Seance-Session` header, then the `X-Session-Token` header, and SHALL continue to set the cookie on `POST /api/sessions`, so direct (non-proxied) clients keep working.
5. Accepted risk: a token in `localStorage` is readable by any script on the page, unlike an HttpOnly cookie. Sessions are anonymous story handles with no personal data, so this is accepted for this deployment.
