/* eslint-disable @typescript-eslint/no-explicit-any --
   Legacy TOCTOU repro mocks: they simulate Supabase's loosely-typed query
   builder chain (thenable builders, conditional select()/eq() returns);
   typing the simulation faithfully would obscure the repro this test
   documents. */
import { describe, it, expect, vi, beforeEach } from "vitest";

let mockRow: any = null;
let deleteCalls: any[] = [];


vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createMockAdmin(),
}));

vi.mock("@/lib/api/ai-access-service", () => ({ setAiAccessSettings: vi.fn(async () => ({})) }));
vi.mock("@/lib/api/api-key-service", () => ({ revokeAllApiKeysForUser: vi.fn(async () => 0) }));
vi.mock("@/lib/audit/audit-service", () => ({ recordAuditEvent: vi.fn(async () => {}) }));

function createMockAdmin() {
  return {
    from(table: string) {
      return {
        delete: () => ({
          eq(col: string, val: string) {
            deleteCalls.push({ table, col, val });
            return Promise.resolve({ error: null });
          },
        }),
        update(patch: Record<string, unknown>) {
          const where: Record<string, unknown> = {};
          const apply = () => {
            const matches = Object.entries(where).every(([k, v]) => mockRow[k] === v);
            if (matches) Object.assign(mockRow, patch);
            return { count: matches ? 1 : 0, data: matches ? { ...mockRow } : null, error: null };
          };
          return {
            eq(col: string, val: string) { where[col] = val; return this; },
            match(filters: Record<string, unknown>) { Object.assign(where, filters); return this; },
            select() { return this; },
            maybeSingle: async () => apply(),
            then(resolve: (result: unknown) => void) { resolve(apply()); },
          };
        },
      };
    },
  };
}

import { finalizeAccountDeletion } from "@/lib/privacy/account-deletion";

beforeEach(() => {
  deleteCalls = [];
  mockRow = {
    id: "req-1",
    clerk_user_id: "user_victim",
    requested_at: "2026-07-01T00:00:00.000Z",
    scheduled_for: "2026-07-01T00:00:00.000Z",
    cancelled_at: null,
    completed_at: null,
    status: "scheduled",
    failure_code: null,
  };
});

describe("TOCTOU regression (claim-gated finalize)", () => {
  it.each([
    { id: "req-2" },
    { scheduled_for: "2099-01-01T00:00:00.000Z" },
  ])("cannot purge a replacement schedule (%o)", async (replacement) => {
    const due = { ...mockRow };
    Object.assign(mockRow, replacement);
    await expect(finalizeAccountDeletion("user_victim", due)).rejects.toThrow(/No scheduled/);
    expect(deleteCalls).toHaveLength(0);
    expect(mockRow.status).toBe("scheduled");
  });

  it("cancel vs finalize: finalize refuses to purge after cancel", async () => {
    mockRow.status = "cancelled";
    mockRow.cancelled_at = new Date().toISOString();
    // Pre-fix this purged and overwrote the cancelled row (documented in git
    // history). The claim update now matches only status="scheduled", so the
    // finalize must fail without purging.
    await expect(finalizeAccountDeletion("user_victim", mockRow)).rejects.toThrow(
      /No scheduled deletion request to finalize/,
    );
    expect(deleteCalls.length).toBe(0);
    expect(mockRow.status).toBe("cancelled");
  });

  it("double finalize: only the claim winner purges", async () => {
    mockRow.status = "scheduled";
    deleteCalls = [];
    // Both calls race for the status="processing" claim; only one may win.
    const results = await Promise.allSettled([
      finalizeAccountDeletion("user_victim", mockRow),
      finalizeAccountDeletion("user_victim", mockRow),
    ]);
    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(deleteCalls.length).toBeGreaterThan(0);
    expect(mockRow.status).toBe("completed");
  });
});
