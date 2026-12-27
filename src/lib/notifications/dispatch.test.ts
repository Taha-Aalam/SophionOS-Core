import { describe, expect, it, vi } from "vitest";
import {
  listNotificationCandidates,
  runBriefDispatch,
  type BriefDispatchDeps,
} from "./dispatch";
import type { TodayData } from "@/lib/services/dashboard.service";
import type { NotificationPrefs } from "./types";

const sampleToday: TodayData = {
  greeting: "Hi",
  tasksTodayCount: 1,
  todayTasks: [
    {
      id: "t1",
      title: "Ship plan",
      description: null,
      dueDate: null,
      priority: "medium",
      status: "pending",
      isOverdue: false,
      projectId: null,
      projectName: null,
      areaId: null,
      areaName: null,
    },
  ],
  activeGoals: [],
  stats: { completedThisWeek: 0, activeGoalsCount: 0, overdueCount: 0 },
  recentActivity: [],
};

const prefs: NotificationPrefs = {
  morning_briefing_enabled: true,
  morning_briefing_hour: 8,
  evening_review_enabled: false,
  evening_review_hour: null,
  weekly_digest_day: null,
  email_enabled: true,
};

// 2026-07-23 08:05 UTC — morning window in UTC
const nowInWindow = new Date("2026-07-23T08:05:00.000Z");

function makeDeps(
  overrides: Partial<BriefDispatchDeps> = {},
): BriefDispatchDeps {
  return {
    listNotificationCandidates: vi.fn(async () => [
      { userId: "user_1", prefs, timezone: "UTC" },
    ]),
    hasTerminalDelivery: vi.fn(async () => false),
    loadToday: vi.fn(async () => sampleToday),
    resolveEmail: vi.fn(async () => "user@example.com"),
    sendEmail: vi.fn(async () => ({ id: "re_123" })),
    recordDelivery: vi.fn(async () => {}),
    appUrl: "https://app.example.com",
    now: nowInWindow,
    ...overrides,
  };
}

describe("runBriefDispatch", () => {
  it("converts each enabled zone once per tick and checks each user's own schedule", async () => {
    const deps = makeDeps({
      listNotificationCandidates: async () => [
        { userId: "a", timezone: "UTC", prefs },
        { userId: "b", timezone: "UTC", prefs: { ...prefs, morning_briefing_hour: 9 } },
        { userId: "c", timezone: "America/New_York", prefs },
        { userId: "d", timezone: "Invalid/Zone", prefs: { email_enabled: false } },
      ],
      hasTerminalDelivery: vi.fn(async () => true),
    });
    const format = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts");
    try {
      expect(await runBriefDispatch(deps)).toMatchObject({ due: 1, failed: 0 });
      expect(format).toHaveBeenCalledTimes(2);
      deps.now = new Date("2026-07-24T12:05:00Z");
      expect(await runBriefDispatch(deps)).toMatchObject({ due: 3, failed: 0 });
      expect(format).toHaveBeenCalledTimes(4);
      expect(vi.mocked(deps.hasTerminalDelivery).mock.calls.map(([a]) => [a.userId, a.localDate]))
        .toEqual([
          ["a", "2026-07-23"],
          ["a", "2026-07-24"],
          ["b", "2026-07-24"],
          ["c", "2026-07-24"],
        ]);
    } finally {
      format.mockRestore();
    }
  });

  it("sends once and records sent when due and no prior delivery", async () => {
    const deps = makeDeps();
    const result = await runBriefDispatch(deps);

    expect(result.candidates).toBe(1);
    expect(result.due).toBe(1);
    expect(result.sent).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
    expect(deps.sendEmail).toHaveBeenCalledTimes(1);
    expect(deps.recordDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_1",
        kind: "morning_briefing",
        localDate: "2026-07-23",
        status: "sent",
      }),
    );
    const sendArg = vi.mocked(deps.sendEmail).mock.calls[0]?.[0];
    expect(sendArg?.mail.text).toContain("Ship plan");
  });

  it("skips send when terminal delivery already exists", async () => {
    const deps = makeDeps({
      hasTerminalDelivery: vi.fn(async () => true),
    });
    const result = await runBriefDispatch(deps);

    expect(result.due).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.sent).toBe(0);
    expect(deps.sendEmail).not.toHaveBeenCalled();
    expect(deps.recordDelivery).not.toHaveBeenCalled();
  });

  it("records skipped when no recipient email", async () => {
    const deps = makeDeps({
      resolveEmail: vi.fn(async () => null),
    });
    const result = await runBriefDispatch(deps);

    expect(result.skipped).toBe(1);
    expect(result.sent).toBe(0);
    expect(deps.sendEmail).not.toHaveBeenCalled();
    expect(deps.recordDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "skipped",
        error: "no_email",
      }),
    );
  });

  it("records failed when send throws", async () => {
    const deps = makeDeps({
      sendEmail: vi.fn(async () => {
        throw new Error("resend_down");
      }),
    });
    const result = await runBriefDispatch(deps);

    expect(result.failed).toBe(1);
    expect(result.sent).toBe(0);
    expect(deps.recordDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        error: "resend_down",
      }),
    );
  });
});

