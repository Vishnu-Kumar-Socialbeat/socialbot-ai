#!/usr/bin/env bash
# Backup/restore drill: dump a database, restore it into a fresh database, and prove the copy is complete
# and still enforces tenant isolation. Local and staging use only; it never writes to the source database.
#
#   SOURCE_URL=postgres://socialbot_owner:...@host:5432/socialbot \
#   ADMIN_URL=postgres://postgres:...@host:5432/postgres \
#   APP_PASSWORD=... ./infra/scripts/restore-drill.sh
#
# On Cloud SQL the real recovery path is a point-in-time clone (docs/runbooks/deploy.md section 4); this drill
# covers the logical-dump path and the post-restore checks, which are the same for both.
set -euo pipefail
: "${SOURCE_URL:?owner-role URL of the database to back up}"
: "${ADMIN_URL:?admin URL (CREATEDB) on the server that receives the copy}"
: "${APP_PASSWORD:?password of socialbot_app, to check RLS on the copy}"
TARGET="socialbot_restore_$(date +%Y%m%d%H%M%S)"
DUMP="$(mktemp -d)/socialbot.dump"
target_url() { local u="$1"; echo "${u%/*}/$TARGET"; }

t0=$(date +%s)
pg_dump --format=custom --no-owner --file "$DUMP" "$SOURCE_URL"
t1=$(date +%s)
echo "dump: $(du -h "$DUMP" | cut -f1) in $((t1 - t0))s"

psql -q "$ADMIN_URL" -c "CREATE DATABASE \"$TARGET\" OWNER socialbot_owner"
psql -q "$(target_url "$ADMIN_URL")" -c "CREATE EXTENSION IF NOT EXISTS vector" \
  -c "REVOKE ALL ON SCHEMA public FROM PUBLIC" -c "GRANT USAGE, CREATE ON SCHEMA public TO socialbot_owner" \
  -c "GRANT USAGE ON SCHEMA public TO socialbot_app, socialbot_admin_ro"
OWNER_TARGET="$(target_url "$SOURCE_URL")"
# Restore as the owner role so objects, default privileges and grants match a migrated database.
# The extension was created above by the admin; skip its entries (only its owner may comment on it).
pg_restore --list "$DUMP" | grep -vE ' (EXTENSION|COMMENT) - (EXTENSION )?vector' >"$DUMP.list"
pg_restore --no-owner --role=socialbot_owner --exit-on-error --use-list "$DUMP.list" --dbname "$OWNER_TARGET" "$DUMP"
t2=$(date +%s)
echo "restore into $TARGET in $((t2 - t1))s"

# 1. Every table has the same row count.
counts() {
  psql -At "$1" -c "select string_agg(format('%s=%s', c.relname,
      (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', c.relname), false, true, '')))[1]::text), ',' order by c.relname)
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'"
}
src=$(counts "$SOURCE_URL"); dst=$(counts "$OWNER_TARGET")
if [ "$src" != "$dst" ]; then echo "FAIL: row counts differ"; diff <(tr , '\n' <<<"$src") <(tr , '\n' <<<"$dst") || true; exit 1; fi
echo "ok: row counts match across $(tr , '\n' <<<"$src" | wc -l) tables"

# 2. RLS is on for the same tables, with the same policies.
rls() { psql -At "$1" -c "select string_agg(format('%s:%s:%s', tablename, policyname, cmd), ',' order by tablename, policyname) from pg_policies where schemaname='public'"; }
[ "$(rls "$SOURCE_URL")" = "$(rls "$OWNER_TARGET")" ] || { echo "FAIL: RLS policies differ"; exit 1; }
echo "ok: $(rls "$OWNER_TARGET" | tr , '\n' | wc -l) RLS policies identical"

# 3. The runtime role sees nothing without a tenant context (isolation survives the restore).
APP_URL="$(sed -E "s#//[^:]+:[^@]+@#//socialbot_app:${APP_PASSWORD}@#" <<<"$OWNER_TARGET")"
leaked=$(psql -At "$APP_URL" -c "select (select count(*) from leads) + (select count(*) from conversations) + (select count(*) from messages)")
[ "$leaked" = "0" ] || { echo "FAIL: app role read $leaked tenant rows without a tenant context"; exit 1; }
echo "ok: app role reads 0 tenant rows without a tenant context"
# ...and exactly one tenant's rows with that tenant's context.
tenant=$(psql -At "$OWNER_TARGET" -c "select tenant_id from conversations group by tenant_id order by count(*) desc limit 1")
if [ -n "$tenant" ]; then
  want=$(psql -At "$OWNER_TARGET" -c "select count(*) from conversations where tenant_id='$tenant'")
  got=$(psql -At "$APP_URL" -c "select set_config('app.tenant_id','$tenant',false)" -c "select count(*) from conversations" | tail -1)
  [ "$want" = "$got" ] || { echo "FAIL: tenant context sees $got of $want conversations"; exit 1; }
  echo "ok: with a tenant context the app role sees exactly that tenant's $got conversations"
fi

# 4. Migration history is intact (the next release will not re-run or skip migrations).
mig() { psql -At "$1" -c "select count(*) || ':' || max(created_at) from drizzle.__drizzle_migrations"; }
[ "$(mig "$SOURCE_URL")" = "$(mig "$OWNER_TARGET")" ] || { echo "FAIL: migration history differs"; exit 1; }
echo "ok: migration history matches ($(mig "$OWNER_TARGET"))"

echo "PASS: $TARGET restored and verified in $(( $(date +%s) - t0 ))s. Drop it with: DROP DATABASE \"$TARGET\";"
