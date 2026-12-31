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
PORT="${APP_PORT:-}"
APP_URL_INPUT="${APP_URL:-}"

need() { command -v "$1" >/dev/null || { echo "Install $1 first." >&2; exit 1; }; }

lan_ips() {
  local ips=() ip
  if command -v ip >/dev/null 2>&1; then
    while read -r ip; do
      [[ "$ip" =~ ^127\. ]] && continue
      ips+=("$ip")
    done < <(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1)
  fi
  if [ ${#ips[@]} -eq 0 ] && command -v hostname >/dev/null 2>&1; then
    while read -r ip; do
      [[ "$ip" =~ ^127\. ]] && continue
      ips+=("$ip")
    done < <(hostname -I 2>/dev/null)
  fi
  printf '%s\n' "${ips[@]}"
}

pick_lan_host() {
  local ips ip pick n i default_ip
  mapfile -t ips < <(lan_ips)
  if [ ${#ips[@]} -eq 0 ]; then
    if [ -t 0 ]; then
      read -r -p "This server's LAN IP or hostname: " ip
      ip="${ip// /}"
      [ -z "$ip" ] && { echo "No address given." >&2; exit 1; }
      echo "$ip"
      return
    fi
    echo "Could not detect a LAN IP. Set APP_URL before running." >&2
    exit 1
  fi
  if [ ${#ips[@]} -eq 1 ]; then
    default_ip="${ips[0]}"
    if [ ! -t 0 ] || [ "${LEDGER_NONINTERACTIVE:-0}" = 1 ]; then
      echo "$default_ip"
      return
    fi
    read -r -p "Use ${default_ip} on your network? [Y/n]: " n
    if [ -z "$n" ] || [[ "$n" =~ ^[Yy] ]]; then
      echo "$default_ip"
    else
      read -r -p "LAN IP or hostname: " ip
      echo "${ip// /}"
    fi
    return
  fi
  if [ ! -t 0 ] || [ "${LEDGER_NONINTERACTIVE:-0}" = 1 ]; then
    echo "${ips[0]}"
    return
  fi
  echo "Addresses on this server:"
  i=1
  for ip in "${ips[@]}"; do
    echo "  $i) $ip"
    i=$((i + 1))
  done
  read -r -p "Pick number or type an address [1]: " pick
  pick="${pick:-1}"
  if [[ "$pick" =~ ^[0-9]+$ ]] && [ "$pick" -ge 1 ] && [ "$pick" -le ${#ips[@]} ]; then
    echo "${ips[$((pick - 1))]}"
  else
    echo "${pick// /}"
  fi
}

prompt_install() {
  local host
  echo ""
  echo "Ledger install setup"
  echo "--------------------"
  if [ -z "$PORT" ]; then
    read -r -p "Port on this server [8080]: " PORT
    PORT="${PORT:-8080}"
  fi
  if [[ ! "$PORT" =~ ^[0-9]+$ ]] || [ "$PORT" -lt 1 ] || [ "$PORT" -gt 65535 ]; then
    echo "Invalid port." >&2
    exit 1
  fi
  if [ -n "$APP_URL_INPUT" ]; then
    return
  fi
  host="$(pick_lan_host)"
  APP_URL_INPUT="http://${host}:$PORT"
  echo "Open Ledger from any device on your network: $APP_URL_INPUT"
}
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
  if [ -t 0 ] && [ "${LEDGER_NONINTERACTIVE:-0}" != 1 ]; then
    echo ""
    echo "Welcome to Ledger. You'll choose a port and network address, then Docker starts the stack."
  fi
  PORT="${PORT:-8080}"
  prompt_install
  secure=0
  [[ "$APP_URL_INPUT" == https://* ]] && secure=1
  umask 077
  cat > "$DATA/.env" <<ENV
DB_PASSWORD=$(openssl rand -hex 24)
APP_SECRET=$(openssl rand -hex 32)
AGE_RECIPIENT=$RECIPIENT
APP_PORT=$PORT
APP_URL=$APP_URL_INPUT
COOKIE_SECURE=$secure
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