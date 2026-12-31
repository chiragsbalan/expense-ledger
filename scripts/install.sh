#!/usr/bin/env bash
# First-time install. Safe to re-run: existing secrets are kept.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v age-keygen >/dev/null || { echo "Install age first: sudo apt install age"; exit 1; }
mkdir -p secrets && chmod 700 secrets
[ -f secrets/backup.key ] || (umask 077; age-keygen -o secrets/backup.key 2>/dev/null)
if [ ! -f .env ]; then
  ip=$(hostname -I | awk '{print $1}')
  port="${APP_PORT:-80}"
  url="http://$ip"; [ "$port" = 80 ] || url="$url:$port"
  (umask 077; cat > .env <<ENV
DB_PASSWORD=$(openssl rand -hex 24)
APP_SECRET=$(openssl rand -hex 32)
AGE_RECIPIENT=$(age-keygen -y secrets/backup.key)
APP_PORT=$port
APP_URL=$url
BACKUP_HOUR=2
BACKUP_KEEP=3
# Optional shared AI model for all users (OpenAI-compatible endpoint)
AI_BASE_URL=
AI_MODEL=
AI_API_KEY=
ENV
  )
fi
./scripts/ledger up
