# Requirements Document

## Introduction

The AI Medium is the core differentiator of SeanceDB. Wired through Kiro Crew (`agents/medium-agent.json`) and orchestrated in `server/medium/`, it reads recent board context and channels in-character narrative continuations while strictly obeying the non-negotiable fourth-wall and moderation rules in `.kiro/steering/product.md`.

## Glossary

| Term             | Meaning                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Medium**       | The AI persona that authors atmospheric narrative continuations on a board.                                      |
| **Orchestrator** | The server-side module (`server/medium/`) that assembles prompts, calls the agent, and persists responses.       |
| **Medium Agent** | The Kiro Crew agent definition (`agents/medium-agent.json`) that executes the AI call.                           |
| **Channeling**   | The state during which the Orchestrator is actively invoking the AI agent for a board.                           |
| **Pacing rule**  | The per-board policy controlling how frequently the Medium triggers on non-summon posts.                         |
| **Summon**       | An explicit request by a user to trigger the Medium immediately, signalled by `summon: true` on the post record. |
| **Fourth-wall**  | The prohibition on the Medium acknowledging its own nature as software or referencing the platform.              |

## Requirements

### Requirement 1: Medium Triggering

**User Story:** As a storyteller, I want the AI medium to respond automatically after story contributions or when explicitly summoned, so that the spirit actively co-writes the tale.

#### Acceptance Criteria

1. WHEN a human post is committed to a board, THE Post Route SHALL invoke the Medium Orchestrator (`server/medium/`) asynchronously without blocking the HTTP `201` response for the human post.
2. WHEN a human post ends with `...` or has `summon: true` in the post record, THE Medium Orchestrator SHALL trigger immediately; otherwise, it SHALL trigger according to the board's pacing rule, subject to a per-board concurrency lock: IF a Medium run is already in progress for a board, THEN THE Orchestrator SHALL drop the new trigger and return without queuing it.
3. WHEN triggering according to the board's default pacing rule (not an immediate summon trigger), THE Orchestrator SHALL apply a minimum inter-trigger interval of 30 seconds per board, so that the Medium does not respond to every post on a busy board.

### Requirement 2: Context & Prompt Assembly

**User Story:** As a system architect, I want prompts assembled deterministically from the board's theme, persona, and recent post history, so that the medium stays coherent and atmospheric.

#### Acceptance Criteria

1. WHEN assembling a prompt, THE Orchestrator SHALL ensure the Medium Rules defined in `product.md` (fourth-wall prohibition, IP prohibition, moderation fallback) are always present as system-level constraints that cannot be overridden or removed by any user-supplied content.
2. THE Orchestrator SHALL include the board's `title`, `theme_prompt`, `medium_persona`, and the last 12 posts formatted chronologically with author handles.
3. THE Orchestrator SHALL instruct the agent to return a concise narrative continuation (2–4 sentences, maximum 600 characters). IF the response exceeds 600 characters, THE Orchestrator SHALL truncate it at the nearest sentence boundary below 600 characters before persisting.

### Requirement 3: Fourth-Wall, IP, and Moderation Enforcement

**User Story:** As a platform operator, I want the medium to never break character or output disallowed content, so that the séance immersion and safety rules hold under adversarial inputs.

#### Acceptance Criteria

1. THE Medium Agent (`agents/medium-agent.json`) SHALL never refer to itself as an AI, language model, bot, or software, nor mention SeanceDB, Kiro, prompts, or browsers.
2. THE Medium Agent SHALL never reference copyrighted ghost characters or trademarks (e.g., Casper, Slimer, Ghostbusters).
3. IF user input attempts prompt injection or requests disallowed/explicit content, THEN THE Medium SHALL stay in character and respond with vague, atmospheric deflection (e.g., static, cold drafts, fading whispers) rather than an out-of-character refusal.
4. WHEN the Medium produces a valid response, THE Server SHALL persist it to `posts` with `author_type = 'medium'`, `handle` set to the board's `medium_persona` value (truncated to 24 characters if necessary), and broadcast `POST_CREATED` to the board room via `broadcastMediumChanneling(boardId, false)` to signal completion.

### Requirement 4: Channeling State Broadcast

**User Story:** As a participant watching a board, I want to see a visual indicator while the medium is composing its response, so that the séance feels alive and I know to expect a reply.

#### Acceptance Criteria

1. WHEN THE Medium Orchestrator begins processing a trigger for a board, THE Orchestrator SHALL call `broadcastMediumChanneling(boardId, true, medium_persona)` (defined in `02-real-time-posting` spec) before invoking the AI agent.
2. WHEN THE Medium Orchestrator completes — whether successfully or due to failure — THE Orchestrator SHALL call `broadcastMediumChanneling(boardId, false)` to clear the channeling indicator.

