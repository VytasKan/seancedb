#!/usr/bin/env bash
# SeanceDB gateway deployment script (reference implementation).
#
# Exit codes (contractual, do not renumber):
#   0 success   1 Docker failure   2 missing variable
#   3 health timeout   4 token failure   5 port conflict
#
# Secrets (SEANCEDB_ADMIN_EMAIL, SEANCEDB_ADMIN_PASSWORD, SEANCEDB_AI_API_KEY)
# must never be echoed or logged. Do not enable shell tracing in this file.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${REPO_ROOT}/.env"

# Source .env if present, exporting everything it defines.
if [ -f "${ENV_FILE}" ]; then
  set -a
  # shellcheck disable=SC1090
  . "${ENV_FILE}"
  set +a
fi

# Optional variables with defaults.
SEANCEDB_CONTAINER_NAME="${SEANCEDB_CONTAINER_NAME:-seancedb-gateway}"
SEANCEDB_VOLUME_NAME="${SEANCEDB_VOLUME_NAME:-seancedb-crew-home}"
SEANCEDB_PORT="${SEANCEDB_PORT:-3000}"
SEANCEDB_BIND_ADDR="${SEANCEDB_BIND_ADDR:-127.0.0.1}"
SEANCEDB_HEALTH_TIMEOUT="${SEANCEDB_HEALTH_TIMEOUT:-60}"
export SEANCEDB_CONTAINER_NAME SEANCEDB_VOLUME_NAME SEANCEDB_PORT \
  SEANCEDB_BIND_ADDR SEANCEDB_HEALTH_TIMEOUT

# Validate required variables before any Docker or network operation.
# Only the variable name is reported, never its value.
REQUIRED_VARS=(SEANCEDB_IMAGE_TAG SEANCEDB_ADMIN_EMAIL SEANCEDB_ADMIN_PASSWORD)
for name in "${REQUIRED_VARS[@]}"; do
  if [ -z "${!name:-}" ]; then
    echo "ERROR: Required environment variable ${name} is not set." >&2
    exit 2
  fi
done

# ---------------------------------------------------------------------------
# Host preparation: Docker engine and Compose plugin (non-interactive).
# ---------------------------------------------------------------------------

docker_install_failed() {
  echo "ERROR: Docker installation failed at step '$1'. See output above." >&2
  exit 1
}

# Run a command as root (directly, or via sudo when not root).
as_root() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  else
    sudo -n "$@"
  fi
}

detect_pkg_manager() {
  local id="" id_like=""
  if [ ! -r /etc/os-release ]; then
    return 1
  fi
  id="$(. /etc/os-release && echo "${ID:-}")"
  id_like="$(. /etc/os-release && echo "${ID_LIKE:-}")"
  case " ${id} ${id_like} " in
    *" debian "*|*" ubuntu "*) echo apt ;;
    *" rhel "*|*" fedora "*|*" centos "*|*" amzn "*) echo dnf ;;
    *) return 1 ;;
  esac
}

install_docker_engine() {
  local pm
  if ! pm="$(detect_pkg_manager)"; then
    docker_install_failed "detect-distro"
  fi
  case "${pm}" in
    apt)
      if ! as_root env DEBIAN_FRONTEND=noninteractive apt-get update -y; then
        docker_install_failed "apt-get update"
      fi
      if ! as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io; then
        docker_install_failed "apt-get install docker.io"
      fi
      ;;
    dnf)
      if ! as_root dnf install -y docker; then
        docker_install_failed "dnf install docker"
      fi
      ;;
  esac
  if command -v systemctl >/dev/null 2>&1; then
    if ! as_root systemctl enable --now docker; then
      docker_install_failed "systemctl enable --now docker"
    fi
  fi
}

