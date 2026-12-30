#!/usr/bin/env bash
# OPS-002: Automated Encrypted-Ready Read-Only Backup Script for Trucker OS (trucker-ye)
# STAGED FOR REVIEW — DO NOT ENABLE ON CRON/SYSTEMD WITHOUT OPERATOR APPROVAL.
# Strict 8-Production Isolation: ONLY backs up trucker-ye's 7 PostgreSQL DBs (never eemp_tenant_trucker_os).

set -euo pipefail
umask 077

BACKUP_ROOT="${TRUCKER_BACKUP_ROOT:-/srv/trucker-ye/backups}"
RETENTION_DAYS="${TRUCKER_BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="${BACKUP_ROOT}/${STAMP}"

mkdir -p "${DEST}/pg" "${DEST}/sqlite" "${DEST}/uploads"
chmod 700 "${BACKUP_ROOT}" "${DEST}" "${DEST}/pg" "${DEST}/sqlite" "${DEST}/uploads"

TRUCKER_DBS=(
  "trucker_prod"
  "trucker_tenant_template"
  "trucker_tenant_almusand_wahid_for_logistics_company"
  "trucker_tenant_nayif_alziadi_fleet"
  "trucker_tenant_unicef"
  "trucker_tenant_wac"
  "trucker_tenant_ycg"
)

for db in "${TRUCKER_DBS[@]}"; do
  PGOPTIONS="-c default_transaction_read_only=on" \
    pg_dump -Fc --no-owner --no-acl -d "${db}" -f "${DEST}/pg/${db}.dump"
  chmod 600 "${DEST}/pg/${db}.dump"
done

# Safe SQLite online snapshots if present
if [[ -d /srv/trucker-ye/data ]]; then
  while IFS= read -r -d '' sqfile; do
    base="$(basename "${sqfile}")"
    if command -v sqlite3 >/dev/null 2>&1; then
      sqlite3 "${sqfile}" ".backup '${DEST}/sqlite/${base}.bak'"
      chmod 600 "${DEST}/sqlite/${base}.bak"
    fi
  done < <(find /srv/trucker-ye/data -maxdepth 2 -name "*.db" -print0)
fi

# Uploads tarball (excluding keystore material!)
if [[ -d /srv/trucker-ye/data/uploads ]]; then
  tar --exclude='*keystore*' --exclude='*.jks' -czf "${DEST}/uploads/uploads.tar.gz" -C /srv/trucker-ye/data uploads
  chmod 600 "${DEST}/uploads/uploads.tar.gz"
fi

# SHA-256 manifest
(cd "${DEST}" && find . -type f ! -name "SHA256SUMS" -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
chmod 600 "${DEST}/SHA256SUMS"

# Retain last N days only
find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -name "20*Z" -mtime "+${RETENTION_DAYS}" -exec rm -rf {} +

echo "Backup completed cleanly at ${DEST}"
