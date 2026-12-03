# Requirements Document

## Introduction

Boards are the top-level haunted storytelling rooms in SeanceDB. Each board defines a narrative theme, an AI medium persona, and an isolated feed of story fragments stored in SQLite and exposed via REST routes in `server/routes/boards.ts`.

## Glossary

- **Server**: The Node.js gateway-side process serving the REST API under `server/`.
- **Database**: The SQLite instance accessed through `server/db/schema.ts`.
- **Board**: A named, themed storytelling room containing an ordered feed of posts.
- **Slug**: A URL-safe, unique string identifier derived from a board's title.
- **Medium**: The AI persona that authors atmospheric posts on a board.
- **Post**: A single story fragment contributed by a human participant or the Medium.

## Requirements

### Requirement 1: Create a Haunted Board

**User Story:** As a storyteller, I want to create a new themed board with a custom title and medium persona, so that I can start a collaborative supernatural narrative.

#### Acceptance Criteria

1. WHEN a client sends `POST /api/boards` with a valid `title`, `theme_prompt`, and `medium_persona` alongside an active session, THE Server SHALL persist a new record in the `boards` SQLite table with a unique `id`, URL-safe `slug`, `created_by` session handle, and `created_at` Unix timestamp.
2. WHEN a board is created, THE Server SHALL generate and insert an initial atmospheric opening post authored by `medium` (`author_type = 'medium'`) before returning `201 Created`.
3. IF the AI Medium call fails during board creation, THEN THE Server SHALL still persist the board and return `201 Created` with an `opening_post: null` field, so board creation does not depend on AI availability.
4. IF `title` or `theme_prompt` is empty or exceeds 200 characters, THEN THE Server SHALL reject the request with `400 Bad Request` and a clear validation error.
5. IF `medium_persona` is empty or exceeds 500 characters, THEN THE Server SHALL reject the request with `400 Bad Request` and a clear validation error.
6. IF two boards generate the same `slug`, THEN THE Server SHALL append a short random suffix to guarantee uniqueness.

### Requirement 2: List Active Boards

**User Story:** As a visitor, I want to browse existing boards in a lobby or BBS directory view, so that I can choose a story to join.

#### Acceptance Criteria

1. WHEN a client sends `GET /api/boards`, THE Server SHALL return a JSON array of all boards ordered by most recent post activity (`last_activity_at DESC`).
2. WHEN returning the board list, THE Server SHALL include `id`, `slug`, `title`, `theme_prompt`, `medium_persona`, `post_count`, and `last_activity_at` for each board. Note: `last_activity_at` is the denormalized column stored on `boards` and updated on each new post; `post_count` is computed at query time via a JOIN on the `posts` table (schema owned by the `02-real-time-posting` spec) and is not a stored column on `boards`.

### Requirement 3: View a Single Board

**User Story:** As a participant, I want to open a specific board by slug and load its metadata and recent story history, so that I can read the narrative context before contributing.

#### Acceptance Criteria

1. WHEN a client sends `GET /api/boards/:slug`, THE Server SHALL return the board metadata alongside its chronological posts (up to the most recent 100 entries).
2. WHEN a board has more than 100 posts, THE Server SHALL return the 100 most recent posts ordered chronologically (oldest-first within that window). No pagination is required for MVP.
3. IF `:slug` does not match any record in `boards`, THEN THE Server SHALL return `404 Not Found`.

### Requirement 4: SQLite Persistence Schema

**User Story:** As a developer, I want boards persisted in a structured SQLite table, so that stories survive server restarts.

#### Acceptance Criteria

1. WHEN the server initializes `server/db/schema.ts`, THE Database SHALL ensure a `boards` table exists with columns `id TEXT PRIMARY KEY`, `slug TEXT UNIQUE NOT NULL`, `title TEXT NOT NULL`, `theme_prompt TEXT NOT NULL`, `medium_persona TEXT NOT NULL`, `created_by TEXT NOT NULL`, `created_at INTEGER NOT NULL`, and `last_activity_at INTEGER NOT NULL`. Note: `last_activity_at` is a denormalized column updated on each new post; `post_count` is computed via a JOIN on the `posts` table and is not a stored column on `boards`.

### Requirement 5: Board Lifecycle

**User Story:** As a developer, I want the board lifecycle to be explicitly scoped, so that I do not accidentally implement features that are out of scope.

#### Acceptance Criteria

1. THE Server SHALL NOT provide a delete or archive endpoint for boards in this spec. Boards are permanent by design; story rooms do not close.
2. THE Server SHALL NOT provide an update or edit endpoint for `title`, `theme_prompt`, or `medium_persona` after creation in this spec.

> **Amended by `05-session-table`:** Requirement 5.1 no longer holds (a creator may close a board; closed boards stay readable), Requirement 4.1 gains `status`, `max_participants`, `closed_at` and `created_by_session`, and Requirement 1.2 no longer holds (the Medium opens on first join, not at creation).

## Dependencies

- The `posts` table schema is defined in the `02-real-time-posting` spec. The `GET /api/boards/:slug` response (Requirement 3) and the `post_count` computed field (Requirement 2) depend on that table existing.
- The `last_activity_at` column on `boards` (Requirement 4) is updated by the post-creation logic defined in the `02-real-time-posting` spec.
- Board creation (Requirement 1 AC 2) has a soft dependency on the AI Medium (spec TBD); the server must handle AI unavailability gracefully per Requirement 1 AC 3.
