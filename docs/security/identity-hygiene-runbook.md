# Owner runbook: identity hygiene (GoTrue signup + provision_subscription gate)

**Status: the migration is committed; the dashboard step and deploy
sequencing are owner-side.** Report recommendation 6, plan Task 8 — two
independent items.

## 1. Disable native GoTrue email signup (production Supabase dashboard)

GoTrue runs alongside Clerk on the production project and lets anyone mint
an authenticated JWT via email signup. RLS blocks those tokens from reading
data today, but the capability need not exist.

1. Supabase dashboard → **Authentication → Sign In / Providers** (or
   **Auth → Settings** on older layouts).
2. Disable **email signups** (disable open signup on the email provider;
   keep the provider itself enabled if Supabase Auth is still used for
   anything — the assessment found no production dependency).
3. Verify: attempt `auth.signUp` with a throwaway email against the
   production URL → must be rejected (signups not allowed).
4. Record the change date in the closure report.

This is a production dashboard change — **not executed by the code agent**.

## 2. Gate the `provision_subscription` RPC (migration committed)

`supabase/migrations/20260913000001_gate_provision_subscription.sql`
revokes `EXECUTE` from `PUBLIC`, `anon`, and `authenticated`, and grants it
to `service_role` so the billing webhook path keeps working. The real
function is argument-less (the user id derives from `auth.jwt()->>'sub'`),
which is why the plan's `provision_subscription(uuid)` sketch was adapted.

**Sequencing requirement (binding):** the migration must deploy in the same
release as the billing-enforcement flip that changes the default tier to
free — the header comment in the migration states this, and the closure
report repeats it. Applying it standalone breaks first-run provisioning for
flows that legitimately rely on the RPC today; leaving it out of the
billing-flip release reopens the self-provision path the flip is meant to
close.

> **SUPERSEDED FOR CORE (2026-11-29, PR fix/self-host-provisioning):** the
> gate was applied standalone in the Core tree — the billing-enforcement
> flip it was sequenced against never shipped in Core — so fresh self-hosted
> accounts got no subscriptions row and the 403 `TIER_REQUIRED` wall killed
> API-key creation and MCP connectivity. Core is the permanently free
> self-hosted edition (owner decision; never a paywall in Core), so
> `20261129000000_restore_provision_subscription.sql` restores
> authenticated EXECUTE and re-states the hardened contract: argument-less
> (self-only) provisioning, insert-only-if-absent (never overwrites an
> existing tier/status), idempotent and race-safe. The gate remains correct
> **for sophionos-cloud**, where billing is the sole provisioner. Section
> "Post-deploy verification" below applies to cloud; for Core the expected
> result of check 1 is the opposite (see the Core note under it).

**Post-deploy verification (owner, after both ship):**

1. Authenticated non-service call to `provision_subscription()` → must fail
   with a permission denied error.
2. Billing webhook path (service role) → still provisions.

**Core (self-hosted) verification (after
`20261129000000_restore_provision_subscription.sql` ships):**

1. Authenticated call → succeeds: a `tier='pro', status='active'` row exists
   for the caller; a repeat call and concurrent first sign-ins leave exactly
   one row (idempotent); a pre-existing lifetime/canceled row is untouched.
2. The RPC is argument-less: passing a user id is refused (no such
   signature) and no row is created for any foreign user id.
3. Proofs: `scripts/ci/verify-provisioning-rpc.sh` in the `migrations` CI
   job asserts all of the above on a fresh database, plus the unit tests in
   `tests/unit/subscription-tier-gate.test.ts`.

## Execution record (owner fills in)

| Item | Value |
| --- | --- |
| GoTrue signup disabled (date) | |
| Verification: signup rejected | |
| Billing flip shipped (date/PR) | |
| RPC gate migration deployed (date) | |
| Post-deploy verification results | |
