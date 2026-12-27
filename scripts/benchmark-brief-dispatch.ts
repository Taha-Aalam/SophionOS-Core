// Run with pnpm exec tsx scripts/benchmark-brief-dispatch.ts.
// Exercises the real scheduler, dispatch loop, Supabase client and HTTP on
// loopback. The fixture stands in for PostgREST. No external calls or email.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";
import {
  createDefaultBriefDispatchDeps,
  runBriefDispatch,
} from "../src/lib/notifications/dispatch";

const zones = ["UTC", "America/New_York", "America/Los_Angeles", "Europe/London", "Asia/Kolkata"];
const kinds = ["morning_briefing", "evening_review", "weekly_digest"];
const date = "2026-07-23"; // Thursday
const cases = [
  { name: "before first slot", users: 1000, hour: 1, done: 0, due: 0 },
  { name: "fresh", users: 50, hour: 16, done: 0, due: 1 },
  { name: "catch-up", users: 250, hour: 16, done: 225, due: 1 },
  { name: "all terminal", users: 1000, hour: 21, done: 1000, due: 3 },
];

async function benchmark({ name, users, hour, done, due }: typeof cases[number]) {
  const candidates = Array.from({ length: users }, (_, i) => ({
    userId: "user_" + String(i).padStart(27, "0"),
    timezone: due === 1 ? zones[i % zones.length] : "UTC",
    prefs: {
      morning_briefing_enabled: true, morning_briefing_hour: 8,
      evening_review_enabled: true, evening_review_hour: 18,
      weekly_digest_day: 4, weekly_digest_hour: 9,
    },
  }));
  // Only morning briefings are configured on the mixed-zone cohorts.
  if (due === 1) {
    for (const { prefs } of candidates) {
      prefs.evening_review_enabled = false;
      prefs.weekly_digest_day = 0;
    }
  }
  const terminal = new Set(candidates.slice(0, done).map(c => c.userId));
  let reads = 0;
  const server = createServer((req, res) => {
    reads++;
    const q = new URL(req.url!, "http://localhost").searchParams;
    const ids = q.get("user_id")!;
    const keys = ids.startsWith("eq.") ? [ids.slice(3)] : ids.slice(4, -1).split(",");
    const data = keys.filter(id => terminal.has(id)).flatMap(user_id =>
      kinds.slice(0, due)
        .filter(kind => !q.has("kind") || q.get("kind") === "eq." + kind)
        .map(kind => q.get("select") === "id" ? { id: "123" } : { user_id, kind, local_date: date }));
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(data));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    const client = createClient("http://127.0.0.1:" + address.port, "fixture");
    const timings: number[] = [];
    for (let i = 0; i <= 5; i++) {
      reads = 0;
      const deps = createDefaultBriefDispatchDeps(client);
      const start = performance.now();
      const result = await runBriefDispatch({
        ...deps,
        now: new Date(Date.UTC(2026, 6, 23, hour, 5)),
        listNotificationCandidates: async () => candidates,
        resolveEmail: async id => id + "@example.test",
        sendEmail: async () => ({ id: "test" }),
        recordDelivery: async () => {},
        narrate: undefined,
        loadToday: async () => ({
          greeting: "", tasksTodayCount: 0, todayTasks: [], activeGoals: [], recentActivity: [],
          stats: { completedThisWeek: 0, activeGoalsCount: 0, overdueCount: 0 },
        }),
      });
      if (i > 0) timings.push(performance.now() - start);
      assert.deepEqual(result, {
        candidates: users, due: users * due, sent: (users - done) * due,
        skipped: done * due, failed: 0, failures: [],
      });
    }
    timings.sort((a, b) => a - b);
    console.log({ name, users, reads, medianMs: timings[2].toFixed(2), maxMs: timings[4].toFixed(2) });
  } finally {
    server.close();
  }
}

async function main() {
  for (const scenario of cases) await benchmark(scenario);
}

void main();
