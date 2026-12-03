# Requirements Document

## Introduction

Boards become "tables": a bounded storytelling session with a clear arc. Participants arrive and join the table, the Medium opens the séance, the story is told together, and the board creator snuffs the candle to end it. The Medium then speaks an epilogue and the board becomes a read-only archive.

This spec **amends**:
- `01-board-management` Requirement 5.1 (no archive endpoint) and Requirement 4.1 (boards columns).
- `01-board-management` Requirement 1.2 and `03-ai-medium` (the opening post is no longer produced at board creation; it is produced on first join).
- `02-real-time-posting` (posting is rejected on Closed boards).

**Status: APPROVED as written (all Open Question defaults accepted). Implemented.**

## Glossary

- **Table**: A board viewed through its session lifecycle.
- **Participant**: A session (handle) that has joined a table. Recorded in `board_participants`.
- **Creator**: The session whose handle equals `boards.created_by`.
- **Status**: One of `open`, `in_progress`, `closed`, stored on `boards.status`.
- **Display state**: A label derived from status and seat count, shown in the UI: `Open`, `In Progress`, `Full`, `Archived`.
- **Epilogue**: The Medium's final post, written when the creator snuffs the candle.

## Implementation notes
- `GET /api/boards/:slug/me` was added so the UI learns `is_participant` and `is_creator` without any session id leaving the server. `created_by_session` is stripped from every board response, because a session id is a bearer token.
- The Snuff Candle confirmation is an inline `alertdialog` region, not `window.confirm`, because native dialogs can be blocked inside the Crew host frame.

## Requirements

### Requirement 1: Status and seat limit on boards

**User Story:** As a developer, I want each board to carry a lifecycle status and a seat limit, so that tables can be filled and closed.

#### Acceptance Criteria

1. THE Database SHALL add `status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','closed'))` and `max_participants INTEGER NOT NULL DEFAULT 4 CHECK(max_participants >= 1)` to `boards`.
2. WHEN `initSchema` runs against a database whose `boards` table lacks these columns, THE Database SHALL add them with `ALTER TABLE ... ADD COLUMN` without dropping or rewriting existing rows. Existing boards SHALL receive `status = 'open'` and `max_participants = 4`.
3. THE Database SHALL ensure a `board_participants` table exists with `board_id TEXT NOT NULL REFERENCES boards(id)`, `session_id TEXT NOT NULL REFERENCES sessions(id)`, `handle TEXT NOT NULL`, `joined_at INTEGER NOT NULL`, and `PRIMARY KEY (board_id, session_id)`.
4. THE Database SHALL ensure a `closed_at INTEGER` nullable column exists on `boards`.
5. `POST /api/boards` SHALL accept an optional `max_participants` integer from 1 to 8. IF it is present and out of range or not an integer, THEN THE Server SHALL return `400`.

### Requirement 2: Join Table

**User Story:** As a storyteller, I want to take a seat at an open table, so that I can take part in the story.

#### Acceptance Criteria

1. WHEN a client sends `POST /api/boards/:slug/join` with an active session, THE Server SHALL insert a `board_participants` row and return `200` with the updated board and participant list.
2. THE Server SHALL perform the seat-count check and the insert in one SQLite transaction, so concurrent joins cannot exceed `max_participants`.
3. IF the session has already joined, THEN THE Server SHALL return `200` and change nothing (idempotent).
4. IF the board is `closed`, THEN THE Server SHALL return `409` with `error: "Table is closed"`.
5. IF the participant count equals `max_participants` and the session is not already seated, THEN THE Server SHALL return `409` with `error: "Table is full"`.
6. IF the board does not exist, THEN THE Server SHALL return `404`. IF there is no session, THEN `401`.
7. WHEN the first participant joins a board with `status = 'open'`, THE Server SHALL set `status = 'in_progress'` in the same transaction.
8. WHEN a participant joins, THE Server SHALL broadcast a `PARTICIPANT_JOINED` event to the board's subscribers.

### Requirement 3: Medium opens on first join

**User Story:** As a participant, I want the Medium to open the séance when I sit down, so that the story begins with me present.

#### Acceptance Criteria

1. WHEN the first participant joins (Requirement 2.7), THE Server SHALL trigger the Medium with `summon: true`, in the background, using the existing orchestrator path. The join response SHALL NOT wait for the Medium.
2. THE Server SHALL NOT trigger the Medium at board creation. `POST /api/boards` SHALL return `opening_post: null`.
3. WHEN a later participant joins, THE Server SHALL NOT trigger another opening.
4. IF the Medium call fails, THE join SHALL still succeed. The failure SHALL be handled by the existing orchestrator error path.
5. THE Medium SHALL follow all non-negotiable rules in `product.md` and `refusals.md` (no fourth wall, no platform reference, in-character only).

