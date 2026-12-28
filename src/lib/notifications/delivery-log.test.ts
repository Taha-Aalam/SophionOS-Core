import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createDefaultBriefDispatchDeps, runBriefDispatch } from "./dispatch";

const due = { morning_briefing_enabled: true, morning_briefing_hour: 0 };
const candidate = (userId: string, timezone = "UTC", prefs = due) => ({ userId, timezone, prefs });

function makeDeps(candidates: ReturnType<typeof candidate>[], fetch: typeof globalThis.fetch) {
  const client = createClient("http://localhost", "fixture", { global: { fetch } });
  return {
    ...createDefaultBriefDispatchDeps(client),
    listNotificationCandidates: async () => candidates,
    now: new Date("2026-07-23T22:05:00Z"),
    resolveEmail: vi.fn(async (userId: string) => userId + "@example.test"),
    loadToday: async () => ({
      greeting: "", tasksTodayCount: 0, todayTasks: [], activeGoals: [], recentActivity: [],
      stats: { completedThisWeek: 0, activeGoalsCount: 0, overdueCount: 0 },
    }),
    narrate: undefined,
    sendEmail: vi.fn(async () => ({ id: "test" })),
    recordDelivery: vi.fn(async () => {}),
  };
}

describe("brief delivery lookahead", () => {
  it("only skips exact matches and live-checks missing rows before sending", async () => {
    const reads: URLSearchParams[] = [];
    const both = { ...due, evening_review_enabled: true, evening_review_hour: 18 };
    const deps = makeDeps([
      candidate("a"), candidate("b", "UTC", both), candidate("c", "Asia/Tokyo"),
      candidate("d"), candidate("e"),
    ], async (request) => {
      const q = new URL(String(request)).searchParams;
      reads.push(q);
      if (q.get("user_id")!.startsWith("in.")) {
        // c has a delivery yesterday but not today. d's delivery arrives
        // after the batch read. b's evening review hasn't been sent.
        return Response.json(q.get("local_date") === "eq.2026-07-23"
          ? ["b", "c", "e"].map(user_id => ({ user_id, kind: "morning_briefing" }))
          : []);
      }
      return Response.json(["eq.a", "eq.d"].includes(q.get("user_id")!) ? [{ id: "found" }] : []);
    });

    expect(await runBriefDispatch(deps)).toEqual({
      candidates: 5, due: 6, sent: 2, skipped: 4, failed: 0, failures: [],
    });
    expect(deps.resolveEmail.mock.calls).toEqual([["b"], ["c"]]);
    expect(reads.map(q => q.get("user_id"))).toEqual([
      "eq.a", "in.(b,c,d,e)", "eq.b", "in.(c,d,e)", "eq.c", "eq.d",
    ]);
    expect(reads[2].get("kind")).toBe("eq.evening_review");
    expect(reads[3].get("local_date")).toBe("eq.2026-07-24");
    for (const q of reads) {
      expect(q.get("status")).toBe("in.(sent,skipped)");
      expect(q.get("channel")).toBe("eq.email");
    }
  });

  it("falls back to individual checks for an unavailable batch", async () => {
    const reads: (string | null)[] = [];
    const deps = makeDeps([candidate("a"), candidate("b"), candidate("c")], async request => {
      const id = new URL(String(request)).searchParams.get("user_id");
      reads.push(id);
      if (id?.startsWith("in.")) return Response.json({ message: "bad request" }, { status: 400 });
      return Response.json(id === "eq.c" ? [] : [{ id: "found" }]);
    });
    expect(await runBriefDispatch(deps)).toMatchObject({ skipped: 2, sent: 1, failed: 0 });
    expect(reads).toEqual(["eq.a", "in.(b,c)", "eq.b", "eq.c"]);
    expect(deps.resolveEmail.mock.calls).toEqual([["c"]]);
  });

  it("bounds queries and reads ahead only after a terminal hit", async () => {
    const candidates = Array.from({ length: 205 }, (_, i) => candidate(String(i)));
    const batches: number[] = [];
    const deps = makeDeps(candidates, async request => {
      const value = new URL(String(request)).searchParams.get("user_id")!;
      if (value === "eq.0") return Response.json([{ id: "found" }]);
      const ids = value.slice(4, -1).split(",");
      batches.push(ids.length);
      return Response.json(ids.map(user_id => ({ user_id, kind: "morning_briefing" })));
    });
    expect(await runBriefDispatch(deps)).toMatchObject({ skipped: 205, sent: 0, failed: 0 });
    expect(batches).toEqual([100, 100, 4]);

    // No hit on the next tick. Honor the send budget without any batch reads.
    deps.hasTerminalDelivery = async () => false;
    expect(await runBriefDispatch({ ...deps, maxSendsPerRun: 2 })).toMatchObject({ due: 2, sent: 2 });
    expect(batches).toHaveLength(3);
  });
});
