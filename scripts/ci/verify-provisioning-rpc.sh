#!/usr/bin/env bash
#
# Migration-level proof for self-host Pro provisioning (CI-only).
#
# Runs in the `migrations` CI job against the job's clean Postgres service.
# The Postgres password is a throwaway minted at runtime by ci.yml (and
# exported as PGPASSWORD); this script holds no credential of its own.
# Plain Postgres lacks the Supabase runtime (auth schema, roles), so the
# script first installs the minimal faithful emulation — the `auth.jwt()`
# stub reading the `request.jwt.claims` GUC (exactly what Supabase's function
# does) and the anon/authenticated/service_role roles with Supabase-style
# default table privileges — then applies the FULL migration chain to a
# fresh database and asserts the provisioning chain behaves as specified:
#
#   (i)    an authenticated call provisions exactly the caller (pro/active)
#   (ii)   a repeat call is a no-op success (exactly one row, unchanged)
#   (iii)  the RPC refuses a caller-supplied user id (no such signature) and
#          no row is created for a foreign user
#   (iv)   pre-existing rows (lifetime, canceled pro) are untouched — tier,
#          status, created_at and updated_at all unchanged
#   (v)    grant end-state: authenticated+service_role have EXECUTE;
#          anon+PUBLIC do not
#   (vi)   RLS SELECT isolation intact (authenticated sees only its own row)
#   (vii)  concurrent first sign-ins race-safely converge to exactly one row
#
# Any assertion failure raises an exception from its DO block and fails the
# step via ON_ERROR_STOP.

set -euo pipefail

# Throwaway credential, supplied at runtime — never a literal in this file.
# ci.yml mints it once per job (openssl rand -hex 32), masks it, and exports
# it through $GITHUB_ENV; the local invocation below does the same. Refuse to
# run without one so this harness can never fall back to a committed secret.
: "${PGPASSWORD:?PGPASSWORD must be supplied at runtime (never a literal) — see .github/workflows/ci.yml \"Start throwaway Postgres\"}"

PGHOST="${PGHOST:-localhost}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-postgres}"
VERIFY_DB="sophionos_provisioning_verify"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

export PGPASSWORD
psqlq() {
  psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -v ON_ERROR_STOP=1 -q "$@"
}

# ── 1. Fresh database for the full-chain apply ─────────────────────────────
psqlq -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d postgres \
  -c "DROP DATABASE IF EXISTS $VERIFY_DB;" \
  -c "CREATE DATABASE $VERIFY_DB;"

# ── 2. Minimal Supabase runtime emulation (roles + auth.jwt()) ─────────────
psqlq -d "$VERIFY_DB" <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;

-- GoTrue-era stubs: early migrations create tables with `REFERENCES
-- auth.users(id)` (uuid FKs) and RLS validating `auth.uid()` at CREATE
-- time; the Clerk rewrite (20260618000001) later drops those FKs/policies
-- and moves everything onto auth.jwt()->>'sub'. A minimal users table plus
-- a uid() stub let the full chain apply end-to-end; nothing in the
-- provisioning chain calls uid() at runtime (it runs as the table owner,
-- RLS bypassed).
CREATE TABLE IF NOT EXISTS auth.users (
  id                 uuid PRIMARY KEY,
  email              text,
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}',
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $f$ SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid $f$;

-- Same shape as Supabase's own auth.jwt(): JWT claims from the GUC.
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE
AS $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $f$;

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Supabase grants broad table privileges to anon/authenticated and lets RLS
-- be the boundary; mirror that so role-switched sessions can exercise the
-- real policies.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO anon, authenticated, service_role;
SQL

