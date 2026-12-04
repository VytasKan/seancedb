#!/bin/sh
# Stop hook: reminds the agent to bump the version and tag releases.
# Reads nothing secret. Prints a JSON stop decision only when action is needed.
set -eu

cd "$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0

version_of() { sed -n 's/^  "version": "\([^"]*\)".*/\1/p' "$1" | head -n 1; }

cur=$(version_of app.json)
head_ver=$(git show HEAD:app.json 2>/dev/null | sed -n 's/^  "version": "\([^"]*\)".*/\1/p' | head -n 1)
ui_ver=$(version_of ui/package.json)
server_ver=$(version_of server/package.json)

block() {
  # $1 is a fixed message with no quotes or backslashes, so plain printf is safe.
  printf '{"decision":"block","reason":"%s"}\n' "$1"
  exit 0
}

if [ "$cur" != "$ui_ver" ] || [ "$cur" != "$server_ver" ]; then
  block "Version mismatch: app.json=$cur ui=$ui_ver server=$server_ver. Keep app.json, ui/package.json and server/package.json on the same version (use npm version X --no-git-tag-version in ui and server)."
fi

# Uncommitted or untracked changes to behaviour (code, agents, skills, specs).
changed=$( { git diff --name-only HEAD; git ls-files --others --exclude-standard; } 2>/dev/null \
  | grep -E '^(server/|ui/src/|agents/|skills/|\.kiro/specs/|app\.json$)' \
  | grep -vE '(\.test\.ts|/node_modules/)' || true)

if [ -n "$changed" ] && [ "$cur" = "$head_ver" ]; then
  block "Behaviour files changed but the version is still $cur (same as HEAD). Bump it: patch for fixes, minor for a new spec or feature, major for breaking changes or the submission. Update app.json, ui/package.json and server/package.json together. If no bump is warranted (e.g. work in progress), tell the user why."
fi

# Committed version with no matching tag.
if [ -z "$changed" ] && [ "$cur" = "$head_ver" ] && [ -n "$cur" ] && [ -z "$(git tag -l "v$cur")" ]; then
  block "Version $cur is committed but not tagged. Ask the user whether to run: git tag -a v$cur -m v$cur"
fi

exit 0
