#!/usr/bin/env bash
# Runs once on first container start. Creates roles, the dev and test databases, and pgvector.
set -euo pipefail
for db in socialbot socialbot_test; do
  psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
    -v owner_password="$DB_OWNER_PASSWORD" -v app_password="$DB_APP_PASSWORD" -v dbname="$db" \
    -f /bootstrap/bootstrap.sql
done
