#!/bin/sh
# ---------------------------------------------------------------------------
# Roles. First file in docker-entrypoint-initdb.d, and the only one that needs
# the POSTGRES_* environment: an init file with a .sh extension is SOURCED by
# docker-entrypoint.sh, so $POSTGRES_PASSWORD is in scope here.
#
# The point is `authenticator`: it is the LOGIN role PostgREST connects as
# (PGRST_DB_URI in compose.yaml), and the shim in scripts/ci/supabase-shim.sql
# deliberately does not create it because CI never connects as anything but
# postgres. Its password must be POSTGRES_PASSWORD, and the secret must not be
# written into this file.
#
# Passing it into a server-side DO block is fiddlier than it looks. A psql -v
# variable is a client-side substitution token, NOT a server GUC, so
# current_setting('pw', ...) inside the block returns NULL and the role would be
# created with the literal password 'NULL' while init still exits 0.
# PGOPTIONS="-c ..." cannot be used either: the -c string is split on whitespace,
# so a password containing a space is a FATAL. What works: psql interpolates
# :'var' (single-quoted, embedded quotes doubled) only when input comes from a
# file or stdin, so bridge it inside the heredoc with `set init.pw = :'pw';` and
# read it back server-side with current_setting('init.pw', true).
#
# This runs as the POSTGRES_USER superuser at first boot only, and the guards
# make it a no-op if the objects already exist.
set -eu

echo "[initdb] roles: user=${POSTGRES_USER} db=${POSTGRES_DB}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  --no-password \
  --no-psqlrc \
  -v pw="$POSTGRES_PASSWORD" <<-'SQL'
	-- Bridge the psql variable into a server GUC. Only works from stdin/a file
	-- (psql never interpolates :'var' inside a -c string).
	set init.pw = :'pw';

	-- PostgREST SET ROLEs into these two; neither may log in directly. The
	-- shim uses nologin noinherit and the RLS policies are written against
	-- that shape, so it is reproduced exactly.
	do $$
	begin
	  if not exists (select 1 from pg_roles where rolname = 'anon') then
	    execute 'create role anon nologin noinherit';
	  end if;
	  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
	    execute 'create role authenticated nologin noinherit';
	  end if;
	  -- Only service_role and postgres bypass RLS, which is what makes the
	  -- admin client in src/lib/supabase/admin.ts able to serve the export.
	  if not exists (select 1 from pg_roles where rolname = 'service_role') then
	    execute 'create role service_role nologin noinherit bypassrls';
	  end if;
	end
	$$;

	-- The one LOGIN role in the stack. re-run safe: ALTER keeps the password
	-- in step with POSTGRES_PASSWORD if the volume was rebuilt from a stack
	-- whose .env changed the password but not the data directory.
	do $$
	begin
	  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
	    execute format('create role authenticator login password %L',
	      current_setting('init.pw', true));
	  else
	    execute format('alter role authenticator login password %L',
	      current_setting('init.pw', true));
	  end if;
	end
	$$;

	-- SET ROLE needs role MEMBERSHIP, not just a role that exists: PostgREST
	-- connects as authenticator and does SET LOCAL ROLE anon/authenticated/
	-- service_role per request, which fails `permission denied to set role`
	-- unless authenticator is a member of each. Supabase grants all three.
	-- Re-run safe: GRANT on an existing membership is a NOTICE, not an error.
	grant anon, authenticated, service_role to authenticator;

	select rolname, rolcanlogin, rolbypassrls, rolinherit
	  from pg_roles
	 where rolname in ('anon','authenticated','service_role','authenticator')
	 order by rolname;
SQL
echo "[initdb] roles ok"
