import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  clearTierCache,
  getTier,
  isPaidTier,
  requirePaidTier,
} from "@/lib/api/subscription";

/**
 * Tier-gate proof for the restored self-host provisioning RPC.
 *
 * The migration contract (20261129000000_restore_provision_subscription.sql)
 * feeds this gate: a fresh self-hosted account is provisioned Pro at first
 * sign-in, so requirePaidTier passes where it 403'd while the 2026-09-13
 * grant gate was applied standalone in Core. The gate itself is NOT deleted —
 * an unprovisioned account (provisioning has not run) must still get
 * 403 TIER_REQUIRED.
 *
 * subscription.ts accepts an injected Supabase client, so the REAL
 * getTier/requirePaidTier run here against a stub subscriptions store — the
 * fail-closed default and the tier/status matching logic are exercised
 * un-mocked.
 */

type Row = { tier: string; status: string } | null;

function makeDb(row: Row): SupabaseClient {
  const maybeSingle = vi.fn(async () => ({ data: row, error: null }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { from, select, eq, maybeSingle } as unknown as SupabaseClient;
}

describe("getTier / requirePaidTier against provisioned rows", () => {
  beforeEach(() => {
    clearTierCache();
  });

  it("a first-sign-in provisioned account (pro/active) passes the gate", async () => {
    const db = makeDb({ tier: "pro", status: "active" });
    await expect(
      getTier("user_provisioned", { supabase: db }),
    ).resolves.toBe("pro");
    await expect(
      requirePaidTier("user_provisioned", { supabase: db }),
    ).resolves.toBeUndefined();
    await expect(
      isPaidTier("user_provisioned", { supabase: db }),
    ).resolves.toBe(true);
  });

  it("an unprovisioned account (no subscriptions row) still gets 403 TIER_REQUIRED", async () => {
    const db = makeDb(null);
    await expect(
      getTier("user_unprovisioned", { supabase: db }),
    ).resolves.toBe("free");
    await expect(
      requirePaidTier("user_unprovisioned", { supabase: db }),
    ).rejects.toMatchObject({ statusCode: 403, code: "TIER_REQUIRED" });
  });

  it("a pre-existing lifetime row passes (the RPC must not touch it — and cannot)", async () => {
    const db = makeDb({ tier: "lifetime", status: "active" });
    await expect(
      requirePaidTier("user_lifetime", { supabase: db }),
    ).resolves.toBeUndefined();
  });

  it("a canceled pro row fails (provisioning must not and cannot resurrect it)", async () => {
    const db = makeDb({ tier: "pro", status: "canceled" });
    await expect(getTier("user_canceled", { supabase: db })).resolves.toBe(
      "free",
    );
    await expect(
      requirePaidTier("user_canceled", { supabase: db }),
    ).rejects.toMatchObject({ code: "TIER_REQUIRED" });
  });

  it("an unrecognized tier value fails closed", async () => {
    const db = makeDb({ tier: "enterprise", status: "active" });
    await expect(getTier("user_bad_tier", { supabase: db })).resolves.toBe(
      "free",
    );
  });
});

// ── Route-level: the two endpoints that 403'd for fresh self-host accounts ──
// Hoisted state (vi.mock factories run during import hoisting).
const { stubRow, generateApiKeyMock } = vi.hoisted(() => ({
  stubRow: { data: null as { tier: string; status: string } | null },
  generateApiKeyMock: vi.fn(),
}));

// Real subscription.ts against a stubbed service-role client.
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: stubRow.data, error: null }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/api/api-auth", () => ({
  requireAuth: () => Promise.resolve({ userId: "user_gate", type: "clerk" }),
  requireClerkSession: () =>
    Promise.resolve({ userId: "user_gate", type: "clerk" }),
  authorizeApiRequest: () =>
    Promise.resolve({ userId: "user_gate", type: "clerk" }),
  assertClerkSession: vi.fn(),
}));

vi.mock("@/lib/api/rate-limiter", () => ({
  rateLimit: vi.fn(async () => ({ success: true, limit: 100, remaining: 99 })),
  clearRateLimitState: vi.fn(),
  invalidateTierCache: vi.fn(),
}));

vi.mock("@/lib/privacy/account-deletion", () => ({
  assertNoScheduledAccountDeletion: vi.fn(async () => {}),
}));

vi.mock("@/lib/api/api-key-service", () => ({
  listApiKeys: vi.fn(async () => []),
  generateApiKey: generateApiKeyMock,
  revokeApiKey: vi.fn(),
  updateApiKey: vi.fn(),
  toPublicApiKeyRecord: (r: Record<string, unknown>) => r,
  revokeAllApiKeysForUser: vi.fn(),
}));

vi.mock("@/lib/api/ai-access-service", () => ({
  recordAuditEvent: vi.fn(async () => {}),
}));

import { GET as mcpHealth } from "@/app/api/v1/mcp/health/route";
import { POST as createApiKey } from "@/app/api/v1/user/api-keys/route";

function jsonPost(): NextRequest {
  return new NextRequest("http://localhost/api/v1/user/api-keys", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Claude", client_type: "mcp" }),
  });
}

describe("route tier wall fed by provisioning (mcp/health + api-keys)", () => {
  beforeEach(() => {
    clearTierCache();
    stubRow.data = null;
    generateApiKeyMock.mockReset();
    generateApiKeyMock.mockResolvedValue({
      key: "sop_raw_shown_once",
      record: {
        id: "k1",
        user_id: "user_gate",
        name: "Claude",
        key_prefix: "sop_TEST…xxxx",
        client_type: "mcp",
        client_name: "Claude",
        access_mode: "read_only",
        scopes: [],
        last_used_at: null,
        last_used_user_agent: null,
        expires_at: null,
        created_at: "2026-11-29T00:00:00Z",
        revoked_at: null,
        revoke_reason: null,
      },
    });
  });

  it("mcp/health returns ok for a first-sign-in provisioned account", async () => {
    stubRow.data = { tier: "pro", status: "active" };
    const res = await mcpHealth(
      new NextRequest("http://localhost/api/v1/mcp/health"),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      data: { ok: true, tier_ok: true },
    });
  });

  it("mcp/health still returns 403 TIER_REQUIRED while provisioning has not run", async () => {
    const res = await mcpHealth(
      new NextRequest("http://localhost/api/v1/mcp/health"),
    );
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "TIER_REQUIRED" },
    });
  });

  it("API-key creation succeeds for a provisioned account", async () => {
    stubRow.data = { tier: "pro", status: "active" };
    const res = await createApiKey(jsonPost());
    expect(res.status).toBe(201);
    expect(generateApiKeyMock).toHaveBeenCalledTimes(1);
    await expect(res.json()).resolves.toMatchObject({
      data: { key: "sop_raw_shown_once" },
    });
  });

  it("API-key creation succeeds for a pre-existing lifetime row (untouched by the RPC)", async () => {
    stubRow.data = { tier: "lifetime", status: "active" };
    const res = await createApiKey(jsonPost());
    expect(res.status).toBe(201);
  });

  it("API-key creation still 403s without a provisioned row — and never mints a key", async () => {
    const res = await createApiKey(jsonPost());
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "TIER_REQUIRED" },
    });
    expect(generateApiKeyMock).not.toHaveBeenCalled();
  });
});
