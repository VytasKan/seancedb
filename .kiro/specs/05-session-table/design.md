# Design Document: Session / Table

**Status: APPROVED and implemented.**

## Server

- `server/db/schema.ts`
  - `initSchema`: after the existing `CREATE TABLE IF NOT EXISTS boards`, read `PRAGMA table_info(boards)` and run `ALTER TABLE boards ADD COLUMN ...` for each missing column (`status`, `max_participants`, `closed_at`, `created_by_session`). Additive and idempotent.
  - New table `board_participants`.
  - New helpers: `joinBoard(db, boardId, session, now)` (transaction: check status, check seats, insert, flip to `in_progress`; returns `{ joined, firstJoin }` or a typed error), `closeBoard(db, boardId, now)`, `listParticipants`, `isParticipant`.
  - `listBoards` and `getBoardBySlug` add `status`, `max_participants`, and `participant_count` (subquery on `board_participants`).
- `server/routes/boards.ts`: add `POST /boards/:slug/join` and `POST /boards/:slug/close`. `POST /boards` validates `max_participants` and stops triggering the opening (`generateOpening` is no longer called at create).
- `server/routes/posts.ts` and `server/realtime/ws-server.ts`: reject closed boards and non-participants through one shared guard so REST and WS behave the same.
- `server/medium/orchestrator.ts`: add `runEpilogue(boardId)`. It reuses the concurrency lock, but waits for or supersedes any in-flight run rather than dropping, since the epilogue must not be lost. It skips pacing and permits insertion on a closed board.
- `server/medium/prompt.ts`: add `assembleEpiloguePrompt(board, posts)`. Carries the same in-character rules as `assemblePrompt`.
- `agents/medium-agent.json` / `skills/`: add one line on epilogue tone (quiet close, no new plot threads, no fourth wall). Per `structure.md`, tone rules live there, and `product.md` gets a matching line.
- `server/realtime/broadcast.ts`: new event types `PARTICIPANT_JOINED` and `BOARD_CLOSED`.

## UI

- `ui/src/lib/api.ts`: `joinBoard(slug)`, `closeBoard(slug)`; board types gain `status`, `max_participants`, `participant_count`.
- `ui/src/lib/boardState.ts` (new, pure): `displayState(board)` implementing Requirement 6.2. Unit tested.
- `ui/src/components/BoardCard.tsx`: state label and `n / max` seats.
- `ui/src/pages/BoardView.tsx`: Join Table, Snuff Candle (with confirm dialog), disabled composer, "The candle is out" notice, live updates via `useBoardSocket`.
- `ui/src/pages/Lobby.tsx`: create form gets an optional seat count.

## Concurrency and ordering

- Join: one `db.transaction` covering count check and insert. better-sqlite3 is synchronous, so transactions serialize in-process.
- Close: status flips first (Req 4.3), then the epilogue runs in the background. The post guard reads status inside the same call that inserts, so a post cannot slip in after close.
- Epilogue vs an in-flight regular Medium post: the regular post may finish after close. Accepted risk is low, but the epilogue is inserted last because it waits for the lock.

## Testing

- Unit: schema migration from an old-shape DB (existing rows keep data, get defaults); join transaction (full, closed, idempotent, concurrent); close authorisation; post guard; `displayState` truth table.
- Property: for any sequence of joins, `participant_count <= max_participants`; after close, no human post persists.
- UI: Join and Snuff Candle visibility matrix by role and state.

## Migration safety

Additive only, no drops. Back up `data` SQLite file before first run on a populated database (noted in README).
