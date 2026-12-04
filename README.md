# SeanceDB

<p align="center">
  <img src="assets/banner.png" alt="SeanceDB banner" width="900" />
</p>

A haunted BBS/IRC revival for collaborative storytelling. Start a private séance from a Legend or your own theme, invite friends with a join code, and let an AI medium continue the story in real time.

## What it is

SeanceDB resurrects the bulletin-board experience as a Kiro Crew app. Users join themed séance rooms, contribute story fragments, and watch an AI medium channel atmospheric continuations in real time. A phosphor-green terminal view sits alongside the candlelit web interface.

## Screenshots

<p>
  <img src="assets/screenshots/screen1.png" alt="SeanceDB screenshot 1" width="900" />
</p>
<p>
  <img src="assets/screenshots/screen2.png" alt="SeanceDB screenshot 2" width="900" />
</p>
<p>
  <img src="assets/screenshots/screen3.png" alt="SeanceDB screenshot 3" width="900" />
</p>

## Setup

SeanceDB is a **Kiro Crew app**, not a standalone website. Install the Kiro Crew desktop app and sign in first; SeanceDB runs inside it.

### Prerequisites

- [Kiro Crew](https://kiro.dev/docs/crew/) 0.13 or later, installed and signed in. The desktop app starts its gateway automatically.
- The `kirocrew` CLI on your `PATH`, used for the install command below
- Node.js 18 or later on your `PATH` (Crew uses it to build the app during install)
- macOS or Linux

### Install the test build from GitHub

Run this from any directory:

```bash
kirocrew app install https://github.com/VytasKan/seancedb.git --ref main
```

The app installs **disabled**. To enable and open it:

1. Open the **Kiro Crew** desktop app.
2. Go to **Apps → Library** and find **SéanceDB**.
3. Select **Enable**. Crew starts the SeanceDB backend and registers the Medium agent.
4. Open **SéanceDB** from the sidebar.

The first install builds the server and UI, so it can take a minute. If you see “The spirits cannot reach you right now,” the backend is still starting or restarting. Wait a few seconds and try again.

### Install from a local checkout (development)

```bash
# From the repository root
curl -X POST http://localhost:5476/api/apps/install \
  -H 'Content-Type: application/json' \
  -d '{"source": "."}'
```

Then enable SeanceDB in **Apps → Library** as above.

### Configuration

For local development outside Crew, copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

Never commit `.env`.

### Development

```bash
# UI hot-reload
cd ui && npm install && npm run build
kirocrew app dev seancedb

# Server (runs as a backend subprocess via app.json)
cd server && npm install
```

## Project structure

See [`.kiro/steering/structure.md`](.kiro/steering/structure.md) for the full layout and ownership rules.

## Specs

All features are described in [`.kiro/specs/`](.kiro/specs/) before implementation:

| Spec | Status |
|---|---|
| [01-board-management](.kiro/specs/01-board-management/) | Requirements + Design + Tasks |
| [02-real-time-posting](.kiro/specs/02-real-time-posting/) | Requirements + Design + Tasks |
| [03-ai-medium](.kiro/specs/03-ai-medium/) | Requirements + Design + Tasks |
| [04-user-session](.kiro/specs/04-user-session/) | Requirements + Design + Tasks |
| [deployment](.kiro/specs/deployment/) | Requirements + Design + Tasks |

## Asset licenses

| Asset | License | Source |
|---|---|---|
| `assets/icon.png` | Original work, same license as this repository | Drawn for SeanceDB with a Python script (no third-party art) |
| `assets/banner.png` | Original work, same license as this repository | Created for SeanceDB (no third-party art) |
| `assets/screenshots/screen1.png` | Original work, same license as this repository | SeanceDB UI capture |
| `assets/screenshots/screen2.png` | Original work, same license as this repository | SeanceDB UI capture |
| `assets/screenshots/screen3.png` | Original work, same license as this repository | SeanceDB UI capture |

> Any image, font, or audio added to this repo must have its license recorded in this table before the file is committed.