### Requirement 4: Snuff Candle (end session)

**User Story:** As the creator, I want to end the session with a closing epilogue, so that the story has an ending.

#### Acceptance Criteria

1. WHEN a client sends `POST /api/boards/:slug/close` with an active session whose handle matches `created_by`, THE Server SHALL set `status = 'closed'` and `closed_at`, and return `202`.
2. IF the caller is not the creator, THEN THE Server SHALL return `403`. IF the board is already `closed`, THEN `409`. IF the board does not exist, `404`. IF there is no session, `401`.
3. THE Server SHALL close the board **before** requesting the epilogue, so that no human post can land after the status change.
4. THE Server SHALL then request an epilogue from the Medium using a distinct epilogue prompt (the story so far plus an instruction to bring it to a quiet close in at most 600 characters). The epilogue SHALL bypass pacing and be inserted as a `medium` post even though the board is closed. It SHALL be the last post on the board.
5. IF the Medium fails or returns empty text, THEN THE board SHALL remain `closed` and no epilogue is posted. The Server SHALL broadcast the close event regardless.
6. WHEN a board is closed, THE Server SHALL broadcast a `BOARD_CLOSED` event to subscribers.
7. THE close endpoint authorises by session id, not by handle comparison alone, where the schema allows. See Open Question 3.

### Requirement 5: Read-only closed boards

**User Story:** As a reader, I want a finished story to stay readable but not editable.

#### Acceptance Criteria

1. IF a client posts (REST or WebSocket) to a `closed` board, THEN THE Server SHALL reject it with `409` (REST) or an error frame (WebSocket), and SHALL NOT persist the post.
2. IF a client posts to a board and is not a participant, THEN THE Server SHALL reject with `403`. This applies to open and in-progress boards.
3. THE Medium SHALL NOT be triggered on a `closed` board except for the epilogue (Requirement 4.4).
4. `GET /api/boards/:slug` SHALL continue to return a closed board and its posts.
5. THE UI SHALL disable the composer on a closed board and show a visible, accessible "The candle is out" notice. The feed SHALL remain readable.

### Requirement 6: Boards and Board view UI

**User Story:** As a visitor, I want to see at a glance which tables I can sit at.

#### Acceptance Criteria

1. `GET /api/boards` and `GET /api/boards/:slug` SHALL include `status`, `max_participants`, and `participant_count` (computed with a join, not stored).
2. THE UI SHALL derive the display state as: `closed` → **Archived**; else `participant_count >= max_participants` → **Full**; else `in_progress` → **In Progress**; else **Open**.
3. THE Lobby SHALL show the display state and `participant_count / max_participants` on every board card, as text (not by colour alone).
4. THE Board view SHALL show a **Join Table** button when the board is not closed, not full, and the viewer has not joined. Activating it calls the join endpoint.
5. THE Board view SHALL show a **Snuff Candle** button only to the creator, only while the board is not closed. Activating it SHALL ask for confirmation, because the action is irreversible.
6. WHILE the viewer is not a participant, THE composer SHALL be disabled with an explanation.
7. All new controls SHALL be keyboard-reachable, have ARIA labels, and sufficient contrast (`refusals.md` rule 25). Candle and state changes SHALL NOT use flashing or audio.
8. THE UI SHALL update live on `PARTICIPANT_JOINED` and `BOARD_CLOSED` events.

## Resolved Questions (defaults accepted)

1. **Meaning of "In Progress" vs "Open".** Your brief says Join shows when a board is *Open*. Proposed reading: `open` = created, nobody seated yet; `in_progress` = at least one seated. Under that reading Join must also show on `in_progress` boards that still have seats (otherwise only one person could ever join). Requirement 6.4 is written that way. The alternative is to move to `in_progress` only when the table is full or the creator presses "Begin"; say so if you prefer that.
2. **Does the creator auto-join on create?** Proposed: no. The creator joins like anyone else, so the Medium opens when they first sit down. Auto-join would make every board start `in_progress` immediately.
3. **Creator identity.** `boards.created_by` stores the *handle*, and handles are editable (spec 04), so a renamed or duplicate handle weakens "creator only". Proposed: add `created_by_session TEXT` to `boards`, set at creation, and authorise on it. Legacy boards (null) fall back to handle match.
4. **Existing boards.** Migrated boards become `open` with no participants, so nobody can post until they join. Proposed: accept that. The alternative is to seed existing authors as participants.
5. **Participant-only posting (Req 5.2)** is a behaviour change to spec 02. It is implied by "tables" but you didn't state it. Confirm or drop.