install_compose_plugin() {
  local pm
  if ! pm="$(detect_pkg_manager)"; then
    docker_install_failed "detect-distro"
  fi
  case "${pm}" in
    apt)
      if ! as_root env DEBIAN_FRONTEND=noninteractive apt-get update -y; then
        docker_install_failed "apt-get update"
      fi
      if ! as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y docker-compose-v2; then
        if ! as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y docker-compose-plugin; then
          docker_install_failed "apt-get install docker compose plugin"
        fi
      fi
      ;;
    dnf)
      if ! as_root dnf install -y docker-compose-plugin; then
        docker_install_failed "dnf install docker-compose-plugin"
      fi
      ;;
  esac
}

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker not found; installing."
  install_docker_engine
  if ! command -v docker >/dev/null 2>&1; then
    docker_install_failed "verify docker binary"
  fi
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose plugin not found; installing."
  install_compose_plugin
  if ! docker compose version >/dev/null 2>&1; then
    docker_install_failed "verify docker compose plugin"
  fi
fi

# ---------------------------------------------------------------------------
# Host port availability check (runs before docker run).
# ---------------------------------------------------------------------------

# Succeeds when our own gateway container is already running. docker inspect
# fails when the container is absent, so the failure is tolerated under set -e.
own_container_running() {
  local running
  running="$(docker inspect --format '{{.State.Running}}' "${SEANCEDB_CONTAINER_NAME}" 2>/dev/null || true)"
  [ "${running}" = "true" ]
}

# Succeeds when something is listening on SEANCEDB_BIND_ADDR:SEANCEDB_PORT
# (an exact address match or a wildcard listener on that port).
host_port_in_use() {
  local listeners
  if command -v ss >/dev/null 2>&1; then
    listeners="$(ss -ltn 2>/dev/null | awk 'NR > 1 { print $4 }' || true)"
  elif command -v lsof >/dev/null 2>&1; then
    # Fallback for hosts without ss (e.g. macOS): normalize to addr:port lines.
    listeners="$(lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR > 1 { print $9 }' || true)"
  else
    return 1
  fi
  printf '%s\n' "${listeners}" | awk -v port="${SEANCEDB_PORT}" -v addr="${SEANCEDB_BIND_ADDR}" '
    {
      n = split($0, parts, ":")
      if (n < 2 || parts[n] != port) next
      host = substr($0, 1, length($0) - length(port) - 1)
      gsub(/^\[|\]$/, "", host)
      if (host == addr || host == "*" || host == "0.0.0.0" || host == "::") found = 1
    }
    END { exit(found ? 0 : 1) }
  '
}

if own_container_running; then
  : # Our container legitimately holds the port; the deploy is a no-op later.
elif host_port_in_use; then
  echo "ERROR: Host port ${SEANCEDB_PORT} is already in use. Set SEANCEDB_PORT to a free port." >&2
  exit 5
fi

# ---------------------------------------------------------------------------
# Named volume (Crew home). Created only when absent; never removed or
# recreated, so redeploys preserve stored data.
# ---------------------------------------------------------------------------

# docker volume inspect fails when the volume is absent, so the failure is
# tolerated under set -e by testing it in an if condition.
if docker volume inspect "${SEANCEDB_VOLUME_NAME}" >/dev/null 2>&1; then
  echo "Volume ${SEANCEDB_VOLUME_NAME} already exists; reusing it."
else
  if ! docker volume create "${SEANCEDB_VOLUME_NAME}" >/dev/null; then
    echo "ERROR: Failed to create Docker volume ${SEANCEDB_VOLUME_NAME}." >&2
    exit 1
  fi
  echo "Created volume ${SEANCEDB_VOLUME_NAME}."
fi

# ---------------------------------------------------------------------------
# Gateway container. Idempotent: a running container is left untouched; a
# stopped one is removed (container only, never the volume) and recreated.
# The image reference mirrors scripts/docker-compose.yaml exactly.
# ---------------------------------------------------------------------------

SEANCEDB_IMAGE_REGISTRY="${SEANCEDB_IMAGE_REGISTRY:-}"
SEANCEDB_IMAGE_NAME="${SEANCEDB_IMAGE_NAME:-${SEANCEDB_CONTAINER_NAME}}"
IMAGE_REF="${SEANCEDB_IMAGE_REGISTRY}${SEANCEDB_IMAGE_NAME}:${SEANCEDB_IMAGE_TAG}"

# docker inspect fails when the container is absent; tolerate that.
container_state="$(docker inspect --format '{{.State.Running}}' "${SEANCEDB_CONTAINER_NAME}" 2>/dev/null || true)"

if [ "${container_state}" = "true" ]; then
  echo "Container ${SEANCEDB_CONTAINER_NAME} is already running; skipping docker run."
