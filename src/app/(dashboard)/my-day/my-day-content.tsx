"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import React, { useCallback, useMemo, useState } from "react";
import {
  CheckSquare,
  Plus,
  Star,
  Sun,
} from "lucide-react";

import { TaskDialog } from "@/components/entities/task-dialog";
import { TaskList } from "@/components/entities/task-list";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/views/empty-state";
import { ErrorState } from "@/components/views/error-state";
import { formatDateHuman } from "@/lib/format";
import { useAreas } from "@/lib/hooks/use-areas";
import { useGoals } from "@/lib/hooks/use-goals";
import { useMyDayTasks } from "@/lib/hooks/use-my-day";
import { contentColumnGrid, sectionGap } from "@/components/ui/layout";
import { cn } from "@/lib/utils";
import { useProjects } from "@/lib/hooks/use-projects";
import {
  useArchiveTask,
  useCompleteTask,
  useFocusTask,
  usePermanentDeleteTask,
  useRestoreTask,
  useUpdateTask,
  useUncompleteTask,
} from "@/lib/hooks/use-tasks";
import type { Task } from "@/lib/types/domain.types";
import {
  getTaskLinkedAreaIds,
  getTaskLinkedAreaNames,
  getTaskLinkedAreaIcons,
  getTaskLinkedGoalNames,
  getTaskLinkedProjectIds,
  getTaskLinkedProjectNames,
} from "@/lib/utils/tasks";

import { SectionHeader } from "@/components/dashboard/section-header";

function TaskRowSkeleton() {
  return (
    <div className="flex items-center gap-3 border-b border-border/40 px-4 py-2.5">
      <Skeleton className="size-4 rounded" />
      <Skeleton className="h-4 flex-1" />
      <Skeleton className="h-4 w-16" />
    </div>
  );
}

interface AvailableTaskRowProps {
  task: Task;
  areaName?: string | null;
  projectName?: string | null;
  onAddToDay: () => void;
}

function AvailableTaskRow({ task, areaName, projectName, onAddToDay }: AvailableTaskRowProps) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3 border-b border-border/40 px-4 py-2 last:border-0">
      <span className="min-w-0 flex-1 truncate text-sm">{task.name}</span>
      <div className="flex shrink-0 items-center gap-2">
        {areaName && (
          <span className="hidden text-xs text-muted-foreground sm:block">{areaName}</span>
        )}
        {projectName && (
          <span className="hidden text-xs text-muted-foreground sm:block">{projectName}</span>
        )}
      </div>
      <Button
        size="sm"
        variant="ghost"
        className="h-7 shrink-0 gap-1 text-xs text-muted-foreground hover:text-foreground"
        onClick={onAddToDay}
        title={t("myDayContent.addToMyDayFocus")}
        aria-label={t("myDayContent.addToMyDayFocus2")}
      >
        <Plus className="size-3" />
        <Star className="size-3" />
      </Button>
    </div>
  );
}

