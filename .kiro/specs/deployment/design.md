# Design Document: SeanceDB Deployment

## Overview

SeanceDB is deployed as a single Kiro Crew gateway container on a Linux host. The deployment system provides two paths -- a self-contained shell script and a Docker Compose file -- that both reach the same end state: a running gateway container with the Crew home volume mounted, a verified health endpoint, and a printed access URL. A plain-host runbook covers the non-Docker path.

The design is intentionally minimal: no orchestration layer, no Kubernetes, no CI/CD pipeline. A single operator with SSH access and sudo privileges should be able to deploy from a fresh host to a live dashboard in one command.

### Design Goals

- **Idempotent** -- running the script twice produces the same state as running it once.
- **Safe by default** -- secrets are never logged or committed; the gateway binds to loopback by default.
- **Self-contained** -- the script installs its own dependencies (Docker) and validates its own inputs.
- **Observable** -- the operator always sees a structured summary of what was deployed.

---

## Architecture

```mermaid
flowchart TD
    A[Operator runs deploy-docker.sh] --> B{Docker installed?}
    B -- No --> C[Install Docker + Compose plugin]
    C --> D{Install succeeded?}
    D -- No --> EXIT_FAIL_1[Exit non-zero<br/>print diagnostic]
    D -- Yes --> E
    B -- Yes --> E[Validate env vars]
    E --> F{Required vars present?}
    F -- No --> EXIT_FAIL_2[Exit non-zero<br/>name missing var]
    F -- Yes --> G{Container already running?}
    G -- Yes --> H[Report existing status]
    G -- No --> I{Port available?}
    I -- No --> EXIT_FAIL_5[Exit non-zero<br/>port in use]
    I -- Yes --> I2[docker run / docker compose up]
    I2 --> J{Health endpoint reachable?}
    J -- No --> EXIT_FAIL_3[Exit non-zero<br/>print health log]
    J -- Yes --> K{First run?<br/>No token yet?}
    K -- Yes --> L[Kiro Crew login flow<br/>Mint token]
    L --> M{Minting succeeded?}
    M -- No --> EXIT_FAIL_4[Exit non-zero<br/>leave gateway running]
    M -- Yes --> N[Print structured summary<br/>+ access URL to stdout]
    K -- No --> N
    H --> N
```

The shell script is the reference implementation. The Docker Compose file reproduces the same container configuration declaratively. Neither path performs any application logic -- they only manage the gateway process and report status.

---

## Components and Interfaces

### `scripts/deploy-docker.sh`

The primary deployment script. Executed by the operator directly on the target host.

**Responsibilities:**

