// pnpm exec tsx scripts/benchmark-brief-schedule.ts
// Keep the full dispatch loop, but answer duplicate checks in memory to isolate
// scheduling. No database, external provider or send is involved.
import assert from "node:assert/strict";
import { runBriefDispatch } from "../src/lib/notifications/dispatch";
import { kindsDueForUser } from "../src/lib/notifications/schedule";

const zones = [
  "UTC", "America/New_York", "Europe/London", "Asia/Kolkata",
  "Asia/Tokyo", "America/Los_Angeles", "Pacific/Auckland", "Australia/Sydney",
];
const now = new Date("2026-07-23T12:05:00Z");

async function benchmark(users: number, timezones: string[]) {
  const candidates = Array.from({ length: users }, (_, i) => ({
    userId: String(i),
    timezone: timezones[i % timezones.length],
    prefs: {
      morning_briefing_enabled: true, morning_briefing_hour: 8,
      evening_review_enabled: true, evening_review_hour: 18,
      weekly_digest_day: 4, weekly_digest_hour: 9,
      email_enabled: i % 10 !== 0,
    },
  }));
  const expected = candidates.flatMap(candidate => kindsDueForUser({ ...candidate, now }));
  const unexpected = async (): Promise<never> => { throw new Error("Unexpected send path"); };
  const timings: number[] = [];
  for (let i = 0; i <= 9; i++) {
    const start = performance.now();
    const result = await runBriefDispatch({
      now,
      maxSendsPerRun: 50,
      appUrl: "http://localhost",
      listNotificationCandidates: async () => candidates,
      hasTerminalDelivery: async () => true,
      resolveEmail: unexpected, loadToday: unexpected,
      sendEmail: unexpected, recordDelivery: unexpected,
    });
    if (i > 0) timings.push(performance.now() - start);
    assert.deepEqual(result, {
      candidates: users, due: expected.length, sent: 0, skipped: expected.length,
      failed: 0, failures: [],
    });
  }
  timings.sort((a, b) => a - b);
  console.log({ users, zones: timezones.length, medianMs: timings[4].toFixed(3), maxMs: timings[8].toFixed(3) });
}

async function main() {
  await benchmark(250, zones);
  await benchmark(1000, ["UTC"]);
  const distinct = Intl.supportedValuesOf("timeZone");
  await benchmark(distinct.length, distinct);
}

void main();