else
  if [ -n "${container_state}" ]; then
    echo "Removing stopped container ${SEANCEDB_CONTAINER_NAME} (volume is preserved)."
    if ! docker rm "${SEANCEDB_CONTAINER_NAME}" >/dev/null; then
      echo "ERROR: Failed to remove stopped container ${SEANCEDB_CONTAINER_NAME}." >&2
      exit 1
    fi
  fi

  run_args=(
    -d
    --name "${SEANCEDB_CONTAINER_NAME}"
    -p "${SEANCEDB_BIND_ADDR}:${SEANCEDB_PORT}:3000"
    -v "${SEANCEDB_VOLUME_NAME}:/crew-home"
    --restart unless-stopped
  )
  if [ -f "${ENV_FILE}" ]; then
    run_args+=(--env-file "${ENV_FILE}")
  fi

  echo "Starting container ${SEANCEDB_CONTAINER_NAME} from image ${IMAGE_REF}."
  if ! docker run "${run_args[@]}" "${IMAGE_REF}" >/dev/null; then
    echo "ERROR: docker run failed for container ${SEANCEDB_CONTAINER_NAME}." >&2
    exit 1
  fi
  echo "Container ${SEANCEDB_CONTAINER_NAME} started."
fi

# ---------------------------------------------------------------------------
# Health check: poll GET /health every 2s until it succeeds or
# SEANCEDB_HEALTH_TIMEOUT seconds elapse. On timeout the container is left
# running so the operator can inspect its logs.
# ---------------------------------------------------------------------------

if ! command -v curl >/dev/null 2>&1; then
  echo "curl not found; installing."
  if pm="$(detect_pkg_manager)"; then
    case "${pm}" in
      apt)
        as_root env DEBIAN_FRONTEND=noninteractive apt-get update -y || true
        as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y curl || true
        ;;
      dnf)
        as_root dnf install -y curl || true
        ;;
    esac
  fi
  if ! command -v curl >/dev/null 2>&1; then
    echo "ERROR: curl is required for the health check and could not be installed. Install curl and re-run." >&2
    exit 1
  fi
fi

case "${SEANCEDB_HEALTH_TIMEOUT}" in
  ''|*[!0-9]*)
    echo "ERROR: SEANCEDB_HEALTH_TIMEOUT must be a non-negative integer (seconds)." >&2
    exit 2
    ;;
esac

HEALTH_URL="http://${SEANCEDB_BIND_ADDR}:${SEANCEDB_PORT}/health"
HEALTH_STATUS="unhealthy"
health_elapsed=0

echo "Waiting for gateway health at ${HEALTH_URL} (timeout ${SEANCEDB_HEALTH_TIMEOUT}s)."
while :; do
  # curl -sf exits non-zero on connection failure or HTTP >= 400; tolerate it.
  if curl -sf --max-time 2 "${HEALTH_URL}" >/dev/null 2>&1; then
    HEALTH_STATUS="healthy"
    break
  fi
  if [ "${health_elapsed}" -ge "${SEANCEDB_HEALTH_TIMEOUT}" ]; then
    break
  fi
  sleep 2
  health_elapsed=$((health_elapsed + 2))
done

if [ "${HEALTH_STATUS}" != "healthy" ]; then
  echo "ERROR: Gateway health check timed out after ${SEANCEDB_HEALTH_TIMEOUT}s. Check container logs: docker logs ${SEANCEDB_CONTAINER_NAME}" >&2
  exit 3
fi
echo "Gateway is healthy."

# ---------------------------------------------------------------------------
# First-run token minting. The dashboard token lives outside the repository at
# $HOME/.seancedb/dashboard.token (dir 0700, file 0600). It is minted only when
# that file is absent; otherwise the existing token is reused. On failure the
# script exits 4 and leaves the gateway running so the operator can retry with
# `kiro crew mint-token`.
#
# ASSUMPTION: the Kiro Crew CLI subcommands and flags below (`login
# --email ... --password-stdin`, `mint-token --ttl <seconds>`) follow the
# design document and could not be confirmed against published CLI docs. They
# are isolated in crew_login() and crew_mint_token(); adjust only those two
# functions if the CLI differs. SEANCEDB_CREW_CLI overrides the base command.
# ---------------------------------------------------------------------------

