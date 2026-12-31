#!/usr/bin/env bash
# Restore an encrypted backup.
#   ./scripts/restore.sh --test [FILE]        restore into a scratch database and verify it
#   ./scripts/restore.sh [--yes] [FILE]       replace live data (a safety backup is taken first)
#   --key PATH                                age identity file (default secrets/backup.key)
# Without FILE the newest backup on the server is used.
set -euo pipefail
cd "$(dirname "$0")/.."
DC="docker compose"
docker info >/dev/null 2>&1 || DC="sudo docker compose"

TEST=0; YES=0; KEY=secrets/backup.key; FILE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --test) TEST=1 ;;
    --yes) YES=1 ;;
    --key) KEY="$2"; shift ;;
    -h|--help) sed -n '2,6p' "$0"; exit 0 ;;
    *) FILE="$1" ;;
  esac
  shift
done
[ -f "$KEY" ] || { echo "Backup key not found at $KEY. Pass it with --key."; exit 1; }

WORK=$(mktemp -d)
SCRATCH="ledger_restore_$$"
psql_() { $DC exec -T db psql -v ON_ERROR_STOP=1 -U ledger -At "$@"; }
cleanup() { rm -rf "$WORK"; psql_ -d postgres -qc "drop database if exists $SCRATCH" >/dev/null 2>&1 || true; }
trap cleanup EXIT

$DC up -d --wait db >/dev/null 2>&1 || $DC up -d db
if [ -z "$FILE" ]; then
  name=$($DC exec -T backup sh -c 'ls -1 /backups | grep "\.tar\.age$" | sort | tail -n 1')
  [ -n "$name" ] || { echo "No backups found on the server."; exit 1; }
  echo "Using $name"
  $DC exec -T backup cat "/backups/$name" > "$WORK/in.age"
  FILE="$WORK/in.age"
fi
[ -f "$FILE" ] || { echo "File not found: $FILE"; exit 1; }

mkdir "$WORK/x"
age -d -i "$KEY" "$FILE" | tar -x -C "$WORK/x" || { echo "Could not decrypt the backup. Is this the right key?"; exit 1; }
[ -f "$WORK/x/db.dump" ] || { echo "Backup has no database dump."; exit 1; }

# Always restore into a scratch database first, so a bad backup never touches live data.
psql_ -d postgres -qc "do \$\$ begin if not exists (select from pg_roles where rolname='ledger_app') then create role ledger_app nologin; end if; end \$\$"
psql_ -d postgres -qc "create database $SCRATCH"
$DC exec -T db pg_restore -U ledger -d "$SCRATCH" --exit-on-error < "$WORK/x/db.dump"

users=$(psql_ -d "$SCRATCH" -c 'select count(*) from users')
txns=$(psql_ -d "$SCRATCH" -c 'select count(*) from txns')
missing=0; files=0
while IFS= read -r p; do
  [ -z "$p" ] && continue
  files=$((files + 1))
  [ -f "$WORK/x/attachments/$p" ] || { missing=$((missing + 1)); echo "Missing attachment: $p"; }
done < <(psql_ -d "$SCRATCH" -c 'select path from attachments')
orphans=$(psql_ -d "$SCRATCH" -c 'select count(*) from splits s left join txns t on t.id=s.txn_id where t.id is null')
echo "Verified: $users users, $txns transactions, $files attachments (manifest: $(cat "$WORK/x/manifest"))"
[ "$orphans" = 0 ] || { echo "Integrity check failed."; exit 1; }

if [ $TEST = 1 ]; then
  [ $missing = 0 ] || { echo "Test restore found $missing missing attachments."; exit 1; }
  echo "Test restore succeeded. Live data was not touched."
  exit 0
fi

if [ $YES = 0 ]; then
  read -r -p "Replace ALL live data with this backup? Type 'restore' to continue: " ans
  [ "$ans" = restore ] || { echo "Cancelled."; exit 1; }
fi
if psql_ -d ledger -c 'select 1 from users limit 1' 2>/dev/null | grep -q 1; then
  echo "Taking a safety backup of current data..."
  $DC run --rm --no-deps -T backup now
fi
$DC stop app worker >/dev/null
# Keep collector registrations and drop sessions from the snapshot.
psql_ -d "$SCRATCH" -qc 'delete from sessions'
psql_ -d postgres -qc "drop database if exists ledger_old"
psql_ -d postgres -qc "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('ledger','$SCRATCH')" >/dev/null
psql_ -d postgres -qc "alter database ledger rename to ledger_old"
psql_ -d postgres -qc "alter database $SCRATCH rename to ledger" || { psql_ -d postgres -qc "alter database ledger_old rename to ledger"; exit 1; }
tar -C "$WORK/x/attachments" -cf - . | $DC run --rm --no-deps -T --user root --entrypoint sh app -c 'rm -rf /data/attachments && mkdir -p /data/attachments && tar -x -C /data/attachments && chown -R 1000:1000 /data/attachments'
$DC up -d >/dev/null
psql_ -d postgres -qc "drop database ledger_old"
echo "Restore complete."
