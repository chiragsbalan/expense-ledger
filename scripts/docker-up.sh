#!/usr/bin/env bash
# One-command self-host: secrets + Docker Compose + browser setup wizard.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA="${LEDGER_DATA_DIR:-$ROOT/.ledger-data}"
PORT="${APP_PORT:-8080}"

need() { command -v "$1" >/dev/null || { echo "Install $1 first." >&2; exit 1; }; }
need docker
docker compose version >/dev/null 2>&1 || { echo "Install the Docker Compose plugin (docker compose)." >&2; exit 1; }
need age-keygen
need openssl

mkdir -p "$DATA/secrets"
chmod 700 "$DATA" "$DATA/secrets"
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
cd "$ROOT"
$DC -f docker-compose.quickstart.yml --env-file "$DATA/.env" up -d --build

URL="${APP_URL:-http://localhost:$PORT}"
echo ""
echo "Ledger is starting. Open in your browser:"
echo "  $URL"
echo ""
echo "First visit walks you through admin account, service checks, and optional AI setup."
echo "Save a copy of $DATA/secrets/backup.key and $DATA/.env outside this machine."