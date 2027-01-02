"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { useAuth } from "@/components/providers/auth-provider";
import { noteService } from "@/lib/services/note.service";
import { projectService } from "@/lib/services/project.service";
import { resourceService } from "@/lib/services/resource.service";
import { taskService } from "@/lib/services/task.service";

const SESSION_FLAG = "inbox-backfill:v3";
const MUTATION_DEBOUNCE_MS = 800;

const ENTITY_QUERY_KEYS = ["tasks", "projects", "notes", "resources", "goals", "areas", "topics", "contacts"] as const;

interface InboxBackfillProviderProps {
  children: React.ReactNode;
}

/**
 * Global trigger for the inbox backfill sweep.
 *
 * - On mount, runs the four `backfillStaleStatuses` services once per
 *   session (sessionStorage flag). Catches rows whose stored status
 *   doesn't match the value derived from their current context, across
 *   every entity type the user has data for.
 * - On every successful React Query mutation, schedules a debounced
 *   re-run. This covers create / update / delete of areas, goals,
 *   projects, tasks, notes, resources, topics, and contacts — anything
 *   that can shift a row's context. The debounce coalesces bursts of
 *   mutations (e.g. a single user action that writes 3+ rows) into
 *   one backfill pass.
 *
 * Both passes are best-effort. A failure releases the session flag so
 * a future page load retries.
 */
export function InboxBackfillProvider({ children }: InboxBackfillProviderProps) {
  const { user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!userId) return;
    const uid = userId;
    const flag = SESSION_FLAG + ":" + uid;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let phase: "idle" | "running" | "queued" | "disposed" = "idle";

    async function run() {
      if (phase === "disposed") return;
      if (phase !== "idle") {
        phase = "queued";
        return;
      }
      phase = "running";
      const results = await Promise.allSettled([
        taskService.backfillStaleStatuses(uid),
        projectService.backfillStaleStatuses(uid),
        noteService.backfillStaleStatuses(uid),
        resourceService.backfillStaleStatuses(uid),
      ]);
      finish(results);
    }

    function finish(results: PromiseSettledResult<number>[]) {
      if (phase === "disposed") return;
      // A failed service may have committed an earlier batch.
      const failed = results.some(r => r.status === "rejected");
      if (failed || results.some(r => r.status === "fulfilled" && r.value > 0)) {
        for (const key of ENTITY_QUERY_KEYS) {
          void queryClient.invalidateQueries({ queryKey: [key] });
        }
      }
      try {
        if (failed) window.sessionStorage.removeItem(flag);
        else window.sessionStorage.setItem(flag, "1");
      } catch {
        // A blocked cache must not prevent the queued pass.
      }

      const queued = phase === "queued";
      phase = "idle";
      if (queued) void run();
    }

    let cached = false;
    try {
      cached = !!window.sessionStorage.getItem(flag);
    } catch {
      // Storage is optional. Run on each mount if it is unavailable.
    }
    if (!cached) void run();
    const unsubscribe = queryClient.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      if (phase === "queued") return;
      clearTimeout(timer);
      timer = setTimeout(run, MUTATION_DEBOUNCE_MS);
    });
    return () => {
      phase = "disposed";
      unsubscribe();
      clearTimeout(timer);
    };
  }, [userId, queryClient]);

  return <>{children}</>;
}