SEANCEDB_CREW_CLI="${SEANCEDB_CREW_CLI:-kiro crew}"
SEANCEDB_TOKEN_TTL="${SEANCEDB_TOKEN_TTL:-86400}"   # seconds; bounded lifetime
TOKEN_DIR="${HOME}/.seancedb"
TOKEN_FILE="${TOKEN_DIR}/dashboard.token"
DASHBOARD_TOKEN=""

case "${SEANCEDB_TOKEN_TTL}" in
  ''|*[!0-9]*|0)
    echo "ERROR: SEANCEDB_TOKEN_TTL must be a positive integer (seconds)." >&2
    exit 2
    ;;
esac

token_failed() {
  echo "ERROR: Token minting failed at step '$1'. The gateway is still running." >&2
  echo "       Retry manually with: ${SEANCEDB_CREW_CLI} mint-token" >&2
  exit 4
}

# Log in with the admin credentials. The password goes over stdin, so it never
# appears on a command line or in the process list.
crew_login() {
  local -a cli
  read -r -a cli <<< "${SEANCEDB_CREW_CLI}"
  "${cli[@]}" login --email "${SEANCEDB_ADMIN_EMAIL}" --password-stdin \
    <<< "${SEANCEDB_ADMIN_PASSWORD}" >/dev/null
}

# Mint a token with a bounded TTL and print it on stdout (captured by caller).
crew_mint_token() {
  local -a cli
  read -r -a cli <<< "${SEANCEDB_CREW_CLI}"
  "${cli[@]}" mint-token --ttl "${SEANCEDB_TOKEN_TTL}"
}

# Write stdin-provided token to TOKEN_FILE with restrictive permissions.
# umask is set inside a subshell so the script's own state is unaffected.
write_token_file() {
  (
    umask 077
    mkdir -p "${TOKEN_DIR}"
    chmod 700 "${TOKEN_DIR}"
    tmp="$(mktemp "${TOKEN_DIR}/.dashboard.token.XXXXXX")"
    printf '%s\n' "$1" > "${tmp}"
    chmod 600 "${tmp}"
    mv -f "${tmp}" "${TOKEN_FILE}"
  )
}

if [ -f "${TOKEN_FILE}" ]; then
  echo "Dashboard token already exists at ${TOKEN_FILE}; skipping minting."
  DASHBOARD_TOKEN="$(tr -d '\r\n' < "${TOKEN_FILE}")"
else
  echo "No dashboard token found; logging in to mint one."
  if ! crew_login; then
    token_failed "login"
  fi
  minted=""
  if ! minted="$(crew_mint_token)"; then
    token_failed "mint-token"
  fi
  minted="$(printf '%s' "${minted}" | tr -d '\r\n')"
  if [ -z "${minted}" ]; then
    token_failed "mint-token (empty output)"
  fi
  if ! write_token_file "${minted}"; then
    token_failed "write token file"
  fi
  DASHBOARD_TOKEN="${minted}"
  unset minted
  echo "Dashboard token minted and stored at ${TOKEN_FILE} (mode 0600)."
fi

if [ -z "${DASHBOARD_TOKEN}" ]; then
  token_failed "read token file (empty)"
fi
# ---------------------------------------------------------------------------
# Deployment summary (stdout only). The token appears solely in the Access URL
# line, printed once. It is never written to a file or any other output.
# ---------------------------------------------------------------------------
printf '=== SéanceDB Deployment Summary ===\n'
printf 'Container name : %s\n' "${SEANCEDB_CONTAINER_NAME}"
printf 'Image tag      : %s\n' "${SEANCEDB_IMAGE_TAG}"
printf 'Bind address   : %s:%s\n' "${SEANCEDB_BIND_ADDR}" "${SEANCEDB_PORT}"
printf 'Volume name    : %s\n' "${SEANCEDB_VOLUME_NAME}"
printf 'Health status  : %s\n' "${HEALTH_STATUS}"
printf 'Access URL     : http://%s:%s/dashboard?token=%s\n' \
  "${SEANCEDB_BIND_ADDR}" "${SEANCEDB_PORT}" "${DASHBOARD_TOKEN}"
exit 0
