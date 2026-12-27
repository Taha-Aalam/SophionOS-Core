import type { SupabaseClient } from "@supabase/supabase-js";
import type { TodayData } from "@/lib/services/dashboard.service";
import { dashboardService } from "@/lib/services/dashboard.service";
import { composeBriefEmail, type ComposedEmail } from "./compose-brief";
import {
  hasTerminalDelivery as hasTerminalDeliveryDb,
  recordDelivery as recordDeliveryDb,
} from "./delivery-log";
import { sendBriefEmail } from "./email";
import { narrateBrief, type NarrationOutcome } from "./narrate";
import { kindsDueForUser, type NotificationPrefs, type ZonedClock } from "./schedule";
import { resolveUserEmail } from "./resolve-email";
import type { BriefKind, DeliveryStatus } from "./types";

const MAX_SENDS_PER_RUN = 50;
// The cron route runs with maxDuration = 60s; narration must stop early
// enough for the deterministic fallback to still send (narrate declines
// inside a 10s margin, so the effective budget here is 45s).
const RUN_BUDGET_MS = 45_000;

export interface BriefDispatchDeps {
  listNotificationCandidates: () => Promise<
    Array<{
      userId: string;
      prefs: NotificationPrefs;
      timezone: string;
    }>
  >;
  hasTerminalDelivery: (args: {
    userId: string;
    kind: BriefKind;
    localDate: string;
  }) => Promise<boolean>;
  loadToday: (userId: string) => Promise<TodayData>;
  resolveEmail: (userId: string) => Promise<string | null>;
  sendEmail: (args: {
    to: string;
    mail: ComposedEmail;
  }) => Promise<{ id: string | null }>;
  recordDelivery: (args: {
    userId: string;
    kind: BriefKind;
    localDate: string;
    status: DeliveryStatus;
    error?: string | null;
    payload?: Record<string, unknown> | null;
  }) => Promise<void>;
  /** Optional AI narration; null/error degrades to the deterministic brief. */
  narrate?: (input: {
    userId: string;
    kind: BriefKind;
    today: TodayData;
    localDate: string;
  }) => Promise<NarrationOutcome | null>;
  appUrl: string;
  now?: Date;
  maxSendsPerRun?: number;
}

export interface BriefDispatchResult {
  candidates: number;
  due: number;
  sent: number;
  skipped: number;
  failed: number;
  /** Candidate user ids whose processing failed (loop-isolation outcomes). */
  failures: string[];
}

export async function runBriefDispatch(
  deps: BriefDispatchDeps,
): Promise<BriefDispatchResult> {
  const now = deps.now ?? new Date();
  // Every candidate in this tick shares the same instant. Never reuse across ticks.
  const clocks = new Map<string, ZonedClock>();
  const maxSends = deps.maxSendsPerRun ?? MAX_SENDS_PER_RUN;
  const result: BriefDispatchResult = {
    candidates: 0,
    due: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    failures: [],
  };

  const candidates = await deps.listNotificationCandidates();
  result.candidates = candidates.length;

  let sendAttempts = 0;

  for (const candidate of candidates) {
    if (sendAttempts >= maxSends) break;

    // Per-candidate isolation: one stale candidate (bad prefs shape, DB
    // hiccup on its dedupe/email lookups) must not abort the whole run and
    // 500 the endpoint for every other user. The catch records the failure
    // and moves on; the response reports per-candidate outcomes.
    try {
      const dueList = kindsDueForUser(
        { prefs: candidate.prefs, timezone: candidate.timezone, now },
        clocks,
      );

      for (const due of dueList) {
        if (sendAttempts >= maxSends) break;
        result.due += 1;

        let already: boolean;
        try {
          already = await deps.hasTerminalDelivery({
            userId: candidate.userId,
            kind: due.kind,
            localDate: due.localDate,
          });
        } catch (err) {
          console.error(
            `[briefs] dedupe check failed for candidate ${candidate.userId}`,
            err,
          );
          result.failed += 1;
          result.failures.push(candidate.userId);
          continue;
        }
        if (already) {
          result.skipped += 1;
          continue;
        }

        // Audit F6: a send attempt counts only when a recipient exists and the
        // send is imminent — non-sendable outcomes (no email, lookup failure)
        // must not consume the shared per-run budget, or persistent burners
        // starve sendable tenants ahead of them in the stream.
        let email: string | null | undefined;
        try {
          email = await deps.resolveEmail(candidate.userId);
        } catch (err) {
          console.error(
            `[briefs] email lookup failed for candidate ${candidate.userId}`,
            err,
          );
          await bestEffortRecordDelivery(deps, candidate.userId, due.kind, due.localDate, {
            status: "failed",
            error: "email_lookup_failed",
          });
          result.failed += 1;
          result.failures.push(candidate.userId);
          continue;
        }
        if (!email) {
          await bestEffortRecordDelivery(deps, candidate.userId, due.kind, due.localDate, {
            status: "skipped",
            error: "no_email",
          });
          result.skipped += 1;
          continue;
        }

        sendAttempts += 1;

        try {
          const today = await deps.loadToday(candidate.userId);

          // Narration is additive: null or a throw must never block the send.
          let narration: NarrationOutcome | null = null;
          let fallbackReason: string | undefined;
          if (deps.narrate) {
            try {
              narration = await deps.narrate({
                userId: candidate.userId,
                kind: due.kind,
                today,
                localDate: due.localDate,
              });
              if (!narration) fallbackReason = "narration_unavailable";
            } catch (err) {
              fallbackReason = "narration_error";
              console.error(
                `[briefs] narration threw for candidate ${candidate.userId}`,
                err,
              );
            }
          }

          const mail = composeBriefEmail({
            kind: due.kind,
            today,
            appUrl: deps.appUrl,
            localDate: due.localDate,
            narration,
          });
          const sendResult = await deps.sendEmail({ to: email, mail });
          await bestEffortRecordDelivery(deps, candidate.userId, due.kind, due.localDate, {
            status: "sent",
            payload: {
              resend_id: sendResult.id,
              configured_time: due.configuredTime,
              narrated: Boolean(narration),
              narration_provider: narration?.provider ?? null,
              fallback_reason: fallbackReason ?? null,
            },
          });
          result.sent += 1;
        } catch (err) {
          const message = err instanceof Error ? err.message : "send_failed";
          await bestEffortRecordDelivery(deps, candidate.userId, due.kind, due.localDate, {
            status: "failed",
            error: message,
          });
          result.failed += 1;
          result.failures.push(candidate.userId);
        }
      }
    } catch (err) {
      console.error(
        `[briefs] candidate processing failed for ${candidate.userId}`,
        err,
      );
      result.failed += 1;
      result.failures.push(candidate.userId);
    }
  }

  return result;
}

