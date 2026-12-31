#!/bin/sh
# Nightly encrypted snapshot of the database and attachments.
set -u
OUT=/backups
mkdir -p "$OUT"
chown 1000:1000 "$OUT"

status() { printf '{"at":"%s","ok":%s,"error":"%s"}\n' "$(date -Iseconds)" "$1" "$2" > "$OUT/status.json"; }

build() {
  pg_dump -Fc -f "$1/db.dump" || return 1
  mkdir -p "$1/attachments" || return 1
  if [ -d /data/attachments ]; then cp -a /data/attachments/. "$1/attachments/" || return 1; fi
  psql -Atc "select 'users='||(select count(*) from users)||' txns='||(select count(*) from txns)" > "$1/manifest" 2>/dev/null || echo "empty" > "$1/manifest"
  tar -C "$1" -cf "$1/bundle.tar" db.dump attachments manifest || return 1
  age -r "$AGE_RECIPIENT" -o "$OUT/.$2.part" "$1/bundle.tar" || return 1
  sha256sum "$OUT/.$2.part" | cut -d' ' -f1 > "$OUT/$2.sha256" || return 1
  mv "$OUT/.$2.part" "$OUT/$2" || return 1
}

snapshot() {
  [ -n "${AGE_RECIPIENT:-}" ] || { status false "AGE_RECIPIENT is not set"; return 1; }
  name="ledger-$(date +%Y%m%d-%H%M%S).tar.age"
  work=$(mktemp -d)
  build "$work" "$name"
  rc=$?
  rm -rf "$work" "$OUT/.$name.part"
  if [ $rc -ne 0 ]; then status false "Snapshot failed at $(date '+%F %H:%M'); see backup container logs"; echo "backup failed"; return 1; fi
  ls -1 "$OUT"/ledger-*.tar.age | sort -r | tail -n +$(( ${BACKUP_KEEP:-3} + 1 )) | while read -r f; do rm -f "$f" "$f.sha256"; done
  status true ""
  echo "created $name"
}

[ "${1:-}" = "now" ] && { snapshot; exit $?; }

trap 'exit 0' TERM INT
while true; do
  today=$(date +%Y%m%d)
  hour=$(date +%H | sed 's/^0//')
  newest=$(ls -1 "$OUT"/ledger-*.tar.age 2>/dev/null | sort | tail -n 1)
  due=0
  [ -f "$OUT/.request" ] && due=1
  [ -z "$newest" ] && due=1
  if [ "$hour" -ge "${BACKUP_HOUR:-2}" ] && ! ls "$OUT"/ledger-"$today"-* >/dev/null 2>&1; then due=1; fi
  if [ $due = 1 ]; then
    rm -f "$OUT/.request"
    if ! snapshot; then sleep 300 & wait $!; fi
  fi
  sleep 10 &
  wait $!
done