# ── 3. Apply the full migration chain (best-effort, like the main job) ──────
# Migrations needing pieces beyond the emulation (pg_cron, etc.) are allowed
# to warn-fail exactly as in the job's primary apply loop — BUT every file in
# the provisioning chain must apply cleanly.
FAILED_FILE="$(mktemp)"
ok=0
fail=0
for f in $(ls -1 "$REPO_ROOT"/supabase/migrations/*.sql | sort); do
  base="$(basename "$f")"
  echo "==> $base"
  if psqlq -d "$VERIFY_DB" -f "$f" >/dev/null 2>&1; then
    ok=$((ok + 1))
  else
    fail=$((fail + 1))
    echo "$base" >> "$FAILED_FILE"
    echo "WARN: migration needs objects beyond the emulation: $base"
  fi
done
echo "Applied_ok=$ok applied_fail=$fail"

REQUIRED_MIGRATIONS=(
  20260624000001_create_subscriptions.sql
  20260701000002_backfill_pro_subscriptions.sql
  20260701000003_provision_subscription_rpc.sql
  20260913000001_gate_provision_subscription.sql
  20261129000000_restore_provision_subscription.sql
)
for req in "${REQUIRED_MIGRATIONS[@]}"; do
  if grep -Fxq "$req" "$FAILED_FILE"; then
    echo "FAIL: required provisioning-chain migration did not apply: $req"
    psqlq -d "$VERIFY_DB" -f "$REPO_ROOT/supabase/migrations/$req" || true
    exit 1
  fi
done
echo "OK: provisioning chain (5 migrations) applied cleanly on the fresh database"

# ── 4. Behavioral assertions (i)–(vi) in one session ────────────────────────
psqlq -d "$VERIFY_DB" <<'SQL'
-- (i) first sign-in: an authenticated call provisions exactly the caller.
SET request.jwt.claims = '{"sub":"user_self","role":"authenticated"}';
SET ROLE authenticated;
SELECT public.provision_subscription();
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM subscriptions
    WHERE user_id = 'user_self' AND tier = 'pro' AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'ASSERTION (i) FAILED: no pro/active row for the calling user';
  END IF;
END $$;

-- (ii) repeat call: no-op success — exactly one row, unchanged values.
SELECT public.provision_subscription();
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM subscriptions WHERE user_id = 'user_self';
  IF n <> 1 THEN
    RAISE EXCEPTION 'ASSERTION (ii) FAILED: % rows for caller after repeat call', n;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM subscriptions
    WHERE user_id = 'user_self' AND tier = 'pro' AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'ASSERTION (ii) FAILED: row changed after repeat call';
  END IF;
END $$;

-- (iii) a caller-supplied user id is refused: the function is argument-less,
-- so the attempted call must hit "function does not exist" (42883).
DO $$ BEGIN
  BEGIN
    PERFORM public.provision_subscription('user_other');
    RAISE EXCEPTION 'ASSERTION (iii) FAILED: RPC accepted a caller-supplied user id';
  EXCEPTION
    WHEN undefined_function THEN NULL; -- expected: argument-less signature
    WHEN others THEN
      RAISE EXCEPTION 'ASSERTION (iii) FAILED: unexpected error % (%)', SQLSTATE, SQLERRM;
  END;
END $$;

-- (iv) pre-existing rows are untouchable: lifetime stays lifetime, a canceled
-- pro row stays canceled — tier, status, created_at, updated_at all unchanged.
RESET ROLE;
INSERT INTO subscriptions (user_id, tier, status)
VALUES ('user_lifetime', 'lifetime', 'active') ON CONFLICT DO NOTHING;
INSERT INTO subscriptions (user_id, tier, status)
VALUES ('user_canceled', 'pro', 'canceled') ON CONFLICT DO NOTHING;
CREATE TEMP TABLE prov_snap AS
  SELECT user_id, tier, status, created_at, updated_at
  FROM subscriptions WHERE user_id IN ('user_lifetime', 'user_canceled');

SET request.jwt.claims = '{"sub":"user_lifetime","role":"authenticated"}';
SET ROLE authenticated;
SELECT public.provision_subscription();
SET request.jwt.claims = '{"sub":"user_canceled","role":"authenticated"}';
SELECT public.provision_subscription();
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM prov_snap) <> 2 THEN
    RAISE EXCEPTION 'ASSERTION (iv) setup failed: snapshot rows missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM prov_snap s JOIN subscriptions t ON t.user_id = s.user_id
    WHERE t.tier IS DISTINCT FROM s.tier
       OR t.status IS DISTINCT FROM s.status
       OR t.created_at IS DISTINCT FROM s.created_at
       OR t.updated_at IS DISTINCT FROM s.updated_at
  ) THEN
    RAISE EXCEPTION 'ASSERTION (iv) FAILED: pre-existing subscription row was mutated by the RPC';
  END IF;
END $$;

-- (v) grant end-state.
DO $$ BEGIN
  IF NOT has_function_privilege('authenticated', 'public.provision_subscription()', 'EXECUTE') THEN
    RAISE EXCEPTION 'ASSERTION (v) FAILED: authenticated lacks EXECUTE';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.provision_subscription()', 'EXECUTE') THEN
    RAISE EXCEPTION 'ASSERTION (v) FAILED: service_role lacks EXECUTE';
  END IF;
  IF has_function_privilege('anon', 'public.provision_subscription()', 'EXECUTE') THEN
    RAISE EXCEPTION 'ASSERTION (v) FAILED: anon has EXECUTE';
  END IF;
  IF has_function_privilege('public', 'public.provision_subscription()', 'EXECUTE') THEN
    RAISE EXCEPTION 'ASSERTION (v) FAILED: PUBLIC has EXECUTE';
  END IF;
END $$;

-- (vi) RLS SELECT isolation intact: an authenticated session sees only its
-- own row even though others exist.
SET request.jwt.claims = '{"sub":"user_self","role":"authenticated"}';
SET ROLE authenticated;
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM subscriptions
  WHERE user_id IN ('user_self', 'user_lifetime', 'user_canceled', 'user_other');
  IF n <> 1 THEN
    RAISE EXCEPTION 'ASSERTION (vi) FAILED: authenticated sees % rows (RLS isolation broken)', n;
  END IF;
END $$;
RESET ROLE;

-- (iii-b) no row ever landed for the refused foreign user id.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM subscriptions WHERE user_id = 'user_other') THEN
    RAISE EXCEPTION 'ASSERTION (iii-b) FAILED: a row exists for the foreign user id';
  END IF;
END $$;
SQL
echo "OK: assertions (i)-(vi) passed"

# ── 5. (vii) race safety: concurrent first sign-ins → exactly one row ───────
RACE_LOG="$(mktemp)"
race_call() {
  psqlq -d "$VERIFY_DB" \
    -c "SET request.jwt.claims = '{\"sub\":\"user_race\",\"role\":\"authenticated\"}'; SET ROLE authenticated; SELECT public.provision_subscription();"
}
race_call > "$RACE_LOG.1" 2>&1 & p1=$!
race_call > "$RACE_LOG.2" 2>&1 & p2=$!
if ! wait "$p1"; then
  echo "FAIL: concurrent provisioning call 1 errored"; cat "$RACE_LOG.1"; exit 1
fi
if ! wait "$p2"; then
  echo "FAIL: concurrent provisioning call 2 errored"; cat "$RACE_LOG.2"; exit 1
fi
psqlq -d "$VERIFY_DB" <<'SQL'
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM subscriptions WHERE user_id = 'user_race';
  IF n <> 1 THEN
    RAISE EXCEPTION 'ASSERTION (vii) FAILED: % rows after concurrent first sign-ins', n;
  END IF;
END $$;
SQL
echo "OK: assertion (vii) passed — concurrent sign-ins converged to one row"

rm -f "$FAILED_FILE" "$RACE_LOG" "$RACE_LOG.1" "$RACE_LOG.2"
echo "PROVISIONING VERIFY: ALL CHECKS PASSED"
