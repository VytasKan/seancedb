# Requirements Document

## Introduction

This document defines the deployment behavior for SeanceDB, a Kiro Crew app. It specifies how a single operator can stand up a public, persistent Kiro Crew gateway on a fresh Linux host, mint a dashboard access token, and redeploy without losing story data. All requirements use EARS format for traceability and downstream property-based testing.

## Glossary

| Term           | Meaning                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------- |
| **Gateway**    | The Kiro Crew host process that serves the SeanceDB dashboard.                                            |
| **Crew home**  | The persistent volume mounted into the gateway container.                                                 |
| **Token**      | Short-lived credential used to open the dashboard.                                                        |
| **Fresh host** | A Linux machine with a package manager and outbound network access, with no prior Kiro Crew installation. |
| **Idempotent** | Running the operation twice produces the same end state as running it once.                               |

## Requirements

### Requirement 1: Host Preparation

**User Story:** As an operator, I want the deployment script to prepare a fresh host automatically, so that I do not need to install Docker manually.

#### Acceptance Criteria

1. WHEN `scripts/deploy-docker.sh` is executed on a fresh host, THE SYSTEM SHALL detect whether Docker and the Docker Compose plugin are installed and install them if absent.
2. IF Docker installation fails, THEN THE SYSTEM SHALL exit with a non-zero status code and print a diagnostic message identifying the failed step, without starting the gateway.
3. THE SYSTEM SHALL require no interactive input during host preparation.

### Requirement 2: Gateway Startup

**User Story:** As an operator, I want the gateway to start reliably with safe defaults, so that I can expose the dashboard without accidentally binding to all interfaces.

#### Acceptance Criteria

1. WHEN host preparation succeeds, THE SYSTEM SHALL start the official Kiro Crew gateway container using the published image tag, bound to a configurable host port, with the Crew home volume mounted.
2. WHILE the gateway container is running, THE SYSTEM SHALL expose the dashboard only on the configured bind address and SHALL NOT bind to all interfaces by default.
3. IF a container with the configured name already exists and is running, THEN THE SYSTEM SHALL treat the operation as a no-op success and report the existing container status rather than creating a duplicate.
4. WHEN the container reports healthy, THE SYSTEM SHALL verify reachability of the gateway health endpoint before proceeding to token minting.

### Requirement 3: Persistent Storage

**User Story:** As an operator, I want story data preserved across redeploys, so that users do not lose their boards and messages.

#### Acceptance Criteria

1. THE SYSTEM SHALL persist all SeanceDB board, message, and moderation data inside the Crew home volume.
2. IF a redeploy is performed, THEN THE SYSTEM SHALL preserve the existing Crew home volume and SHALL NOT delete, recreate, or overwrite it.
3. WHILE the volume is mounted read-write, THE SYSTEM SHALL restrict volume mutation to the gateway process only.

### Requirement 4: First-Run Setup and Access

**User Story:** As an operator, I want the script to complete first-run setup and give me an access URL, so that I can open the dashboard immediately.

#### Acceptance Criteria

1. WHEN the gateway is healthy and no session token exists, THE SYSTEM SHALL perform first-run authentication using the documented Kiro Crew login flow.
2. WHEN authentication succeeds, THE SYSTEM SHALL mint a dashboard token with a bounded time-to-live and print the resulting access URL to standard output.
3. THE SYSTEM SHALL NOT write the dashboard token to any log file or committed file.
4. IF token minting fails, THEN THE SYSTEM SHALL exit with a non-zero status code and SHALL leave the gateway running so the operator can retry minting manually.

### Requirement 5: Idempotency and Redeploy

**User Story:** As an operator, I want to run the deployment script repeatedly, so that upgrades and configuration changes are predictable.

#### Acceptance Criteria

1. WHEN `scripts/deploy-docker.sh` is executed a second time on a configured host, THE SYSTEM SHALL converge to the same end state as the first execution, including container name, image tag, volume name, and bind address.
2. WHILE an existing deployment is present, THE SYSTEM SHALL allow the operator to change the image tag and bind port without altering stored data.

### Requirement 6: Docker Compose Equivalence

**User Story:** As an operator who prefers Compose, I want an equivalent compose file, so that I can manage the gateway with familiar tooling.

#### Acceptance Criteria

1. THE SYSTEM SHALL provide `scripts/docker-compose.yaml` that reproduces the same container image, volume mount, port binding, and restart policy as the shell script.
2. WHEN `docker compose up -d` is run using the provided file, THE SYSTEM SHALL reach the same healthy state as `scripts/deploy-docker.sh`.

