#!/usr/bin/env bash
# Full PostgreSQL backup (custom format, compressed).  Run daily from cron, e.g.:
#   30 2 * * *  /opt/autoparts-manager/scripts/backup-db.sh >> /var/log/autoparts-backup.log 2>&1
# Reads DATABASE_URL from the environment, or from ../.env.  Keeps the newest $KEEP_DAYS days.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then set -a; . ./.env; set +a; fi
: "${DATABASE_URL:?DATABASE_URL is not set}"
DEST="${BACKUP_DEST:-./backups/db}"; KEEP_DAYS="${KEEP_DAYS:-30}"
mkdir -p "$DEST"; chmod 700 "$DEST"
FILE="$DEST/autoparts-$(date +%Y%m%d-%H%M%S).dump"
umask 077
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$FILE"
pg_restore --list "$FILE" >/dev/null          # fail loudly if the dump is unreadable
find "$DEST" -name 'autoparts-*.dump' -mtime +"$KEEP_DAYS" -delete
echo "$(date -Is) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"
