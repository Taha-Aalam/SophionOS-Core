-- Restore self-host Pro provisioning at sign-in — supersede the 2026-09-13
-- RPC gate FOR CORE.
--
-- WHY (owner decision): SophionOS Core is the permanently-free self-hosted
-- edition. There is no billing in this tree and a paywall in Core is
-- explicitly forbidden; provisioning a Pro subscription at first sign-in is
-- the intended Core design, established by
--   * 20260701000002_backfill_pro_subscriptions.sql  (launch posture: every
--     existing user is Pro) and
--   * 20260701000003_provision_subscription_rpc.sql  (sign-in provisioning
--     RPC for new accounts).
-- The app still calls this RPC on every sign-in (AuthProvider bootstrap →
-- onboarding.service.provisionSubscription).
--
-- 20260913000001_gate_provision_subscription.sql revoked EXECUTE from
-- PUBLIC/anon/authenticated and granted only service_role. That gate exists
-- for the sophionos-cloud monetisation context (billing webhook as sole
-- provisioner) and carries a binding sequencing requirement in its own
-- header: deploy it in the same release as the billing-enforcement flip that
-- makes 'free' the default tier. No such flip exists in Core, yet the gate
-- was applied standalone here — so every fresh self-hosted account fails
-- provisioning with a permission error, ends up with NO subscriptions row,
-- resolves to tier 'free', and the 403 TIER_REQUIRED wall blocks API-key
-- creation and MCP connectivity. This migration restores the intended
-- behaviour and its revocation is superseded FOR CORE; sophionos-cloud keeps
-- its own tree, gate, and billing provisioning — nothing here ports there.
--
-- Hardened function contract (all verified against the chain):
--   a) SELF-ONLY by construction: the signature stays argument-less; the
--      user id derives from auth.jwt()->>'sub' (the Clerk JWT subject after
--      20260618000001_clerk_rls_rewrite). No caller-supplied path can
--      provision a different user; empty-string subs are now rejected too.
--   b) INSERT-ONLY-IF-ABSENT: an existing subscriptions row is never
--      overwritten, re-dated, downgraded, or status-flipped from this path —
--      a lifetime, max, or billing-webhook-set row is untouchable here.
--   c) IDEMPOTENT + RACE-SAFE: ON CONFLICT (user_id) DO NOTHING against the
--      user_id UNIQUE constraint (20260624000001) — concurrent first
--      sign-ins cannot error or duplicate.
--   d) Provisioned values stay tier='pro', status='active'.
--
-- Grant end-state (explicit, regardless of chain history): EXECUTE for
-- authenticated (sign-in provisioning) and service_role (billing webhook
-- path, unchanged); anon and PUBLIC stay revoked.

CREATE OR REPLACE FUNCTION public.provision_subscription()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id text := (SELECT auth.jwt() ->> 'sub');
BEGIN
  -- SELF-ONLY: no argument exists to provision anyone else. Guard both the
  -- missing-sub and empty-sub cases (an empty-string sub would otherwise
  -- mint a rows-less-value account row keyed on '').
  IF v_user_id IS NULL OR v_user_id = '' THEN
    RAISE EXCEPTION 'provision_subscription: no authenticated user';
  END IF;

  -- INSERT-ONLY-IF-ABSENT + race-safe: first writer wins, everyone else is a
  -- no-op success. This path never UPDATEs — existing tiers/statuses
  -- (lifetime, max, webhook-set, canceled) are left exactly as they are.
  INSERT INTO subscriptions (user_id, tier, status)
  VALUES (v_user_id, 'pro', 'active')
  ON CONFLICT (user_id) DO NOTHING;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.provision_subscription() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.provision_subscription() FROM anon;
GRANT EXECUTE ON FUNCTION public.provision_subscription() TO authenticated;
GRANT EXECUTE ON FUNCTION public.provision_subscription() TO service_role;
