"use client";

import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowRight, ChevronRight, Plus } from "lucide-react";

import { GreetingBar } from "@/components/dashboard/greeting-bar";
import { useAuth } from "@/components/providers/auth-provider";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { contentColumnGrid, sectionGap } from "@/components/ui/layout";
import { Skeleton } from "@/components/ui/skeleton";
import { useAreas } from "@/lib/hooks/use-areas";
import { useContacts } from "@/lib/hooks/use-contacts";
import { useGoals } from "@/lib/hooks/use-goals";
import { useNotes } from "@/lib/hooks/use-notes";
import { useProjects } from "@/lib/hooks/use-projects";
import { useResources } from "@/lib/hooks/use-resources";
import { useArchiveTask, usePermanentDeleteTask, useTasks } from "@/lib/hooks/use-tasks";
import { useTopics } from "@/lib/hooks/use-topics";
import { dashboardQueue } from "@/lib/analytics/dashboard-analytics";
import type { Task } from "@/lib/types/domain.types";
import { cn } from "@/lib/utils";
import { DashboardAnalyticsSection } from "./dashboard-analytics-section";

const TaskDialog = dynamic(
  () => import("@/components/entities/task-dialog").then((m) => m.TaskDialog),
  { ssr: false },
);

export function DashboardContent() {
  const { t } = useI18n();
  const { user } = useAuth();
  const areas = useAreas();
  const goals = useGoals({ status: "all" });
  const projects = useProjects({ status: "all" });
  const tasks = useTasks();
  const notes = useNotes({ includeArchived: true });
  const resources = useResources({ status: "all" });
  const topics = useTopics();
  const contacts = useContacts({ archive: false });
  const sources = { areas, goals, projects, tasks, notes, resources, topics, contacts };
  const missing = Object.entries(sources).flatMap(([key, query]) => query.isError && !query.data ? [key] : []);
  const failed = Object.values(sources).filter((query) => query.isError);

  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const archiveTask = useArchiveTask();
  const permanentDelete = usePermanentDeleteTask();

  const queue = dashboardQueue(tasks.data ?? []);

  return (
    <div className={cn("content-fade-in flex flex-col", contentColumnGrid, sectionGap)}>
      <GreetingBar userName={user?.name ?? undefined} />
      {failed.length > 0 && (
        <div role="alert" className="flex items-center gap-3 text-sm">
          {t("dashboard.error")}
          <Button variant="outline" size="sm" onClick={() => failed.forEach((q) => void q.refetch())}>
            {t("action.retry")}
          </Button>
        </div>
      )}
      {tasks.isError ? null : !tasks.data ? (
        <Skeleton className="min-h-28 w-full" />
      ) : (
        <section className="rounded-xl border bg-card px-4 shadow-soft">
          <div className="flex flex-wrap items-center justify-between gap-2 py-2">
            <h2 className="text-sm font-semibold">{t("nav.tasks")}</h2>
            <Link href="/my-day" className="inline-flex min-h-10 items-center gap-1 rounded text-sm font-medium text-primary hover:underline">
              {t("nav.myDay")} <ArrowRight aria-hidden className="size-4 rtl:rotate-180" />
            </Link>
          </div>
          {queue.length ? queue.map(({ task, overdue }) => (
            <button
              key={task.id}
              type="button"
              className="flex min-h-12 w-full items-center gap-3 border-t py-3 text-start text-sm hover:bg-muted/50 focus-visible:outline-ring"
              onClick={() => {
                setEditingTask(task);
                setTaskDialogOpen(true);
              }}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <span className="font-medium wrap-anywhere">{task.name}</span>
                <span className={cn("shrink-0 text-xs", overdue ? "text-analytics-risk" : "text-muted-foreground")}>
                  {overdue ? t("tasks.tabs.overdue") : t("myDayContent.dueToday")}
                </span>
              </span>
              <ChevronRight aria-hidden className="size-4 text-muted-foreground rtl:rotate-180" />
            </button>
          )) : (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t py-4">
              <p className="text-sm text-muted-foreground">{t("todayTasksList.nothingDueTodayEnjoyTheBreathingRoom")}</p>
              <Button onClick={() => setTaskDialogOpen(true)}>
                <Plus aria-hidden /> {t("action.newTask")}
              </Button>
            </div>
          )}
        </section>
      )}
      <DashboardAnalyticsSection
        areas={areas.data}
        goals={goals.data}
        projects={projects.data}
        tasks={tasks.data}
        notes={notes.data}
        resources={resources.data}
        topics={topics.data}
        contacts={contacts.data}
        failed={missing.length ? missing : undefined}
      />
      {taskDialogOpen && (
        <TaskDialog
          open={taskDialogOpen}
          onOpenChange={(open) => {
            setTaskDialogOpen(open);
            if (!open) setEditingTask(null);
          }}
          task={editingTask}
          onArchiveToggle={(task) => archiveTask.mutate(task.id)}
          onPermanentDelete={(id) => permanentDelete.mutate(id)}
        />
      )}
    </div>
  );
}
