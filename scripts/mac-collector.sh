#!/bin/bash
# Collects encrypted Ledger backups onto a Mac (one local copy, refreshed weekly).
#   mac-collector.sh install URL TOKEN [DIR]
#   mac-collector.sh run
#   mac-collector.sh uninstall
set -u
CONF="$HOME/.config/ledger-backup/config"
SELF="$HOME/.config/ledger-backup/collector.sh"
LABEL="local.ledger.backup"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
sha() { if command -v shasum >/dev/null; then shasum -a 256 "$1" | cut -d' ' -f1; else sha256sum "$1" | cut -d' ' -f1; fi; }

# Keep exactly one encrypted snapshot on this Mac.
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
  log "collected $name (only copy kept on this Mac)"
}

unload_agent() {
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null
  launchctl unload -w "$PLIST" 2>/dev/null
}

case "${1:-run}" in
  install)
    [ $# -ge 3 ] || { echo "Usage: $0 install URL TOKEN [DIR]"; exit 1; }
    mkdir -p "$(dirname "$CONF")" "$(dirname "$PLIST")"
    dest="${4:-$HOME/LedgerBackups}"
    mkdir -p "$dest"
    unload_agent
    rm -f "$PLIST"
    ( umask 077; printf 'URL=%q\nTOKEN=%q\nDEST=%q\n' "${2%/}" "$3" "$dest" > "$CONF" )
    cp -f "$0" "$SELF"
    chmod 700 "$SELF"
    curl -fsS --connect-timeout 10 -H "Authorization: Bearer $3" "${2%/}/api/collect/list" >/dev/null || { echo "Could not reach $2 or the token was rejected."; exit 1; }
    cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$SELF</string><string>run</string></array>
  <key>RunAtLoad</key><false/>
  <key>StartCalendarInterval</key>
  <dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>10</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>$dest/collector.log</string>
  <key>StandardErrorPath</key><string>$dest/collector.log</string>
</dict></plist>
PL
    if command -v launchctl >/dev/null; then
      unload_agent
      launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"
    fi
    "$SELF" run
    echo "Installed. The newest server backup is in $dest. The Mac rechecks every Sunday at 10:00 and keeps only that one file."
    ;;
  status)
    if [ -f "$PLIST" ]; then
      echo "Launch agent: $PLIST"
      if grep -q StartInterval "$PLIST" 2>/dev/null; then echo "WARNING: plist still has StartInterval (old 3-hour schedule). Re-run install from a fresh script download."; fi
      if grep -A1 '<key>RunAtLoad</key>' "$PLIST" | grep -q '<true/>'; then echo "WARNING: RunAtLoad is true (runs at every login). Re-run install."; fi
      grep -E 'Weekday|Hour|Minute|RunAtLoad|StartInterval' "$PLIST" || true
    else echo "Not installed (no plist)."; fi
    if command -v launchctl >/dev/null; then launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E 'run at load|after|calendar|interval' || echo "Agent not loaded in launchd."; fi
    ;;
  uninstall)
    unload_agent; rm -f "$PLIST" "$CONF" "$SELF"; echo "Removed. Collected backups were kept." ;;
  run) run ;;
  *) echo "Usage: $0 {install|run|uninstall|status}"; exit 1 ;;
esac