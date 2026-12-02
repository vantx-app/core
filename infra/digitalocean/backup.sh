#!/usr/bin/env bash
# Lightweight 0-MB-RAM-idle nightly PostgreSQL/TimescaleDB backup script.
# Install on Droplet host via crontab -e:
#   0 3 * * * /opt/vantx-core/infra/digitalocean/backup.sh >> /var/log/vantx-backup.log 2>&1

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/opt/vantx-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
DB_USER="${DB_USER:-postgres}"
DB_NAME="${DB_NAME:-vantx}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y-%m-%d_%H-%M-%S)"
FILE="${BACKUP_DIR}/${DB_NAME}_${STAMP}.dump"

echo "[${STAMP}] Starting pg_dump..."
docker exec vantx_db pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$FILE"
SIZE="$(du -h "$FILE" | cut -f1)"
echo "[${STAMP}] Backup complete: ${FILE} (${SIZE})"

find "$BACKUP_DIR" -name "*.dump" -mtime "+${RETENTION_DAYS}" -delete
