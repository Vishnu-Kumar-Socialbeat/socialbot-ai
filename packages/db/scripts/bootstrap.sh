#!/usr/bin/env bash
# Usage: BOOTSTRAP_DATABASE_URL=postgres://postgres@localhost:5432/postgres ./scripts/bootstrap.sh <dbname>
set -euo pipefail
DB="${1:-socialbot}"
: "${BOOTSTRAP_DATABASE_URL:?set BOOTSTRAP_DATABASE_URL to a superuser connection}"
psql "$BOOTSTRAP_DATABASE_URL" -v owner_password="${DB_OWNER_PASSWORD:-socialbot_owner_dev}" \
  -v app_password="${DB_APP_PASSWORD:-socialbot_app_dev}" -v dbname="$DB" -f "$(dirname "$0")/../sql/bootstrap.sql"
