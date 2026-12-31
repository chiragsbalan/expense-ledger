#!/bin/bash
# Copy encrypted Ledger backups to this Linux machine (one local copy, refreshed weekly).
#   external-backup-linux.sh install URL TOKEN [DIR]
#   external-backup-linux.sh run | uninstall | status
set -u
CONF="$HOME/.config/ledger-backup/config"
SELF="$HOME/.config/ledger-backup/collector.sh"
CRON_MARK="# ledger-external-backup"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
sha() { sha256sum "$1" | cut -d' ' -f1; }

keep_only() {
  dir="$1" keep="$2"
  for f in "$dir"/ledger-*.tar.age; do
    [ -f "$f" ] || continue
    b=$(basename "$f")
    [ "$b" = "$keep" ] && continue
    rm -f "$f"
    log "removed old $b"
  done
}

run() {
  [ -f "$CONF" ] || { echo "Not installed."; exit 1; }
  # shellcheck disable=SC1090
  . "$CONF"
  mkdir -p "$DEST"
  auth="Authorization: Bearer $TOKEN"
  list=$(curl -fsS --connect-timeout 10 --max-time 30 -H "$auth" "$URL/api/collect/list" 2>/dev/null) || { log "server unreachable, will retry later"; return 0; }
  newest=$(echo "$list" | awk 'NF==2' | sort -r | head -n 1)
  [ -n "$newest" ] || { log "no backups on server"; return 0; }
  name=${newest%% *}
  hash=${newest#* }
  if [ -f "$DEST/$name" ] && [ "$(sha "$DEST/$name")" = "$hash" ]; then
    keep_only "$DEST" "$name"
    echo "$name" > "$DEST/.last"
    curl -fsS --max-time 30 -X POST -H "$auth" "$URL/api/collect/ack/$name" >/dev/null
    log "already have $name"
    return 0
  fi
  curl -fsS --connect-timeout 10 --max-time 3600 -H "$auth" -o "$DEST/.$name.part" "$URL/api/collect/file/$name" || { rm -f "$DEST/.$name.part"; log "download failed: $name"; return 1; }
  if [ "$(sha "$DEST/.$name.part")" != "$hash" ]; then rm -f "$DEST/.$name.part"; log "checksum mismatch: $name"; return 1; fi
  mv "$DEST/.$name.part" "$DEST/$name"
  keep_only "$DEST" "$name"
  echo "$name" > "$DEST/.last"
  curl -fsS --max-time 30 -X POST -H "$auth" "$URL/api/collect/ack/$name" >/dev/null
  log "collected $name"
}

install_cron() {
  line="0 10 * * 0 $SELF run >> \"$DEST/collector.log\" 2>&1 $CRON_MARK"
  ( crontab -l 2>/dev/null | grep -v "$CRON_MARK" || true; echo "$line" ) | crontab -
}

case "${1:-run}" in
  install)
    [ $# -ge 3 ] || { echo "Usage: $0 install URL TOKEN [DIR]"; exit 1; }
    mkdir -p "$(dirname "$CONF")"
    dest="${4:-$HOME/LedgerBackups}"
    mkdir -p "$dest"
    ( umask 077; printf 'URL=%q\nTOKEN=%q\nDEST=%q\n' "${2%/}" "$3" "$dest" > "$CONF" )
    cp -f "$0" "$SELF"
    chmod 700 "$SELF"
    curl -fsS --connect-timeout 10 -H "Authorization: Bearer $3" "${2%/}/api/collect/list" >/dev/null || { echo "Could not reach $2 or the token was rejected."; exit 1; }
    install_cron
    "$SELF" run
    echo "Installed. Backups in $dest. Cron runs every Sunday at 10:00 (local time); only the newest file is kept."
    ;;
  status)
    [ -f "$CONF" ] && . "$CONF"
    echo "Config: $CONF"
    crontab -l 2>/dev/null | grep "$CRON_MARK" || echo "No cron entry."
    ;;
  uninstall)
    crontab -l 2>/dev/null | grep -v "$CRON_MARK" | crontab - 2>/dev/null || true
    rm -f "$CONF" "$SELF"
    echo "Removed. Collected backups were kept." ;;
  run) run ;;
  *) echo "Usage: $0 {install|run|uninstall|status}"; exit 1 ;;
esac