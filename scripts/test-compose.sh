#!/usr/bin/env bash
# Smoke test: scripts/docker-compose.yaml renders and the Crew home volume is external.
# Requirement 6.2. Does not touch a real .env: if ../.env is absent, an empty
# one is created for the duration of the test and removed on exit.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$SCRIPT_DIR/docker-compose.yaml"
ENV_FILE="$REPO_ROOT/.env"
CREATED_ENV=0

cleanup() {
  if [ "$CREATED_ENV" -eq 1 ]; then
    rm -f "$ENV_FILE"
  fi
}
trap cleanup EXIT

if ! command -v docker >/dev/null 2>&1; then
  echo "FAIL: docker is not installed" >&2
  exit 1
fi

if [ ! -e "$ENV_FILE" ]; then
  : > "$ENV_FILE"
  CREATED_ENV=1
fi

# Dummy values only; no secrets.
export SEANCEDB_IMAGE_TAG="${SEANCEDB_IMAGE_TAG:-test}"
export SEANCEDB_VOLUME_NAME="${SEANCEDB_VOLUME_NAME:-seancedb-test-home}"

if ! docker compose -f "$COMPOSE_FILE" config --quiet; then
  echo "FAIL: docker compose config did not render" >&2
  exit 1
fi
echo "PASS: compose file renders"

RENDERED="$(docker compose -f "$COMPOSE_FILE" config)"
if ! printf '%s\n' "$RENDERED" | grep -q 'external: true'; then
  echo "FAIL: rendered output does not contain 'external: true'" >&2
  exit 1
fi
echo "PASS: volume is external"
