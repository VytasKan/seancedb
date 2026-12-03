## Kiro Crew App Architecture

SeanceDB is built as a Kiro Crew app, not a standalone SPA.

- **App Scaffold:** Follows the standard Kiro Crew app structure (`app.json`, `agents/`, `skills/`, `ui/`).
- **Frontend (UI):** Vite + React + TypeScript (strict). Built into the `ui/` folder. Uses `@kirocrew/app-sdk` hooks for API and event communication. `vite.config.ts` treats `@kirocrew/app-sdk` and React as externals.
- **Backend / Logic:** Implemented as Kiro Crew **agents** (e.g., a `medium-agent.json` for story continuation) and **skills**. Persistent state (boards, messages) is managed via the Crew host's API.
- **Manifest:** The `app.json` declares the UI page, agent definitions, and necessary API permissions.
