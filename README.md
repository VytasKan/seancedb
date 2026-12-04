# SeanceDB

A haunted BBS/IRC revival for collaborative storytelling. Start a private séance from a Legend or your own theme, invite friends with a join code, and let an AI medium continue the story in real time.

## What it is

SeanceDB resurrects the bulletin-board experience as a Kiro Crew app. Users join themed séance rooms, contribute story fragments, and watch an AI medium channel atmospheric continuations in real time. A phosphor-green terminal view sits alongside the candlelit web interface.

## Setup

### Prerequisites

- [Kiro Crew](https://kiro.dev/docs/crew/) gateway running locally
- Node.js 18+

### Install

```bash
# Install the app into Kiro Crew
curl -X POST http://localhost:5476/api/apps/install \
  -H 'Content-Type: application/json' \
  -d '{"source": "."}'

# Enable it
curl -X POST http://localhost:5476/api/apps/seancedb/enable
```

### Configuration

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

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

> Any image, font, or audio added to this repo must have its license recorded in this table before the file is committed.
