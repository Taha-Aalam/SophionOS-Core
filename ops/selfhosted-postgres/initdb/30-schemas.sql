-- ---------------------------------------------------------------------------
-- The Supabase data-plane surface the app and its 115 RLS policies touch:
-- auth.jwt/uid/role/email, storage.buckets/objects, storage.foldername.
--
-- Held in one file so it can be diffed against scripts/ci/supabase-shim.sql,
-- which is the same DDL. The only differences are what lives elsewhere here:
-- roles (10-roles.sh, the only file that can read POSTGRES_PASSWORD) and
-- grants (40-grants.sql).
--
-- Runs after 20-extensions.sql — docker-entrypoint.sh applies init files in
-- shell-sorted order, so the numeric prefixes are the ordering. Everything is
-- IF NOT EXISTS or OR REPLACE, so a re-run is a no-op rather than an abort.
-- ---------------------------------------------------------------------------

-- Supabase provisions these three up front. `extensions` is never written to
-- (contrib extensions belong in public, see 20-extensions.sql) but the
-- migrations and the RLS policies reference auth/storage and Supabase creates
-- extensions, so it is created rather than left absent.
create schema if not exists auth;
create schema if not exists storage;
create schema if not exists extensions;

-- ---------------------------------------------------------------------------
-- auth: the users table plus the JWT helpers the RLS policies call.
-- ---------------------------------------------------------------------------
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  encrypted_password text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- PostgREST 12.2.3 with PGRST_DB_USE_LEGACY_GUCS: "true" (compose.yaml:250)
-- writes the verified token's claims into the legacy GUC request.jwt.claims;
-- this reads them back. The gateway is the only writer, so a request with no
-- valid token falls through to the '{}' default and auth.uid() is null — the
-- exact shape the policies expect for anonymous traffic.
create or replace function auth.jwt()
returns jsonb
language sql
stable
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select case
    when coalesce(auth.jwt() ->> 'sub', '') ~
      '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then (auth.jwt() ->> 'sub')::uuid
    else null
  end
$$;

create or replace function auth.role()
returns text
language sql
stable
as $$
  select auth.jwt() ->> 'role'
$$;

create or replace function auth.email()
returns text
language sql
stable
as $$
  select auth.jwt() ->> 'email'
$$;

-- ---------------------------------------------------------------------------
-- storage: buckets, objects and the folder helper used by bucket policies.
-- ---------------------------------------------------------------------------
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  owner uuid,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  metadata jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Mirrors Supabase's storage.foldername(name): the path segments of an object
-- key with the filename removed. `(storage.foldername(name))[1]` is the
-- first-level folder, i.e. the owner id in the avatar bucket convention.
create or replace function storage.foldername(name text)
returns text[]
language plpgsql
immutable
as $$
declare
  parts text[];
begin
  parts := string_to_array(name, '/');
  if parts is null or array_length(parts, 1) is null then
    return array[]::text[];
  end if;
  return parts[1:array_length(parts, 1) - 1];
end
$$;

-- NOTE: no data here. The contact-avatars bucket row is created by migration
-- 20260516010000_contact_avatars_bucket.sql, which also flips it private in
-- 20260617000001_contact_avatars_private.sql. Seeding it here would fight the
-- migration order, and on a box with no migrations applied there is nothing to
-- store into it anyway.
