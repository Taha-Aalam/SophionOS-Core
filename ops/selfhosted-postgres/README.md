# selfhosted-postgres — the RLS-matrix stack (Core)

A minimal, throwaway copy of the self-hosted data-plane: **Postgres (with the
repo's real migrations and real RLS policies) + PostgREST + the Clerk-JWT
gateway**. Nothing else — no app, no traefik, no storage. It exists so the
security-nightly workflow can run the dual-user RLS matrix
(`scripts/security/rls-matrix.ts`) fully self-contained inside a GitHub
runner: the job mints the stack's own keys, builds this stack, runs the
matrix against it, and tears it down (`compose down -v`) — pass or fail.
There are no `RLS_MATRIX_*` secrets and no external environment anywhere in
that job.

**Provenance.** Every file here except the two below is a byte-identical port
from the private sophionos-cloud repo (`ops/selfhosted-postgres/`), where the
same components run the nightly matrix on the owner's VPS against a scratch
stack:

- `initdb/10-roles.sh`, `20-extensions.sql`, `30-schemas.sql`, `40-grants.sql`
  — the Supabase data-plane shim on plain postgres:16-alpine (roles, schemas,
  `auth.jwt()/auth.uid()/auth.role()`, storage tables, grants).
- `migrate/migrate.sh` — applies `supabase/migrations/*.sql` in order into
  `supabase_migrations.schema_migrations` (pg_cron/pg_net warn-skip, same
  allowlist as CI).
- `gateway/` — the PostgREST JWT gateway (Clerk RS256 in, HS256 out;
  service_role HS256 forwarded verbatim) plus its node:test suite.

The two originals (not ports) are:

- `compose.yaml` + `rest-direct/nginx.conf` — trimmed from the cloud stack's
  compose to the services the matrix needs, with two CI-only deltas marked
  inline: a host-only nginx strip-proxy (`rest-direct`, standing in for
  traefik's PathPrefix routing, because supabase-js's fixed
  `<base>/rest/v1/...` request shape must reach bare PostgREST directly —
  the gateway refuses an HS256 authenticated token by design and PostgREST
  v12.2.3 cannot mount a path prefix), and the two 127.0.0.1 port publishes
  the host-run matrix needs. PostgREST stays bare and unpublished, and the
  gateway's config shape is identical to the full stack's.
- `scratch-anon-fixture.sql` — the issue-197 fixture grant (see that file).

## Run it by hand

```sh
cd ops/selfhosted-postgres
# Key ceremony — one HS256 secret, two JWTs minted with it (the same recipe
# the workflow runs; openssl does the HMAC so nothing else holds the values):
PGRST_JWT_SECRET="$(openssl rand -base64 48)"
export PGRST_JWT_SECRET
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
mint() { # $1 = role, $2 = ttl seconds
  local now header body
  now="$(date +%s)"
  header="$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)"
  body="$(printf '{"role":"%s","iss":"supabase","iat":%d,"exp":%d}' \
    "$1" "$now" "$((now + $2))" | b64url)"
  printf '%s.%s.%s' "$header" "$body" \
    "$(printf '%s.%s' "$header" "$body" \
      | openssl dgst -sha256 -hmac "$PGRST_JWT_SECRET" -binary | b64url)"
}
cat > .env <<ENV
POSTGRES_USER=sop_user
POSTGRES_PASSWORD=$(openssl rand -hex 16)
POSTGRES_DB=sophionos
POSTGRES_INITDB_ARGS=--data-checksums
PGRST_JWT_SECRET=${PGRST_JWT_SECRET}
PGRST_DB_MAX_ROWS=1000
CLERK_JWKS_URL=https://clerk-smoke.invalid/.well-known/jwks.json
CLERK_ISSUER=https://clerk-smoke.invalid
CLERK_AUDIENCE=
ENV
chmod 600 .env
docker compose -f compose.yaml up -d --build
docker compose -f compose.yaml exec -T db psql -U sop_user -d sophionos \
  -v ON_ERROR_STOP=1 -f - < scratch-anon-fixture.sql   # throwaway DBs ONLY
```

Then, from the repo root, with the anon/service_role tokens from the same
ceremony (`RLS_MATRIX_JWT_SECRET=$PGRST_JWT_SECRET`,
`RLS_MATRIX_SUPABASE_URL=http://127.0.0.1:3001`,
`RLS_MATRIX_POSTGREST_URL=http://127.0.0.1:3000`):

```sh
pnpm exec tsx scripts/security/rls-matrix.ts
```

Teardown:

```sh
cd ops/selfhosted-postgres && docker compose -f compose.yaml down -v --remove-orphans
```

## Why there is no GoTrue

There deliberately is none anywhere in the self-hosted stack — Clerk is the
identity provider and the gateway sidecar is the only bridge. The matrix
script therefore provisions its synthetic users as HS256 JWTs minted from
`PGRST_JWT_SECRET` with deterministic UUID subs (the policies key on
`auth.jwt()->>'sub'`), speaking to PostgREST directly for user/anon calls and
through the gateway for service_role calls — the design cloud PRs #194/#196
landed and the Core matrix now mirrors.