### Requirement 7: VPS Runbook

**User Story:** As an operator without Docker, I want a documented non-Docker path, so that I can deploy on a plain Linux host.

#### Acceptance Criteria

1. THE SYSTEM SHALL provide `scripts/deploy-vps.md` describing the non-Docker path, including prerequisite installation, login, gateway start, and token minting.
2. THE SYSTEM SHALL include rollback steps in the runbook that restore the previous gateway version without affecting the Crew home volume.

### Requirement 8: Observability

**User Story:** As an operator, I want a clear deployment summary, so that I can verify what was deployed.

#### Acceptance Criteria

1. THE SYSTEM SHALL emit a structured summary at the end of deployment containing: container name, image tag, bind address, volume name, health status, and access URL.
2. WHILE the gateway is running, THE SYSTEM SHALL retain container logs accessible via the standard Docker log interface for post-mortem inspection.

### Requirement 9: Safety and Secrets

**User Story:** As an operator, I want configuration handled safely, so that secrets are never committed or leaked into logs.

#### Acceptance Criteria

1. THE SYSTEM SHALL read all secrets and configuration from environment variables or files excluded from version control.
2. IF a required environment variable is missing, THEN THE SYSTEM SHALL fail fast with a message naming the missing variable and SHALL NOT start the gateway.

## Deliverables

| Path                          | Description                                              |
| ----------------------------- | -------------------------------------------------------- |
| `scripts/deploy-docker.sh`    | Host prep, container start, health check, token minting. |
| `scripts/docker-compose.yaml` | Compose equivalent of the shell script.                  |
| `scripts/deploy-vps.md`       | Non-Docker runbook with rollback steps.                  |
| `.env.example`                | Documented required environment variables.               |
| `.gitignore` entry            | Excludes `.env` and token output files.                  |

## Verification

| Requirement | Verification method                                                     |
| ----------- | ----------------------------------------------------------------------- |
| 1, 2        | Manual run on a fresh Ubuntu VM; assert exit codes and health endpoint. |
| 3           | Restart and redeploy; assert row counts in SQLite are unchanged.        |
| 4           | Assert access URL is printed and absent from logs.                      |
| 5           | Run script twice; diff resulting `docker inspect` output.               |
| 6           | Bring up via Compose on a clean host; compare status with script path.  |
| 7           | Follow runbook on a clean VM; confirm rollback restores prior version.  |
| 9           | Unset each required variable; assert fail-fast behavior.                |

Property-based candidates for later:

- **PBT-DEP-01** — For any image tag and bind port, two consecutive deployments produce identical container configuration.
- **PBT-DEP-02** — For any sequence of redeploys, the Crew home volume identity remains constant.

## Assumptions

- The operator has SSH access and sudo privileges on the target host.
- Outbound access to the container registry is available.
- Exact CLI command names and default ports follow the official Kiro Crew documentation and are treated as configuration, not hard-coded values.

## Open Questions

1. Should the bind address default to loopback with a reverse proxy in front, or bind publicly with gateway-managed TLS?
2. Is a managed Kiro Crew Lightsail blueprint acceptable as an alternative documented path, or should the spec remain self-hosted only?
3. What token TTL is appropriate for judge access during the submission window?

## Amendment A: Kiro Crew app backend

### Requirement A1: Backend entry point, proxy authentication and storage

#### Acceptance Criteria

1. THE `app.json` `backend.entryPoint` SHALL name the compiled server, `server/dist/index.js`, and the `setup.onInstall` and `setup.onUpdate` commands SHALL install and build both `server/` and `ui/`.
2. THE server build SHALL exclude test files.
3. WHEN `KIROCREW_PROXY_SECRET` is set, THE Server SHALL reject every request except `GET /health` whose `X-KiroCrew-Proxy` header is not a valid gateway signature, responding `401 { error: "Unauthorized" }`. A valid signature is `<ts>:<hex HMAC-SHA256(secret, "<ts>:<METHOD>:<raw request target>:<hex sha256(body)>")>` with `<ts>` (epoch seconds) within ±60 seconds of the server clock, compared in constant time.
4. WHEN `KIROCREW_PROXY_SECRET` is unset (local development), THE Server SHALL skip the signature check.
5. WHEN `SEANCEDB_DB_PATH` is unset and the gateway sets `KIROCREW_HOME` and `KIROCREW_APP_NAME`, THE Server SHALL store its SQLite database at `$KIROCREW_HOME/apps/$KIROCREW_APP_NAME/data/seancedb.sqlite` so boards survive backend restarts.
6. THE Server SHALL never log the proxy secret or a signature value.