describe("runBriefDispatch narration", () => {
  const narration = {
    text: "AI says hi",
    provider: "openrouter",
    model: "deepseek/deepseek-chat-v3-0324:free",
  };

  it("passes narration into the email and records the narrated payload", async () => {
    const narrate = vi.fn(async () => narration);
    const deps = makeDeps({ narrate });
    const result = await runBriefDispatch(deps);

    expect(result.sent).toBe(1);
    expect(narrate).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_1",
        kind: "morning_briefing",
        localDate: "2026-07-23",
      }),
    );
    const sendArg = vi.mocked(deps.sendEmail).mock.calls[0]?.[0];
    expect(sendArg?.mail.text).toContain("AI says hi");
    expect(deps.recordDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "sent",
        payload: expect.objectContaining({
          narrated: true,
          narration_provider: "openrouter",
        }),
      }),
    );
  });

  it("falls back to the deterministic brief when narrate returns null", async () => {
    const deps = makeDeps({ narrate: vi.fn(async () => null) });
    const result = await runBriefDispatch(deps);

    expect(result.sent).toBe(1);
    const sendArg = vi.mocked(deps.sendEmail).mock.calls[0]?.[0];
    expect(sendArg?.mail.text).toContain("Ship plan");
    expect(sendArg?.mail.text).not.toContain("AI summary");
    expect(deps.recordDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "sent",
        payload: expect.objectContaining({
          narrated: false,
          fallback_reason: "narration_unavailable",
        }),
      }),
    );
  });

  it("still sends the deterministic brief when narrate throws", async () => {
    const deps = makeDeps({
      narrate: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    const result = await runBriefDispatch(deps);

    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
    expect(deps.recordDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "sent",
        payload: expect.objectContaining({
          narrated: false,
          fallback_reason: "narration_error",
        }),
      }),
    );
  });
});

describe("brief candidate pages", () => {
  it("keeps paging through short and malformed pages and normalizes timezones", async () => {
    const gt = vi.fn();
    const pages = [
      [{ user_id: "a", prefs: {}, timezone: " Europe/Paris " }],
      [{ user_id: "b", prefs: [], timezone: null }],
      [{ user_id: "c", prefs: {}, timezone: 42 }],
      [],
    ];
    const from = vi.fn(() => ({
      select: () => ({ order: () => ({ limit: () => ({ gt, data: pages.shift() }) }) }),
    }));
    expect(await listNotificationCandidates({ from } as never)).toEqual([
      { userId: "a", prefs: {}, timezone: "Europe/Paris" },
      { userId: "c", prefs: {}, timezone: "UTC" },
    ]);
    expect(from).toHaveBeenCalledWith("brief_candidates");
    expect(gt.mock.calls).toEqual([["user_id", "a"], ["user_id", "b"], ["user_id", "c"]]);
  });
});
