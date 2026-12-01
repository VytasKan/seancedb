# Implementation Plan: SeanceDB Deployment

## Overview

Create the five deployment deliverables -- a shell deployment script, a Docker Compose file, a VPS runbook, an env example file, and `.gitignore` entries -- in dependency order. Each step is self-contained and testable before moving on.

## Tasks

- [ ] 1. Create `.env.example` and `.gitignore` entries
  - Write `.env.example` at the repo root documenting all required and optional variables: `SEANCEDB_IMAGE_TAG`, `SEANCEDB_CONTAINER_NAME`, `SEANCEDB_VOLUME_NAME`, `SEANCEDB_PORT`, `SEANCEDB_BIND_ADDR`, `SEANCEDB_HEALTH_TIMEOUT`, `SEANCEDB_ADMIN_EMAIL`, `SEANCEDB_ADMIN_PASSWORD`
  - Add (or append) `.gitignore` entries for `.env`, `*.token`, and `deploy-output.txt`
  - _Requirements: 9.1_

- [ ] 2. Create `scripts/docker-compose.yaml`
  - [ ] 2.1 Write the Compose file with `gateway` service, variable-substituted image, container name, restart policy, port binding, volume mount, and `env_file` reference
    - Volume must be declared with `external: true` to prevent `docker compose down` from deleting it
    - Port binding format: `${SEANCEDB_BIND_ADDR:-127.0.0.1}:${SEANCEDB_PORT:-3000}:3000`
    - _Requirements: 6.1, 3.1, 3.2, 2.2_

  - [ ]\* 2.2 Write a smoke-test script `scripts/test-compose.sh` that verifies the Compose file renders with `docker compose config --quiet` and that the volume is marked external
    - Check: `docker compose config` exits 0
    - Check: output contains `external: true`
    - _Requirements: 6.2_

- [ ] 3. Create `scripts/deploy-docker.sh` -- env validation, Docker detection, port check
  - [ ] 3.1 Add script header: `#!/usr/bin/env bash`, `set -euo pipefail`, source `.env` if present
    - Define all variables with defaults (`SEANCEDB_CONTAINER_NAME`, `SEANCEDB_VOLUME_NAME`, `SEANCEDB_PORT`, `SEANCEDB_BIND_ADDR`, `SEANCEDB_HEALTH_TIMEOUT`)
    - _Requirements: 9.1_

  - [ ] 3.2 Implement env validation: iterate required variables (`SEANCEDB_IMAGE_TAG`, `SEANCEDB_ADMIN_EMAIL`, `SEANCEDB_ADMIN_PASSWORD`), exit 2 with the name of the first missing variable
    - Validation must run before any Docker or network operation
    - _Requirements: 9.2_

  - [ ] 3.3 Implement Docker detection and installation
    - Check if `docker` is available; if not, detect distro (`/etc/os-release`) and run the appropriate installation command (`apt` for Debian/Ubuntu, `dnf` for RHEL/Fedora/Amazon Linux)
    - Check if the `docker compose` plugin is available; install if absent
    - On installation failure, print `ERROR: Docker installation failed at step '<step>'. See output above.` and exit 1
    - _Requirements: 1.1, 1.2, 1.3_

  - [ ] 3.4 Implement host port availability check
    - Use `ss -ltn` to check whether `SEANCEDB_BIND_ADDR:SEANCEDB_PORT` is already bound
    - If bound, print `ERROR: Host port ${SEANCEDB_PORT} is already in use. Set SEANCEDB_PORT to a free port.` and exit 5
    - This check runs before `docker run`
    - _Requirements: 2.5 (port conflict)_

- [ ] 4. Create `scripts/deploy-docker.sh` -- volume, container lifecycle, and health check
  - [ ] 4.1 Implement named volume creation
    - Run `docker volume inspect "${SEANCEDB_VOLUME_NAME}"` to check existence; create with `docker volume create` only if absent
    - Never delete or recreate an existing volume
    - _Requirements: 3.1, 3.2, 3.3_

  - [ ] 4.2 Implement idempotent container start
    - Use `docker inspect --format '{{.State.Running}}' "${SEANCEDB_CONTAINER_NAME}"` to check if the container is already running
    - If running: print existing status and skip `docker run`
    - If not running (absent or stopped): run `docker run -d` with `--name`, `--env-file .env`, `-p "${SEANCEDB_BIND_ADDR}:${SEANCEDB_PORT}:3000"`, `-v "${SEANCEDB_VOLUME_NAME}:/crew-home"`, `--restart unless-stopped`, and the specified image tag
    - _Requirements: 2.1, 2.2, 2.3, 5.1, 5.2_

  - [ ] 4.3 Implement health check polling loop
    - Poll `GET http://${SEANCEDB_BIND_ADDR}:${SEANCEDB_PORT}/health` every 2 seconds up to `SEANCEDB_HEALTH_TIMEOUT` seconds using `curl -sf`
    - On timeout, print `ERROR: Gateway health check timed out after ${SEANCEDB_HEALTH_TIMEOUT}s. Check container logs: docker logs ${SEANCEDB_CONTAINER_NAME}` and exit 3
    - Leave the container running on failure
    - _Requirements: 2.4_