export function MyDayContent() {
  const { t } = useI18n();
  const { data: myDay, isLoading: myDayLoading, isError: myDayError, refetch: refetchMyDay } = useMyDayTasks();
  const { available } = myDay;
  const [visibleCount, setVisibleCount] = useState(50);

  const { data: allAreas } = useAreas();
  const { data: allGoals } = useGoals({});
  const { data: allProjects } = useProjects({ status: "all" });

  const uncompleteTask = useUncompleteTask();
  const completeTask = useCompleteTask();
  const focusTask = useFocusTask();
  const updateTask = useUpdateTask();
  const archiveTask = useArchiveTask();
  const restoreTask = useRestoreTask();
  const permanentDelete = usePermanentDeleteTask();

  const [planOpen, setPlanOpen] = useState(false);
  const [availableSearch, setAvailableSearch] = useState("");
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  const areaMap = useMemo(
    () => new Map(allAreas?.map((area) => [area.id, area]) ?? []),
    [allAreas],
  );
  const areaNamesMap = useMemo(
    () => new Map(allAreas?.map((a) => [a.id, a.name]) ?? []),
    [allAreas],
  );
  const areaIconsMap = useMemo(
    () => new Map(allAreas?.map((a) => [a.id, a.icon ?? null]) ?? []),
    [allAreas],
  );
  const goalNamesMap = useMemo(
    () => new Map(allGoals?.map((g) => [g.id, g.name]) ?? []),
    [allGoals],
  );
  const projectMap = useMemo(
    () => new Map(allProjects?.map((project) => [project.id, project]) ?? []),
    [allProjects],
  );
  const projectNamesMap = useMemo(
    () => new Map(allProjects?.map((p) => [p.id, p.name]) ?? []),
    [allProjects],
  );

  const handleArchiveToggle = useCallback(
    (task: Task) => {
      if (task.is_archived) {
        restoreTask.mutate(task.id);
      } else {
        archiveTask.mutate(task.id);
      }
    },
    [archiveTask, restoreTask],
  );

  const handlePermanentDelete = useCallback(
    (id: string) => {
      permanentDelete.mutate(id);
    },
    [permanentDelete],
  );

  const handleEdit = (task: Task) => {
    setEditingTask(task);
    setIsDialogOpen(true);
  };

  const filteredAvailable = useMemo(() => {
    if (!availableSearch.trim()) return available;
    const q = availableSearch.toLowerCase();
    return available.filter((t) => t.name.toLowerCase().includes(q));
  }, [available, availableSearch]);

  const isLoading = myDayLoading;

  const todayCount = myDay.dueToday.length;
  const focusCount = myDay.focused.length;
  const totalMyDay = todayCount + focusCount;

  const today = formatDateHuman(new Date());

  if (myDayError) {
    return (
      <div className="flex flex-col items-center justify-center px-4 py-16">
        <ErrorState
          message="Failed to load My Day."
          onRetry={() => void refetchMyDay()}
        />
      </div>
    );
  }

  return (
    <div className={cn("content-fade-in reveal-stagger flex flex-col", contentColumnGrid, sectionGap)} aria-busy={isLoading}>
      {/* Header */}
      <div className="border-b border-border/50 py-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Sun className="size-6 text-muted-foreground" />
            <div>
              <h1 className="text-2xl font-bold tracking-tight font-heading">{t("nav.myDay")}</h1>
              <p className="text-sm text-muted-foreground">{today}</p>
            </div>
          </div>
          <Button
            variant={planOpen ? "default" : "outline"}
            size="sm"
            onClick={() => setPlanOpen((v) => !v)}
            className="gap-1.5"
          >
            <Plus className="size-3.5" />
            {t("myDayContent.planMyDay")}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-4 sm:gap-8">
        {isLoading ? (
          <>
            {/* Due Today section skeleton */}
            <section>
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="mt-1.5 h-full min-h-[2.5rem] w-px shrink-0 rounded-full bg-amber-500" />
                  <div>
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-6 w-28" />
                      <Skeleton className="h-4 w-16" />
                    </div>
                    <Skeleton className="mt-1 h-4 w-40" />
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-col gap-1">
                {Array.from({ length: 3 }).map((_, i) => (
                  <TaskRowSkeleton key={i} />
                ))}
              </div>
            </section>
            {/* Focus section skeleton */}
            <section>
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="mt-1.5 h-full min-h-[2.5rem] w-px shrink-0 rounded-full bg-yellow-500" />
                  <div>
                    <div className="flex items-center gap-2">
                      <Skeleton className="h-6 w-20" />
                      <Skeleton className="h-4 w-16" />
                    </div>
                    <Skeleton className="mt-1 h-4 w-44" />
                  </div>
                </div>
              </div>
              <div className="mt-4 flex flex-col gap-1">
                {Array.from({ length: 2 }).map((_, i) => (
                  <TaskRowSkeleton key={i} />
                ))}
              </div>
            </section>
          </>
        ) : totalMyDay === 0 && !planOpen ? (
          <EmptyState
            icon={Sun}
            title={t("myDayContent.yourDayIsClear")}
            description={t("myDayContent.noTasksDueTodayAndNothingInFocusUsePlanMyD")}
            actionLabel="Plan My Day"
            onAction={() => setPlanOpen(true)}
          />
        ) : (
          <>
            {/* Due Today */}
            {(todayCount > 0 || !planOpen) && (
              <section>
                <SectionHeader
                  accentClass="bg-green-500"
                  title={t("myDayContent.dueToday")}
                  totalCount={todayCount}
                  description={t("myDayContent.tasksDueToday")}
                />
                {todayCount === 0 ? (
                  <p className="mt-4 px-1 text-sm text-muted-foreground">
                    {t("myDayContent.noTasksDueToday")}
                  </p>
                ) : (
                  <div className="mt-4">
                    <TaskList
                      tasks={myDay.dueToday}
                      variant="simple"
                      getAreaName={(task) => {
                        const firstId = getTaskLinkedAreaIds(task)[0];
                        return firstId ? areaMap.get(firstId)?.name ?? null : null;
                      }}
                      getLinkedAreaNames={(task) => getTaskLinkedAreaNames(task, areaNamesMap)}
                      getLinkedAreaIcons={(task) => getTaskLinkedAreaIcons(task, areaIconsMap)}
                      getLinkedGoalNames={(task) => getTaskLinkedGoalNames(task, goalNamesMap)}
                      getProjectName={(task) => {
                        const firstId = getTaskLinkedProjectIds(task)[0];
                        return firstId ? projectMap.get(firstId)?.name ?? null : null;
                      }}
                      getLinkedProjectNames={(task) => getTaskLinkedProjectNames(task, projectNamesMap)}
                      onCompletionToggle={(id, isCompleted) => {
                        if (isCompleted) { completeTask.mutate(id); } else { uncompleteTask.mutate(id); }
                      }}
                      onFocusToggle={(id, focused) => focusTask.mutate({ id, is_focused: focused })}
                      onNameSave={(id, name) => updateTask.mutate({ id, input: { name } })}
                      onEdit={handleEdit}
                      onArchiveToggle={handleArchiveToggle}
                      onPermanentDelete={handlePermanentDelete}
                    />
                  </div>
                )}
              </section>
            )}

            {/* Focus */}
            {(focusCount > 0 || !planOpen) && (
              <section>
                <SectionHeader
                  accentClass="bg-green-500"
                  title={t("tasks.tabs.focus")}
                  totalCount={focusCount}
                  description={t("myDayContent.starredTasksForTodaysFocus")}
                />
                {focusCount === 0 ? (
                  <p className="mt-4 px-1 text-sm text-muted-foreground">
                    {t("myDayContent.noTasksInFocusStarATaskBelowToAddItToYourD")}
                  </p>
                ) : (
                  <div className="mt-4">
                    <TaskList
                      tasks={myDay.focused}
                      variant="simple"
                      getAreaName={(task) => {
                        const firstId = getTaskLinkedAreaIds(task)[0];
                        return firstId ? areaMap.get(firstId)?.name ?? null : null;
                      }}
                      getLinkedAreaNames={(task) => getTaskLinkedAreaNames(task, areaNamesMap)}
                      getLinkedAreaIcons={(task) => getTaskLinkedAreaIcons(task, areaIconsMap)}
                      getLinkedGoalNames={(task) => getTaskLinkedGoalNames(task, goalNamesMap)}
                      getProjectName={(task) => {
                        const firstId = getTaskLinkedProjectIds(task)[0];
                        return firstId ? projectMap.get(firstId)?.name ?? null : null;
                      }}
                      getLinkedProjectNames={(task) => getTaskLinkedProjectNames(task, projectNamesMap)}
                      onCompletionToggle={(id, isCompleted) => {
                        if (isCompleted) { completeTask.mutate(id); } else { uncompleteTask.mutate(id); }
                      }}
                      onFocusToggle={(id, focused) => focusTask.mutate({ id, is_focused: focused })}
                      onNameSave={(id, name) => updateTask.mutate({ id, input: { name } })}
                      onEdit={handleEdit}
                      onArchiveToggle={handleArchiveToggle}
                      onPermanentDelete={handlePermanentDelete}
                    />
                  </div>
                )}
              </section>
            )}
          </>
        )}

        {/* Plan My Day panel */}
        {planOpen && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-muted-foreground">
              <CheckSquare className="size-4" />
              <h2 className="text-sm font-semibold">{t("myDayContent.pickTasksToFocus")}</h2>
              {available.length > 0 && (
                <span className="text-xs text-muted-foreground">{available.length} {t("myDayContent.available")}</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {t("myDayContent.starAnyTaskToAddItToYourFocusListForToday")}
            </p>

            {isLoading ? (
              <div className="flex flex-col gap-1">
                {Array.from({ length: 4 }).map((_, i) => (
                  <TaskRowSkeleton key={i} />
                ))}
              </div>
            ) : available.length === 0 ? (
              <p className="rounded-lg border border-border/60 px-4 py-6 text-center text-sm text-muted-foreground">
                {t("myDayContent.noAvailableTasksToAdd")}
              </p>
            ) : (
              <div className="flex flex-col overflow-hidden rounded-lg border border-border/60">
                {(available.length > 6 || availableSearch) && (
                  <div className="border-b border-border/40 px-4 py-2">
                    <input
                      type="text"
                      value={availableSearch}
                      onChange={(e) => {
                        setVisibleCount(50);
                        setAvailableSearch(e.target.value);
                      }}
                      placeholder={t("myDayContent.searchTasks")}
                      aria-label={t("myDayContent.searchTasks2")}
                      className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                )}
                {filteredAvailable.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-muted-foreground">{t("myDayContent.noMatches")}</p>
                ) : (
                  filteredAvailable.slice(0, visibleCount).map((task) => (
                    <AvailableTaskRow
                      key={task.id}
                      task={task}
                      areaName={(() => { const firstId = getTaskLinkedAreaIds(task)[0]; return firstId ? areaMap.get(firstId)?.name ?? null : null; })()}
                      projectName={
                        (() => { const firstId = getTaskLinkedProjectIds(task)[0]; return firstId ? projectMap.get(firstId)?.name ?? null : null; })()
                      }
                      onAddToDay={() => focusTask.mutate({ id: task.id, is_focused: true })}
                    />
                  ))
                )}
                {filteredAvailable.length > visibleCount && (
                  <Button variant="ghost" onClick={() => setVisibleCount((count) => count + 50)}>
                    {t("activityHeatmap.more")} ({filteredAvailable.length - visibleCount})
                  </Button>
                )}
              </div>
            )}
          </section>
        )}
      </div>

      {isDialogOpen && <TaskDialog
        open={isDialogOpen}
        onOpenChange={(open) => {
          setIsDialogOpen(open);
          if (!open) {
            setEditingTask(null);
          }
        }}
        task={editingTask}
        onArchiveToggle={handleArchiveToggle}
        onPermanentDelete={handlePermanentDelete}
      />}
    </div>
  );
}