1. Detect and install Docker Engine + the `docker compose` plugin if absent (via the distribution's package manager — `apt` on Debian/Ubuntu, `dnf` on RHEL/Fedora/Amazon Linux).
2. Validate that all required environment variables are set; exit with a clear error message naming the first missing variable.
3. Create the named Docker volume if it does not exist; never delete or recreate it.
4. Start the gateway container (`docker run -d`) with the specified image tag, volume mount, port binding, and restart policy. Skip if a container with the configured name is already running.
5. Poll the gateway health endpoint until healthy (configurable timeout, default 60 s, 2 s poll interval).
6. Perform first-run login and token minting if no token file exists in the well-known location.
7. Print a structured deployment summary to stdout.

**Token file location:** `$HOME/.seancedb/dashboard.token` (mode `0600`). This path is outside the repository so it can never be committed accidentally.

**Exit codes:**

| Code | Meaning                                     |
| ---- | ------------------------------------------- |
| 0    | Success (new deploy or idempotent no-op)    |
| 1    | Docker install failed                       |
| 2    | Required env var missing                    |
| 3    | Health check timed out                      |
| 4    | Token minting failed (gateway left running) |
| 5    | Configured host port already in use         |

**Key variables (sourced from `.env` or environment):**

| Variable                  | Required | Default              | Purpose                          |
| ------------------------- | -------- | -------------------- | -------------------------------- |
| `SEANCEDB_IMAGE_TAG`      | Yes      | —                    | Gateway image tag, e.g. `latest` |
| `SEANCEDB_CONTAINER_NAME` | No       | `seancedb-gateway`   | Named container                  |
| `SEANCEDB_VOLUME_NAME`    | No       | `seancedb-crew-home` | Named volume                     |
| `SEANCEDB_PORT`           | No       | `3000`               | Host port                        |
| `SEANCEDB_BIND_ADDR`      | No       | `127.0.0.1`          | Bind address                     |
| `SEANCEDB_HEALTH_TIMEOUT` | No       | `60`                 | Health poll timeout (seconds)    |

Secrets (login credentials, API keys) are read from additional variables documented in `.env.example`. They are never echoed, stored in a log file, or printed in the summary.

### `scripts/docker-compose.yaml`

A declarative Compose file that reproduces the same container configuration as the shell script. Uses variable substitution (`${SEANCEDB_IMAGE_TAG}`, etc.) so it reads from the same `.env` file.

```yaml
# Key structure — exact values come from .env
services:
  gateway:
    image: <registry>/<image>:${SEANCEDB_IMAGE_TAG}
    container_name: ${SEANCEDB_CONTAINER_NAME:-seancedb-gateway}
    restart: unless-stopped
    ports:
      - "${SEANCEDB_BIND_ADDR:-127.0.0.1}:${SEANCEDB_PORT:-3000}:3000"
    volumes:
      - crew-home:/crew-home
    env_file: ../.env

volumes:
  crew-home:
    name: ${SEANCEDB_VOLUME_NAME:-seancedb-crew-home}
    external: true # prevents Compose from deleting it on `down`
```

The `external: true` flag on the volume is intentional: `docker compose down` will not remove the Crew home volume, satisfying Requirement 3.2.

### `scripts/deploy-vps.md`

A step-by-step operator runbook for hosts without Docker. Covers:

1. Installing Node.js and the Kiro Crew CLI via the official installer.
2. Running the gateway as a `systemd` service (unit file provided inline).
3. Performing the initial login and token minting via the Kiro Crew CLI.
4. Rollback procedure: stop the service, swap the symlink to the previous CLI version, restart.

The rollback steps operate only on the CLI binary and service state, not on the Crew home directory, satisfying Requirement 7.2.

### `.env.example`

Documents every variable the scripts consume. Committed to version control. The actual `.env` file is excluded via `.gitignore`.

### `.gitignore` Entry

```
.env
*.token
deploy-output.txt
```

Excludes the live env file, any minted token files, and any captured stdout output files.

---

## Data Models

Deployment has no application-layer data models. The relevant state is:

### Environment variables (operator-supplied)

```
SEANCEDB_IMAGE_TAG=latest
SEANCEDB_CONTAINER_NAME=seancedb-gateway
SEANCEDB_VOLUME_NAME=seancedb-crew-home
SEANCEDB_PORT=3000
SEANCEDB_BIND_ADDR=127.0.0.1
SEANCEDB_HEALTH_TIMEOUT=60
# Secrets — never logged:
SEANCEDB_ADMIN_EMAIL=...
SEANCEDB_ADMIN_PASSWORD=...
```

### Deployment summary (printed to stdout at end of script)

```
=== SéanceDB Deployment Summary ===
Container name : seancedb-gateway
Image tag      : latest
Bind address   : 127.0.0.1:3000
Volume name    : seancedb-crew-home
Health status  : healthy
Access URL     : http://127.0.0.1:3000/dashboard?token=<token>
```

The token appears only in the access URL, only on stdout. It is not written to any file by the script itself.

### Docker resource naming

| Resource  | Name                                       |
| --------- | ------------------------------------------ |
| Container | `${SEANCEDB_CONTAINER_NAME}`               |
| Volume    | `${SEANCEDB_VOLUME_NAME}`                  |
| Network   | default bridge (no named network required) |

---

## Error Handling

### Docker installation failure (Req 1.2)

If the package manager command for Docker exits non-zero, the script immediately prints:

```
ERROR: Docker installation failed at step '<step>'. See output above.
```

then exits with code 1. The gateway is never started.

### Missing environment variable (Req 9.2)

The script validates all required variables before touching Docker. On the first missing variable:

```
ERROR: Required environment variable SEANCEDB_IMAGE_TAG is not set.
```

Exits with code 2. This check runs before any side-effecting operation.

### Port conflict (exit code 5)

Before `docker run`, the script checks whether the configured host port is already bound using `ss -ltn`. If it is:

### Container already running (Req 2.3)

Not an error. The script detects via `docker inspect` whether a container with the configured name is already running. If so, it skips `docker run`, prints the existing container's status, and continues to the health check and summary.

### Health check timeout (Req 2.4)

The script polls `GET /health` on the configured address every 2 seconds. If the endpoint does not return HTTP 200 within `SEANCEDB_HEALTH_TIMEOUT` seconds:

```
ERROR: Gateway health check timed out after 60s. Check container logs:
  docker logs seancedb-gateway
```

Exits with code 3. The container is left running for log inspection.

### Token minting failure (Req 4.4)

If the Kiro Crew login or token-minting CLI call exits non-zero, the script prints a diagnostic, then exits with code 4. The gateway is left running so the operator can retry with `kiro crew mint-token` manually.

### Compose `down` safety

The Compose file marks the volume as `external: true`. This means `docker compose down` and `docker compose down -v` both leave the volume intact. The operator must explicitly run `docker volume rm` to delete data, which is a deliberate, non-accidental action.

---

## Correctness Properties

A property is a characteristic or behavior that should hold true across all valid executions of a system. Although the deployment deliverables are shell scripts, a Compose file, and a runbook rather than application functions, several behaviors are expressible as properties over the operator's sequence of actions and the resulting Docker state.

### Property 1: Idempotent Convergence

_For any_ initial Docker state and any valid `.env` configuration, running `scripts/deploy-docker.sh` twice produces the same end state as running it once.

**Validates: Requirements 2.1, 5.1**

### Property 2: Volume Identity Preservation

_For any_ sequence of redeployments with different image tags and bind ports, the named Crew home volume retains the same identity (name and mount point) and its contents are unchanged.

**Validates: Requirements 3.1, 3.2, 5.2**

### Property 3: Secret Non-Leakage

_For any_ valid deployment execution, no secret value from `.env` appears in the structured summary printed to stdout, in any container log line, or in any committed file.

**Validates: Requirements 4.3, 9.1**

### Property 4: Fail-Fast on Missing Configuration

_For any_ required environment variable in the required set, unsetting it and running the script causes the script to exit non-zero before any gateway container is started.

**Validates: Requirements 1.2, 9.2**

### Property 5: Compose and Script Equivalence

_For any_ valid `.env` configuration, bringing the stack up via `docker compose up -d` and via `scripts/deploy-docker.sh` produces identical container names, image tags, volume names, and bind addresses.

**Validates: Requirements 6.1, 6.2**

## Testing Strategy

Correctness properties are defined in the previous section and are verified with stateful property-based tests at the integration level. The remaining coverage comes from smoke tests and manual procedures. The correctness of this feature is verified through integration tests and manual procedures.

**Smoke tests** (automated, run in CI on a fresh Ubuntu container):

| Test                                                | Verifies                                          |
| --------------------------------------------------- | ------------------------------------------------- |
| Run script with all vars set, mock Docker available | Exit 0, summary printed                           |
| Run script with `SEANCEDB_IMAGE_TAG` unset          | Exit 2, error names the variable                  |
| Run script twice on same host                       | Second run exits 0, no duplicate container        |
| Run `docker compose up -d`                          | Same container name, image, volume as script path |

**Manual integration tests** (run against a real host before submission):

| Test                                         | Verifies                                                         |
| -------------------------------------------- | ---------------------------------------------------------------- |
| Fresh Ubuntu VM, no Docker                   | Docker installs, gateway starts, health passes, URL printed      |
| Redeploy with new image tag                  | Volume preserved, old row count matches new row count            |
| Remove `SEANCEDB_ADMIN_PASSWORD`, run script | Fail-fast with named variable, no gateway started                |
| Check `docker logs` and `journalctl`         | Token string does not appear in any log output                   |
| Follow VPS runbook on fresh host             | Gateway starts under systemd, rollback restores previous version |

**Checklist items** (not automated, verified by operator review):

- `.env` appears in `.gitignore` and is absent from `git status`.
- `deploy-output.txt` and `*.token` appear in `.gitignore`.
- `deploy-docker.sh` does not `echo` or `printf` any secret variable values.
- Compose file has `external: true` on the volume.