/** Records a delivery outcome; a failing write must not abort the run. */
async function bestEffortRecordDelivery(
  deps: BriefDispatchDeps,
  userId: string,
  kind: BriefKind,
  localDate: string,
  args: {
    status: DeliveryStatus;
    error?: string | null;
    payload?: Record<string, unknown> | null;
  },
): Promise<void> {
  try {
    await deps.recordDelivery({
      userId,
      kind,
      localDate,
      ...args,
    });
  } catch (err) {
    console.error(`[briefs] delivery record failed for ${userId}`, err);
  }
}

function parsePrefs(value: unknown): NotificationPrefs | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as NotificationPrefs;
}

type BriefCandidate = { userId: string; prefs: NotificationPrefs; timezone: string };

export async function listNotificationCandidates(
  supabase: SupabaseClient,
): Promise<BriefCandidate[]> {
  const candidates: BriefCandidate[] = [];
  let cursor: string | undefined;
  // Continue until empty even if PostgREST caps the response below our limit.
  // Advance past malformed preferences too, so a bad row cannot stall a run.
  for (;;) {
    const query = supabase
      .from("brief_candidates")
      .select("user_id,prefs,timezone")
      .order("user_id")
      .limit(500);
    if (cursor !== undefined) query.gt("user_id", cursor);
    const { data, error } = await query;
    if (error) throw error;
    if (!data?.length) return candidates;

    for (const row of data) {
      cursor = row.user_id;
      const prefs = parsePrefs(row.prefs);
      if (!row.user_id || !prefs) continue;
      const timezone = typeof row.timezone === "string" ? row.timezone.trim() : "";
      candidates.push({ userId: row.user_id, prefs, timezone: timezone || "UTC" });
    }
  }
}

export function createDefaultBriefDispatchDeps(
  admin: SupabaseClient,
): BriefDispatchDeps {
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    "http://localhost:3000";
  const runDeadlineAt = Date.now() + RUN_BUDGET_MS;

  return {
    listNotificationCandidates: () => listNotificationCandidates(admin),
    hasTerminalDelivery: (args) => hasTerminalDeliveryDb(admin, args),
    loadToday: (userId) =>
      dashboardService.getToday(userId, { supabase: admin }),
    resolveEmail: resolveUserEmail,
    sendEmail: ({ to, mail }) => sendBriefEmail({ to, mail }),
    recordDelivery: (args) => recordDeliveryDb(admin, args),
    narrate: (input) =>
      narrateBrief({ ...input, deadlineAt: runDeadlineAt }, { supabase: admin }),
    appUrl,
  };
}
