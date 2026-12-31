#!/usr/bin/env bash
# Start Ledger: use docker-compose.yml in this folder (Release zip) or download it from GitHub.
set -euo pipefail

REPO="${LEDGER_REPO:-chiragsbalan/expense-ledger}"
BRANCH="${LEDGER_BRANCH:-main}"
RAW="https://raw.githubusercontent.com/$REPO/$BRANCH"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
WORKDIR="${LEDGER_HOME:-$SCRIPT_DIR}"
DATA="${LEDGER_DATA_DIR:-$WORKDIR/.ledger-data}"
PORT="${APP_PORT:-8080}"

need() { command -v "$1" >/dev/null || { echo "Install $1 first." >&2; exit 1; }; }
need docker
docker compose version >/dev/null 2>&1 || { echo "Install the Docker Compose plugin (docker compose)." >&2; exit 1; }
need age-keygen
need openssl

mkdir -p "$WORKDIR" "$DATA/secrets"
chmod 700 "$DATA" "$DATA/secrets"

COMPOSE="$WORKDIR/docker-compose.yml"
if [ -f "$WORKDIR/docker-compose.yml" ]; then
  COMPOSE="$WORKDIR/docker-compose.yml"
elif [ "${LEDGER_BUILD_LOCAL:-0}" = 1 ] && [ -f "$ROOT/docker-compose.quickstart.yml" ]; then
  COMPOSE="$ROOT/docker-compose.quickstart.yml"
else
  need curl
  curl -fsSL "$RAW/docker-compose.release.yml" -o "$COMPOSE"
fi

if [ ! -f "$DATA/secrets/backup.key" ]; then
  umask 077
  age-keygen -o "$DATA/secrets/backup.key" >/dev/null 2>&1
  echo "Created backup key: $DATA/secrets/backup.key"
fi
RECIPIENT="$(age-keygen -y "$DATA/secrets/backup.key")"

if [ ! -f "$DATA/.env" ]; then
  umask 077
  cat > "$DATA/.env" <<ENV
DB_PASSWORD=$(openssl rand -hex 24)
APP_SECRET=$(openssl rand -hex 32)
AGE_RECIPIENT=$RECIPIENT
APP_PORT=$PORT
APP_URL=http://localhost:$PORT
BACKUP_HOUR=2
BACKUP_KEEP=3
LEDGER_BACKUP_KEY_HINT=$DATA/secrets/backup.key
LEDGER_DATA_HINT=$DATA
ENV
  echo "Wrote $DATA/.env"
fi

# shellcheck disable=SC1091
set -a && source "$DATA/.env" && set +a
DC="docker compose"
docker info >/dev/null 2>&1 || DC="sudo docker compose"
cd "$WORKDIR"

if [ "${LEDGER_BUILD_LOCAL:-0}" = 1 ]; then
  $DC -f "$COMPOSE" --env-file "$DATA/.env" up -d --build
else
  $DC -f "$COMPOSE" --env-file "$DATA/.env" pull
  $DC -f "$COMPOSE" --env-file "$DATA/.env" up -d
fi

URL="${APP_URL:-http://localhost:$PORT}"
echo ""
echo "Ledger is running. Open in your browser:"
echo "  $URL"
echo ""
echo "First visit: setup wizard (admin account, checks, optional AI)."
echo "Keep copies of $DATA/secrets/backup.key and $DATA/.env in a safe place."