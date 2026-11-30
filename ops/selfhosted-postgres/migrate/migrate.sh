#!/bin/sh
# ---------------------------------------------------------------------------
# Applies supabase/migrations/*.sql to this stack's Postgres, once per version.
#
# CI already proves all 150 files apply to a plain postgres:16-alpine once the
# Supabase surface exists (.github/workflows/ci.yml, `migrations` job). This
# stack's initdb/ creates exactly that surface at first boot — roles, schemas,
# auth.*/storage.* functions, grants — so the same ordered psql apply works
# here. The one thing that differs is the shim step: initdb already ran it.
#
# Versions go in supabase_migrations.schema_migrations, the same table
# scripts/apply-migrations.mjs drives, so either tool can own this database.
# That schema is deliberately NOT in PGRST_DB_SCHEMAS: sitting in `public`
# would hand PostgREST's `authenticated` role the whole migration log.
#
# Runs as POSTGRES_USER on purpose. ALTER DEFAULT PRIVILEGES in initdb/
# 40-grants.sql only covers objects created by the role that ran it, so
# migrating as that same role is what makes every new table inherit its
# grants. Migrating as `authenticator` would leave the tables grant-less and
# PostgREST would 401 on a table that plainly exists.
# ---------------------------------------------------------------------------
set -u

: "${POSTGRES_USER:?POSTGRES_USER must be set}" "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD must be set}"

export PGHOST="${PGHOST:-db}" \
       PGPORT="${PGPORT:-5432}" \
       PGUSER="$POSTGRES_USER" \
       PGPASSWORD="$POSTGRES_PASSWORD" \
       PGDATABASE="${POSTGRES_DB:-postgres}"

MIGDIR="${MIGDIR:-/migrations}"
PSQL="psql -v ON_ERROR_STOP=1 --no-password --no-psqlrc"

# libpq's PGPASSWORD plus --no-password: never prompt, never trust a .pgpass.
if [ ! -e "$MIGDIR"/*.sql ]; then
  echo "[migrate] ERROR: no *.sql under $MIGDIR — is supabase/migrations mounted?" >&2
  exit 1
fi

$PSQL -q <<'SQL'
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key
);
SQL

# A plain postgres:16-alpine still cannot run pg_net / pg_cron (Supabase-only,
# no contrib equivalent). Same allowlist CI uses, so the behaviour is identical
# in both places: those files WARN, get recorded, and do not stall the run.
# ponytail: a host crontab entry covers the briefs dispatcher; add a real
# scheduler only if the in-database trigger turns out to be needed.
allowlist='extension "pg_(net|cron)" is not available|schema "cron" does not exist|relation "cron\.job" does not exist|function (cron|net)\.'

applied=0 skipped=0 warned=0
for f in "$MIGDIR"/*.sql; do
  version="${f##*/}"; version="${version%.sql}"
  if [ "$($PSQL -At -c "select 1 from supabase_migrations.schema_migrations where version = '$version'")" = "1" ]; then
    skipped=$((skipped + 1))
    continue
  fi

  echo "==> $version"
  if $PSQL -f "$f" >/tmp/migrate.out 2>&1; then
    :
  elif grep -Eiq "$allowlist" /tmp/migrate.out; then
    warned=$((warned + 1))
    echo "[migrate] WARN: $version needs Supabase-only objects (pg_net/pg_cron)"
    cat /tmp/migrate.out
  else
    echo "[migrate] FAIL: $version" >&2
    cat /tmp/migrate.out >&2
    exit 1
  fi

  $PSQL -q -c "insert into supabase_migrations.schema_migrations (version) values ('$version') on conflict do nothing"
  applied=$((applied + 1))
done

echo "[migrate] applied=$applied skipped=$skipped warn=$warned"
