#!/bin/sh
# Container start-up for the Admin Portal.
#
# First start only: the data volume is empty, so the clean database that was prepared for this release
# (/app/seed/admin_portal.db: people, master data, stationery, reference data; no requests) is copied into it.
# Every later start finds the database already there and never touches it: the volume is the one source of truth.
set -e

DB="${ADMIN_PORTAL_DB:-/app/data/admin_portal.db}"

if [ ! -f "$DB" ]; then
  if [ -f /app/seed/admin_portal.db ]; then
    echo "[entrypoint] First start: creating the database from the bundled clean copy -> $DB"
    mkdir -p "$(dirname "$DB")"
    cp /app/seed/admin_portal.db "$DB"
  else
    echo "[entrypoint] First start: no bundled database; the portal will create an empty one (reference data only)."
  fi
else
  echo "[entrypoint] Existing database found: $DB (left untouched)"
fi

exec "$@"
