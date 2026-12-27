#!/usr/bin/env bash
# Builds CinderTrack from this folder and runs it here, until Ctrl+C. Agents at work go on without it.
#   ./run.sh                          on port 3003
#   ./run.sh --open                   the same, and opens the browser, signed in
#   SKIP_BUILD=1 ./run.sh             what was built last
#   CINDERTRACK_PORT=3010 ./run.sh    on another port
set -euo pipefail
cd "$(dirname "$0")"
export CINDERTRACK_PORT="${CINDERTRACK_PORT:-3003}"

if [ "$(node -p 'process.versions.node.split(".")[0] >= 24')" != true ]; then
  echo "CinderTrack needs Node 24 or newer, this is $(node --version)." >&2
  exit 1
fi
if [ -z "${SKIP_BUILD:-}" ]; then
  npm install --no-save --no-audit --no-fund
  npm run build:web
  npm run build
fi
# It says by itself when the port or the data folder is taken, and by whom.
exec node start.mjs "$@"
