#!/usr/bin/env bash
# Install Ledger on Linux (Docker). Usage:
#   curl -fsSL https://raw.githubusercontent.com/chiragsbalan/expense-ledger/main/scripts/install.sh | bash
# Or: LEDGER_HOME=~/ledger bash install.sh
set -euo pipefail

REPO="${LEDGER_REPO:-chiragsbalan/expense-ledger}"
BRANCH="${LEDGER_BRANCH:-main}"
RAW="https://raw.githubusercontent.com/$REPO/$BRANCH"
LEDGER_HOME="${LEDGER_HOME:-$HOME/ledger}"

need() { command -v "$1" >/dev/null || { echo "Install $1 first." >&2; exit 1; }; }

mkdir -p "$LEDGER_HOME"
cd "$LEDGER_HOME"

if [ ! -f docker-up.sh ]; then
  need curl
  echo "Downloading install script into $LEDGER_HOME"
  curl -fsSL "$RAW/scripts/docker-up.sh" -o docker-up.sh
fi
chmod +x docker-up.sh
export LEDGER_HOME
exec "$LEDGER_HOME/docker-up.sh"