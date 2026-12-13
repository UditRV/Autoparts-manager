#!/usr/bin/env bash
# Restore a dump made by backup-db.sh.  REPLACES everything in the target database.
#   ./scripts/restore-db.sh backups/db/autoparts-20261210-023000.dump
# Stop the app first (systemctl stop autoparts / docker compose stop app), start it again afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."
FILE="${1:?usage: restore-db.sh <dump-file>}"
if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then set -a; . ./.env; set +a; fi
: "${DATABASE_URL:?DATABASE_URL is not set}"
[ -f "$FILE" ] || { echo "No such file: $FILE"; exit 1; }
pg_restore --list "$FILE" >/dev/null || { echo "That file is not a valid dump."; exit 1; }
read -r -p "This will ERASE the current data in the database and replace it with $FILE. Type RESTORE to continue: " ANSWER
[ "$ANSWER" = "RESTORE" ] || { echo "Cancelled."; exit 1; }
pg_restore --clean --if-exists --no-owner --single-transaction --dbname="$DATABASE_URL" "$FILE"
echo "Restore complete. Start the app again."