- [ ] 5. Create `scripts/deploy-docker.sh` -- token minting and structured summary
  - [ ] 5.1 Implement first-run token minting
    - Pin the token file path to `$HOME/.seancedb/dashboard.token` with mode `0600`
    - Mint only when the token file is absent
    - Run the Kiro Crew login flow using `SEANCEDB_ADMIN_EMAIL` and `SEANCEDB_ADMIN_PASSWORD` -- do not echo these values
    - Mint a dashboard token with a bounded TTL via the documented Kiro Crew CLI command
    - On failure, print a diagnostic and exit 4; leave the gateway running
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [ ] 5.2 Implement structured deployment summary
    - Print the summary block to stdout using the exact format defined in the design (container name, image tag, bind address, volume name, health status, access URL)
    - The access URL embeds the token; the token MUST NOT appear in any `echo`/`printf` call that could also write to a log file
    - _Requirements: 8.1, 4.3_

- [ ] 6. Checkpoint -- verify shell script correctness
  - Ensure all tests pass, ask the user if questions arise.
  - Run `bash -n scripts/deploy-docker.sh` to confirm syntax is valid
  - Manually trace the env-validation path: unset `SEANCEDB_IMAGE_TAG` and confirm exit 2 with the correct message
  - Manually trace the port-conflict path: bind port 3000 with `nc -l 3000` and confirm exit 5
  - _Requirements: All_

- [ ] 7. Create `scripts/deploy-vps.md` -- non-Docker runbook
  - Write the runbook covering:
    1. Prerequisites: Node.js installation via official installer
    2. Kiro Crew CLI installation
    3. First-run login and token minting via CLI
    4. Running the gateway as a `systemd` service (include the full unit file inline)
    5. Rollback procedure: stop the service, swap the CLI binary symlink to the previous version, restart -- without touching the Crew home directory
  - _Requirements: 7.1, 7.2_

- [ ] 8. Final checkpoint -- review all deliverables
  - Ensure all tests pass, ask the user if questions arise.
  - Verify `.env` and `*.token` appear in `.gitignore` and are absent from `git status`
  - Verify `deploy-docker.sh` does not `echo` or `printf` any secret variable values
  - Verify `docker-compose.yaml` has `external: true` on the volume declaration
  - Verify the structured summary format matches the design specification
  - _Requirements: All_

## Correctness Properties Mapping

The design document defines five correctness properties. Each maps to the task(s) that implement and verify it:

| Property                                   | Implementing Tasks | Verification                                                                       |
| ------------------------------------------ | ------------------ | ---------------------------------------------------------------------------------- |
| **P1: Idempotent Convergence**             | 4.1, 4.2           | Run script twice; `docker inspect` diff                                            |
| **P2: Volume Identity Preservation**       | 4.1, 2.1           | Redeploy with new tag; assert volume identity and row count                        |
| **P3: Secret Non-Leakage**                 | 3.1, 5.1, 5.2      | Assert secret values absent from stdout, `docker logs`, `journalctl`, `git status` |
| **P4: Fail-Fast on Missing Configuration** | 3.2                | Unset each required var; assert exit 2 and no container                            |
| **P5: Compose and Script Equivalence**     | 2.1, 4.2           | `docker compose up -d` vs `deploy-docker.sh`; compare `docker inspect`             |

## Requirements Traceability

| Requirement              | Tasks              |
| ------------------------ | ------------------ |
| 1 (Host Preparation)     | 3.3                |
| 2 (Gateway Startup)      | 2.1, 3.4, 4.2, 4.3 |
| 3 (Persistent Storage)   | 2.1, 4.1           |
| 4 (First-Run and Access) | 5.1, 5.2           |
| 5 (Idempotency)          | 4.2                |
| 6 (Compose Equivalence)  | 2.1, 2.2           |
| 7 (VPS Runbook)          | 7                  |
| 8 (Observability)        | 5.2                |
| 9 (Safety and Secrets)   | 1, 3.1, 3.2        |

## Notes

- Tasks marked with `*` are optional smoke tests and can be skipped for a faster first pass
- Property-based tests target the integration level (Docker daemon + shell script); see the design document's Correctness Properties section for the verification approach per property
- The shell script is the reference implementation; the Compose file must be kept in sync with it
- Exit codes are contractual: 1 Docker failure, 2 missing var, 3 health timeout, 4 token failure, 5 port conflict -- do not change them
- The token must never appear in any log file, shell trace (`set -x` output), or committed file

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "3.2", "3.3"] },
    { "id": 3, "tasks": ["3.4"] },
    { "id": 4, "tasks": ["4.1"] },
    { "id": 5, "tasks": ["4.2"] },
    { "id": 6, "tasks": ["4.3"] },
    { "id": 7, "tasks": ["5.1"] },
    { "id": 8, "tasks": ["5.2"] },
    { "id": 9, "tasks": ["6"] },
    { "id": 10, "tasks": ["7"] },
    { "id": 11, "tasks": ["8"] }
  ]
}
```
