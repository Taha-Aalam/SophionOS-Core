-- ---------------------------------------------------------------------------
-- Extensions. Supabase provisions these up front, so migration 00001 does it
-- again with IF NOT EXISTS; we do it here so the very first migration is a
-- no-op instead of a create. Runs after 10-roles.sh (files are applied in
-- shell-sorted order) because the schemas they land in come later.
--
-- Both install into public, which is the only schema in PGRST_DB_SCHEMAS.
-- gen_random_uuid() is core since PG13, so pgcrypto is not needed for uuids,
-- and no migration calls crypt()/digest()/gen_salt() (grep) — not installed.
--
-- pg_net and pg_cron are impossible in a plain postgres:16-alpine — they are
-- Supabase-only extensions with no contrib equivalent, which is why
-- scripts/ci/supabase-shim.sql calls them out and why the compose comment at
-- compose.yaml:195 says so. Nothing in supabase/migrations/ calls them either.
create extension if not exists "uuid-ossp";
create extension if not exists "pg_trgm";
