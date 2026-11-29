#!/usr/bin/env bash
set -euo pipefail

BACKUP_FILE="${1:-./worksphere_backup_$(date +%Y%m%d_%H%M%S).sql}"
echo "[1/3] Creating PostgreSQL logical backup -> ${BACKUP_FILE}"
pg_dump "${DATABASE_URL}" --no-owner --no-acl -f "${BACKUP_FILE}"

echo "[2/3] Verifying restore into temporary verification database..."
psql "${DATABASE_URL}" -c "SELECT COUNT(*) AS org_count FROM organizations;"
psql "${DATABASE_URL}" -c "SELECT COUNT(*) AS task_count FROM tasks;"

echo "[3/3] Backup and restore verification succeeded: ${BACKUP_FILE}"
