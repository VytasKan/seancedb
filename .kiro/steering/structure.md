# SeanceDB -- Structure Steering

## Repository Layout

```
.kiro/
  steering/     <- product.md, tech.md, structure.md, refusals.md
  specs/        <- one folder per feature
  hooks/        <- automated checks
agents/         <- runtime agent definitions used by the app
skills/         <- reusable skill knowledge for agents
app.json        <- Kiro Crew app manifest (identity + permissions)
ui/             <- Vite + React frontend
  src/
    components/ <- presentational React components
    pages/      <- route-level views
    lib/        <- client helpers, API/SDK wrappers
    styles/     <- Tailwind entry + theme tokens
  index.html
  vite.config.ts
  package.json
server/         <- gateway-side logic (boards, posts, moderation)
  routes/       <- HTTP handlers
  realtime/     <- WebSocket setup and broadcast
  db/           <- schema, migrations, SQLite access
  medium/       <- AI Medium prompt assembly and API calls
scripts/
  deploy-docker.sh
  docker-compose.yaml
  deploy-vps.md
  test-compose.sh   (* optional smoke-test, may not exist yet)
tests/          <- integration and property-based tests (colocate unit tests with their module)
.env.example    <- documented env var placeholders (committed; .env is not)
.gitignore
README.md       <- setup, license attribution, asset license records (see refusals.md rule 3)
```

## Ownership Rules

- **`ui/` owns presentation only.** No direct database access, no API keys, no server imports. It talks to the backend through the Kiro Crew app SDK hooks and HTTP/WebSocket endpoints. Never use `VITE_`-prefixed env vars for secrets (see refusals.md rule 11).
- **`server/` owns all persistence and secrets.** SQLite access lives in `server/db/`. AI API calls live in `server/medium/`. The only module that reads `SEANCEDB_AI_API_KEY` is `server/medium/`. Nothing in `ui/` or `agents/` reads it.
- **`agents/` and `skills/` own behavior.** If the Medium needs a new rule about tone or refusal, it belongs in an agent definition or skill file, not hard-coded in a React component.
- **`scripts/` owns deployment.** No deployment logic in `server/` or `ui/`. The shell script is the reference; the Compose file mirrors it.
- **`.kiro/specs/` owns intent.** Every feature is described there before it is implemented. Code that has no corresponding spec section is out of scope.
- **`README.md` owns attribution.** Any image, font, or audio asset added to the repo must have its license recorded in `README.md` before the file is committed (see refusals.md rule 3).

## Naming Conventions

| Thing            | Convention                              | Example                               |
| ---------------- | --------------------------------------- | ------------------------------------- |
| React components | PascalCase file, one component per file | `components/BoardView.tsx`            |
| Hooks            | `use` prefix, camelCase file            | `lib/useBoardSocket.ts`               |
| Server modules   | kebab-case file                         | `server/realtime/broadcast.ts`        |
| Database tables  | snake_case plural                       | `boards`, `posts`, `moderation_flags` |
| Spec folders     | kebab-case                              | `specs/real-time-posting/`            |
| Env vars         | `SEANCEDB_` prefix, SCREAMING_SNAKE     | `SEANCEDB_AI_MODEL`                   |
| Test files       | colocated with the module, `.test.ts` suffix | `server/db/boards.test.ts`       |
| Integration/PBT  | `tests/<feature>/` folder              | `tests/deployment/idempotency.test.ts` |

## Boundaries

1. **One direction of dependency.** `ui/` may import from `lib/`. `lib/` may call `server/` over HTTP/WebSocket only. `server/` never imports from `ui/`.
2. **No barrel files.** Import from the concrete module path, not `index.ts` re-exports.
3. **No shared mutable state across modules.** Database access goes through `server/db/` functions; WebSocket broadcasting goes through `server/realtime/broadcast.ts`.
4. **The `/.kiro` directory is committed.** It must never appear in `.gitignore` and must be present in the final submission. (See refusals.md rule 18.)

## Where New Code Goes

- New board feature → `server/routes/boards*` + `ui/pages/Boards*` + spec in `specs/board-management/`
- New AI tone rule → `agents/` or `skills/` + a line in `product.md`
- New deployment step → `scripts/` + a requirement in `specs/deployment/`
- New unit test → colocated with the module it tests (e.g. `server/db/boards.test.ts`)
- New integration or property-based test → `tests/<feature>/` folder
- New asset (image, font, audio) → record the license in `README.md` first
- Anything that does not fit the above → ask before creating a new top-level folder