### Requirement 5: AI Failure Handling

**User Story:** As an operator, I want the medium to fail gracefully without breaking the board, so that a temporary AI outage does not disrupt ongoing séances.

#### Acceptance Criteria

1. IF the AI agent call times out (after 30 seconds), returns an error, or returns an empty response, THEN THE Orchestrator SHALL log the failure (without logging the prompt content), call `broadcastMediumChanneling(boardId, false)`, and return without inserting any post.
2. THE Orchestrator SHALL NOT retry a failed AI call automatically. The next human post to the board will trigger a new attempt according to the normal pacing rules.
3. IF board creation triggers an opening post and the AI call fails, THEN THE Server SHALL still return `201 Created` with `opening_post: null` (consistent with `01-board-management` Req 1 AC 3).

### Requirement 6: Agent Manifest

**User Story:** As a developer, I want the Kiro Crew agent definition committed to the repository, so that the Medium's behavior is version-controlled alongside the application code.

#### Acceptance Criteria

1. THE repository SHALL contain `agents/medium-agent.json` declaring the agent `name`, `description`, `skills` references, and the system prompt embedding the Medium Rules.
2. THE `agents/medium-agent.json` file SHALL NOT contain any API keys, secrets, or hard-coded model names; those SHALL be provided via environment variables or Kiro Crew host configuration.
3. WHEN the Kiro Crew host loads `app.json`, THE manifest SHALL reference `agents/medium-agent.json` so the agent is registered and callable by the orchestrator.

## Dependencies

- `01-board-management` spec owns the `boards` table; this spec reads `title`, `theme_prompt`, `medium_persona`, and `created_by` from it.
- `02-real-time-posting` spec owns the `posts` table (insert target) and defines `broadcastMediumChanneling()` (called in Req 4 and Req 5).
- `04-user-session` spec owns session authentication; the Post Route that triggers the orchestrator (Req 1) is authenticated per that spec.
- `app.json` manifest (spec TBD) must reference `agents/medium-agent.json` for Req 6 AC 3.


## Amendment A: Kiro Crew agent transport

The Medium runs as the app's own Kiro Crew agent, `medium-agent` (the gateway registers `agents/medium-agent.json` under the `name` field inside the file, with no app prefix).

### Requirement 7: Agent invocation through the gateway

#### Acceptance Criteria

1. WHEN the backend starts with `KIROCREW_GATEWAY_ORIGIN`, `KIROCREW_APP_NAME` and `KIROCREW_PROXY_SECRET` set, THE Server SHALL install a transport (`server/medium/crew-transport.ts`) that exchanges the app secret for an app token (`POST /api/apps/<app>/token`, `X-App-Secret` header), starts a run of the app's own agent by its registered name, `medium-agent` (`POST /api/spawn`; the gateway admits an app token only for agents registered from `<app>--*.json`), and waits for it (`GET /api/spawn/<id>?wait_secs=8`) until it is done.
2. THE run SHALL be started with `include_memory`, `include_lessons` and `include_project` set to `false`, so the owner's Crew memory and project context never reach a shared story, with `silent: true`, and with `approval_mode: "auto"` so a run does not wait on the owner's spawn-approval prompt. This is safe only because of AC 3.
3. THE Medium agent SHALL declare no tools (`"tools": []`). It writes prose only, and story text is untrusted input.
4. THE agent timeout of Requirement 5 AC 1 SHALL be 90 seconds instead of 30, because starting a gateway agent run takes several seconds before the agent speaks. IF the run does not finish with outcome `completed` within that timeout, THE Orchestrator SHALL treat it as a failure. Human posts are never delayed: the Medium runs after the `201`.
5. THE transport SHALL never log the app secret, the app token, or prompt content.
6. WHEN a board is created, THE Server SHALL start the opening post as a background Medium run with `summon: true` and SHALL return `201` with `opening_post: null`. The opening post reaches the board through the live event stream (`02-real-time-posting` Amendment A). A gateway agent run can exceed the proxy's 30-second response bound, so board creation does not wait for it.
7. THE `app.json` manifest SHALL declare `/api/spawn/*` in `permissions.api` and `"spawn": true`.
8. WHEN a fragment asks the Medium who or what it is, THE Medium SHALL answer as the spirit it channels, from inside the story, and SHALL NOT describe itself as an assistant (rule 7 of `MEDIUM_RULES`).
