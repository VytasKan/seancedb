# Design Document: Legend Templates
**Status: APPROVED and implemented.**
## Server
- `server/db/legends.ts` (new): `LEGENDS` constant and `getLegend(key)`. Unit tested for persona rule compliance (no "AI", "bot", "model", "program" in persona text).
- `server/db/schema.ts`: additive `ALTER TABLE boards ADD COLUMN join_code TEXT` and `visibility`, plus `CREATE UNIQUE INDEX IF NOT EXISTS idx_boards_join_code ON boards(join_code)`. New helpers: `createLegendBoard` (one transaction: insert board, insert host participant, set `in_progress`), `findBoardByJoinCode`, `listBoardsForScope(db, scope, sessionId)`, `setVisibility`.
- `server/routes/legends.ts` (new): `GET /legends`, `POST /legends/:key/start`. Reuses `generateOpeningPost` in the background exactly as `05` does at first join.
- `server/routes/boards.ts`: `scope` filter on list, `visibility` on create, `PATCH /boards/:slug`, `POST /boards/join-code`. `/me` returns `join_code` for participants only. `publicBoard` also strips `join_code`; participants get it from `/me`.
- `server/realtime/rate-limiter.ts`: reuse for code attempts, keyed by session id.
- `server/index.ts`: mount the legends router.
## UI
- `ui/src/lib/api.ts`: `listLegends`, `startLegend`, `joinByCode`, `setVisibility`, `listBoards(scope)`.
- `ui/src/components/LegendCard.tsx` (new), `ui/src/components/JoinCodeBox.tsx` (new, copy button with `aria-live` confirmation).
- `ui/src/pages/Lobby.tsx`: two entry points and three sections. A join-by-code input.
- `ui/src/pages/BoardView.tsx`: Join Code and share link for participants; visibility toggle for Host.
## Security
- Join Code is a capability. It is withheld from list responses, generated with a CSPRNG, and attempts are rate limited and return a uniform `404`.
- Persona text lives server-side only (`GET /legends` omits it).
## Testing
- Unit: start creates distinct boards; Host seated and `in_progress`; opening triggered once; `scope` filters; code uniqueness and retry; visibility auth; migration of an old-shape DB.
- Property: any two starts from one Legend never share slug or code; `public` list never contains closed or full boards.
- UI: Lobby section matrix by session state.
## Migration safety
Additive only, no drops. Back up the SQLite file before first run on a populated database.
