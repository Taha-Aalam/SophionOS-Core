-- ---------------------------------------------------------------------------
-- Grants. Two parts: the public-schema privileges the tables the migrations are
-- about to create will need, and the auth/storage ones the shim already had to
-- hold for its own apply to succeed.
--
-- ALTER DEFAULT PRIVILEGES matters more than it looks. This file runs as
-- POSTGRES_USER (the superuser), so it sets defaults for objects THAT user
-- creates afterwards — which is exactly what the migrate service does. Without
-- it, every table created by a later migration would land with no grants to
-- anon/authenticated and PostgREST would 401 on a table that exists.
-- ---------------------------------------------------------------------------

-- Supabase grants these by default; several migrations rely on the grants
-- already being in place for the storage schema.
grant usage on schema auth to anon, authenticated, service_role;
grant usage on schema storage to anon, authenticated, service_role;
grant all on all tables in schema storage to anon, authenticated, service_role;
-- The functions the 115 RLS policies call: 238 auth.jwt() sites, 83 auth.uid().
grant execute on all functions in schema auth to anon, authenticated, service_role;
grant execute on all functions in schema storage to anon, authenticated, service_role;
grant usage on schema extensions to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- public. Verbatim from sophionos-cloud's supabase/migrations/
-- 20260821000000_grant_table_access.sql — the migration that defines the
-- contract the app is written against, so the two files must not drift. That
-- migration is a cloud-repo file (Core's migration set predates it); the
-- grants themselves are the same Supabase-default posture both repos run.
-- ---------------------------------------------------------------------------

-- USAGE is separate in that migration, but it is granted here too because a
-- fresh database has no public tables yet and `on all tables` is a no-op on an
-- empty schema. Without USAGE, PostgREST cannot even resolve the schema.
grant usage on schema public to anon, authenticated, service_role;

-- Any table created before this file ran (none on first boot; all of them after
-- a migrate). Re-run by the migrate service keeps this true as tables appear.
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all privileges on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Same, for tables created from now on by whoever runs this file's role — the
-- migrate service connects as POSTGRES_USER, so every migration-created table
-- inherits the right grants without a follow-up GRANT.
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to authenticated, service_role;

-- And for the shim's own first-boot re-run: anon gets nothing on public schema,
-- which matches Supabase (anon is the PostgREST fallback and the policies gate
-- it, not a blanket grant).
