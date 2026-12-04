# Requirements Document
## Introduction
Presets become **Legends**: read-only templates held in code. Choosing a Legend creates a new, private table with the Legend's title, theme and Medium persona. The chooser becomes its Host and the Medium opens the séance at once. Others join by a **Join Code** or share link. The Lobby lists only the tables the viewer sits at and tables the Host made Public.
**Status: APPROVED (all Open Question proposals accepted). Implemented. Implementation notes: the Host also receives the Join Code from the create response and `/me`, since the Host is not yet seated after a custom create; with no `scope`, `GET /api/boards` returns the `public` list.**
This spec **amends**:
- `05-session-table` Requirement 3 (opening on first join) and Requirement 6 (Lobby list). For a Legend table the Host is seated at creation and the opening is triggered then.
- `01-board-management` Requirement 3 (list endpoint returns every board).
## Glossary
- **Legend**: A built-in template: `key`, `title`, `theme_prompt`, `medium_persona`, `blurb`. Not stored as a board and never shared.
- **Host**: The creator of a table (`boards.created_by_session`). Same person `05` calls Creator.
- **Join Code**: Short unique code on a table, e.g. `LANTERN-42`.
- **Visibility**: `private` (default) or `public`, stored on `boards.visibility`.
- **Active Table**: a non-closed table the viewer is seated at.
- **Archived Story**: a closed table the viewer was seated at. Read-only.
## Requirements
### Requirement 1: Legends catalogue
**User Story:** As a visitor, I want quick-start themes, so I do not have to invent one.
#### Acceptance Criteria
1. THE Server SHALL define Legends in `server/db/legends.ts` as a constant list. THE Server SHALL NOT insert Legends into `boards`.
2. `GET /api/legends` SHALL return `key`, `title`, `blurb`. It SHALL NOT return `medium_persona`.
3. Every Legend persona SHALL obey `product.md` AI Medium Rules and `refusals.md` rules 1 to 8 and 24. See Open Questions 1 and 2.
### Requirement 2: Start from a Legend
**User Story:** As a visitor, I want one click to start a private table from a Legend.
#### Acceptance Criteria
1. WHEN a client sends `POST /api/legends/:key/start` with an active session, THE Server SHALL create a board copying the Legend's title, theme and persona, set `created_by` and `created_by_session` to the caller, `visibility = 'private'`, and `max_participants` to the default.
2. THE Server SHALL seat the Host in `board_participants` in the same transaction as the insert, and set `status = 'in_progress'`.
3. THE Server SHALL then trigger the Medium opening in the background (`summon: true`). The response SHALL NOT wait for it and SHALL return `201` with the board (without `created_by_session`) and its Join Code.
4. IF the key is unknown, THEN `404`. IF there is no session, THEN `401`.
5. Two starts from the same Legend SHALL produce two distinct boards with distinct slugs and Join Codes.
6. A Medium failure SHALL NOT fail the request (as `05` Req 3.4).
### Requirement 3: Join Codes
**User Story:** As a Host, I want a code to hand to friends.
#### Acceptance Criteria
1. THE Database SHALL add `join_code TEXT` (unique, nullable for legacy rows) and `visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','public'))` to `boards` by additive `ALTER TABLE`. Existing boards SHALL become `private`. See Open Question 4.
2. A Join Code SHALL be `WORD-NN` for Legend tables (word from the Legend key) and `TABLE-NN` style for custom tables, using an unambiguous uppercase alphabet, generated with `crypto.randomInt`. A code collision SHALL retry up to 5 times, as slugs do.
3. `POST /api/boards/join-code` with `{ code }` SHALL normalise case and whitespace, find the board, and perform the `05` join (same seat, closed and idempotency rules). It SHALL return the board slug. Unknown code: `404`. The same `404` SHALL be used whether the code never existed or the board is closed with no seat for the caller.
4. THE Server SHALL rate limit code attempts per session (10 per minute) to resist guessing.
5. THE Join Code SHALL be returned only to participants of that table (in `GET /api/boards/:slug/me` and the start response). It SHALL NOT appear in list responses or to non-participants.
6. THE UI SHALL offer a copyable Join Code and a share link `/#/join/:code` in the Board view for participants. Opening that link with a session joins the table (or shows an accessible reason if full or closed).
### Requirement 4: Custom séance and visibility
**User Story:** As a Host, I choose whether strangers can find my table.
#### Acceptance Criteria
1. `POST /api/boards` SHALL accept optional `visibility` (`private` or `public`), default `private`. Any other value: `400`. A Join Code SHALL be generated for every new board.
2. THE Host SHALL be able to change visibility with `PATCH /api/boards/:slug` `{ visibility }` while the table is not closed. Non-Host: `403`. Closed: `409`.
3. Legend tables SHALL start `private`.
### Requirement 5: Lobby lists
**User Story:** As a visitor, I want to see my tables and open ones, not every table ever made.
#### Acceptance Criteria
1. `GET /api/boards` SHALL accept `scope` = `mine`, `public`, `archived`. Without a session, only `public` is allowed. No `scope` SHALL NOT return all boards.
2. `mine`: non-closed boards where the caller is a participant. `public`: non-closed boards with `visibility = 'public'` and free seats. `archived`: closed boards where the caller was a participant.
3. A closed table SHALL NOT appear in `public`.
4. THE Lobby SHALL show two entry points, **Host a Custom Séance** (existing form, plus a visibility choice) and **Start from a Legend** (cards from `GET /api/legends`), then the sections **Your Active Tables**, **Public Tables**, **Archived Stories**.
5. Legend cards and all new controls SHALL be keyboard-reachable, have ARIA labels, and meet contrast (`refusals.md` rule 25). Section state SHALL be text, not colour alone.
### Requirement 6: Snuff the Candle and archive
**User Story:** As a Host, I end the story and keep it as a book.
#### Acceptance Criteria
1. Behaviour of `05` Requirement 4 is unchanged. Closed tables SHALL move to Archived Stories for each former participant and stay readable by them.
2. Reading a closed table by direct URL SHALL stay allowed (`05` Req 5.4). See Open Question 3.
## Open Questions (need your answer)
1. **Legend set.** Your two messages list four different Legends: Lantern House, Titanic Radio Room, Asylum Hallway, Neon Glitch. Proposed: ship all four, three shown per row on wide screens. Say if you want three.
2. **Neon Glitch persona conflicts with the rules.** "An AI that went rogue in 1998" makes the Medium describe itself as an AI, which `product.md` rule 1 and `refusals.md` rule 5 forbid. Proposed persona: "a voice trapped in a dead modem line, a ghost of the 1998 dial-up era, who never says what it is". Same idea, in-world.
3. **Titanic.** A real shipwreck with real victims touches `refusals.md` rules 4 and 24 (no real people, no real-world tragedy) and "Titanic" is also a film trademark. Proposed: a fictional liner, "The Meridian's Radio Room", same premise. Tell me if you want the real ship and I will record the exception.
4. **Existing boards** become `private` with no code, so they vanish from the Lobby for non-participants. Proposed: accept. Alternative: mark them `public`.
5. **Join Code and size.** Two digits give about 100 codes per word, so collisions retry often and guessing is cheap. Proposed: `WORD-NNNN` (4 digits), plus the rate limit in Req 3.4. Your `LANTERN-42` example becomes `LANTERN-4271`.
6. **Join by code for a table with free seats but Private.** Proposed: allowed, that is the point of the code. Closed tables return `404`.
## Amendment A: Lobby layout, seat labels, host code on cards
**Status: APPROVED by the request of 2025-12 (dashboard "Séance Lobby" pass). Implemented.**
### Requirement 7: Séance Lobby
**User Story:** As a visitor, I want the Lobby to put my own tables first and not be dominated by the create form.
#### Acceptance Criteria
1. THE Lobby order SHALL be: **Your Active Sessions** (`scope=mine`), **Start from a Legend**, **Host a Custom Séance** (collapsed by default in a disclosure, keyboard operable), then Join by code, **Public Tables**, **Archived Stories**.
2. THE seat label SHALL read `N of M seats filled`. IF `participant_count` or `max_participants` is missing or not a finite number, THEN THE UI SHALL show `1 of 4` (the Host's seat of the default four), never `undefined`.
3. `GET /api/boards?scope=mine` SHALL add `is_host` to each row, and `join_code` only where the caller is the Host. Other scopes and other callers SHALL NOT receive `join_code` (Req 3.5 holds).
4. A board card SHALL show the Join Code when `join_code` is present. Cards SHALL use a parchment look (dark border, aged off-white background, dark ink) with contrast of at least 4.5:1 for text, independent of the host theme.
5. Choosing a Legend SHALL open the new table at once (Req 2).
6. The Legend set stays as approved in Open Question 1 (four Legends, the liner named "The Meridian's Radio Room", per Open Question 3). A request that names three cards and "Titanic" does not override that decision; say so if it should.
