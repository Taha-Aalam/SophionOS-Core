"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import React, { useMemo, useState } from "react";
import { Inbox as InboxIcon, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/views/empty-state";
import { ErrorState } from "@/components/views/error-state";
import { BADGE_COLOR } from "@/lib/constants/entity-colors";
import { DownloadIcon } from "@/components/icons";
import { ENTITY_ICONS } from "@/lib/constants/entity-icons";
import { useAreas } from "@/lib/hooks/use-areas";
import { useGoals } from "@/lib/hooks/use-goals";
import {
  useInboxNotes,
  useInboxProjects,
  useInboxTasks,
  useInboxResources,
} from "@/lib/hooks/use-inbox";
import { useNotebooks } from "@/lib/hooks/use-notes";
import { useProjects, useUpdateProject } from "@/lib/hooks/use-projects";
import { useTopics } from "@/lib/hooks/use-topics";
import { useTasks } from "@/lib/hooks/use-tasks";
import { useValidIds } from "@/lib/hooks/use-valid-ids";
import type { Note, Project, Resource, Task } from "@/lib/types/domain.types";
import { PROJECT_STATUS } from "@/lib/utils/constants";
import { relativeTime } from "@/lib/utils/dates";
import { getNoteLinkedAreaIds } from "@/lib/utils/notes";
import { getResourceLinkedAreaIds } from "@/lib/utils/resources";
import { cn } from "@/lib/utils";
import { contentColumnGrid, sectionGap } from "@/components/ui/layout";
import {
  filterProjectDialogAreas,
  filterProjectDialogGoals,
} from "@/lib/utils/project-dialog-filters";
import { TaskProcessForm } from "@/components/entities/inbox-task-process-form";
import { NoteInboxProcessForm } from "@/components/entities/note-inbox-process-form";
import { ResourceInboxProcessForm } from "@/components/entities/resource-inbox-process-form";

// Entity-type icons — canonical lucide glyphs from the shared entity-icon map.
const PROJECT_ICON = ENTITY_ICONS.project;
const TASK_ICON = ENTITY_ICONS.task;
const NOTE_ICON = ENTITY_ICONS.note;
const RESOURCE_ICON = ENTITY_ICONS.resource;

// ─── Compact DropdownMenu multi-select (matches project/task-dialog style) ─

interface CompactDropdownMultiSelectProps {
  label: string;
  placeholder: string;
  selectedCount: number;
  candidates: { id: string; name: string; icon?: string | null }[];
  isSelected: (id: string) => boolean;
  onToggle: (id: string) => void;
  onClear: () => void;
  emptyMessage: string;
  renderSelected?: () => React.ReactNode;
}

function CompactDropdownMultiSelect({
  label,
  placeholder,
  selectedCount,
  candidates,
  isSelected,
  onToggle,
  onClear,
  emptyMessage,
  renderSelected,
}: CompactDropdownMultiSelectProps) {
  const { t } = useI18n();
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonVariants({ variant: "outline", size: "sm" })}>
            {selectedCount === 0 ? placeholder : `${selectedCount} selected`}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64 max-h-80">
            <DropdownMenuItem
              onSelect={(e) => e.preventDefault()}
              onClick={onClear}
              className="text-xs"
            >
              {t("taskDialog.clearSelection")}
            </DropdownMenuItem>
            <div className="max-h-64 overflow-y-auto">
              {candidates.length === 0 ? (
                <div className="px-2 py-1.5 text-sm text-muted-foreground">{emptyMessage}</div>
              ) : (
                candidates.map((opt) => {
                  const checked = isSelected(opt.id);
                  return (
                    <DropdownMenuItem
                      key={opt.id}
                      onSelect={(e) => e.preventDefault()}
                      onClick={() => onToggle(opt.id)}
                      className="flex items-center gap-2"
                    >
                      <span className="pointer-events-none">
                        <Checkbox checked={checked} />
                      </span>
                      {opt.icon ? `${opt.icon} ` : ""}
                      {opt.name}
                    </DropdownMenuItem>
                  );
                })
              )}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {renderSelected?.()}
    </div>
  );
}

// ─── Project processing form ────────────────────────────────────────────────

interface ProjectProcessFormProps {
  project: Project;
  areaOptions: { id: string; name: string; icon?: string | null }[];
  goalOptions: {
    id: string;
    name: string;
    area_id: string | null;
    linkedAreaIds?: string[];
  }[];
  onClose: () => void;
}

function ProjectProcessForm({
  project,
  areaOptions,
  goalOptions,
  onClose,
}: ProjectProcessFormProps) {
  const { t } = useI18n();
  const updateProject = useUpdateProject();
  const [rawAreaIds, setRawAreaIds] = useState<string[]>(
    project.linkedAreaIds ?? (project.area_id ? [project.area_id] : []),
  );
  const [rawGoalIds, setRawGoalIds] = useState<string[]>(project.linkedGoalIds ?? []);
  const [startDate, setStartDate] = useState<string>(project.start_date ?? "");
  const [dueDate, setDueDate] = useState<string>(project.due_date ?? "");
  const [status, _setStatus] = useState<string>(
    project.status ?? PROJECT_STATUS.ACTIVE,
  );

  const toggleArea = (id: string) =>
    setRawAreaIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  const toggleGoal = (id: string) =>
    setRawGoalIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );

  // Mirror project-dialog: narrow visible goals by selected areas and
  // visible areas by selected goals; prune any selected ids that fall
  // out of the visible set.
  const visibleGoals = useMemo(
    () => filterProjectDialogGoals(goalOptions, rawAreaIds),
    [goalOptions, rawAreaIds],
  );
  const visibleAreas = useMemo(
    () => filterProjectDialogAreas(areaOptions, goalOptions, rawAreaIds, rawGoalIds),
    [areaOptions, goalOptions, rawAreaIds, rawGoalIds],
  );

  // Derive filtered ID subsets from raw user picks, stripping any IDs
  // no longer present in the corresponding visible set. Done at render
  // time instead of via useEffect reconciliation, to avoid the
  // cascading-render anti-pattern flagged by react-hooks/set-state-in-effect.
  const goalIds = useValidIds(rawGoalIds, visibleGoals.map((goal) => goal.id));
  const areaIds = useValidIds(rawAreaIds, visibleAreas.map((area) => area.id));

  const handleSave = () => {
    updateProject.mutate(
      {
        id: project.id,
        input: {
          area_id: areaIds[0] ?? null,
          area_ids: areaIds,
          goal_ids: goalIds,
          start_date: startDate || null,
          due_date: dueDate || null,
          status: status as Project["status"],
        },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <div className="mt-2 grid gap-3 rounded-lg border border-border bg-muted/30 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <CompactDropdownMultiSelect
          label={t("taskDialog.area")}
          placeholder={t("inboxTaskProcessForm.selectArea")}
          selectedCount={areaIds.length}
          candidates={visibleAreas}
          isSelected={(id) => areaIds.includes(id)}
          onToggle={toggleArea}
          onClear={() => setRawAreaIds([])}
          emptyMessage={
            areaOptions.length === 0
              ? t("tasksFilterBar.noAreasAvailable")
              : goalIds.length > 0
                ? t("inboxTaskProcessForm.noAreasMatchSelectedGoals")
                : t("tasksFilterBar.noAreasAvailable")
          }
          renderSelected={() =>
            areaIds.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {areaIds
                  .map((id) => areaOptions.find((a) => a.id === id))
                  .filter((a): a is { id: string; name: string; icon?: string | null } =>
                    Boolean(a),
                  )
                  .map((area) => (
                    <Badge
                      key={area.id}
                      variant="secondary"
                      className="flex items-center gap-1 text-2xs"
                    >
                      {area.icon ? `${area.icon} ` : ""}
                      {area.name}
                      <button
                        type="button"
                        onClick={() => toggleArea(area.id)}
                        className="ml-1 rounded-full p-0.5 hover:bg-muted"
                      >
                        <X className="size-3" />
                      </button>
                    </Badge>
                  ))}
              </div>
            ) : null
          }
        />

        <CompactDropdownMultiSelect
          label={t("inboxTaskProcessForm.goal")}
          placeholder={t("inboxTaskProcessForm.selectGoal")}
          selectedCount={goalIds.length}
          candidates={visibleGoals}
          isSelected={(id) => goalIds.includes(id)}
          onToggle={toggleGoal}
          onClear={() => setRawGoalIds([])}
          emptyMessage={
            goalOptions.length === 0
              ? t("tasksFilterBar.noGoalsAvailable")
              : areaIds.length > 0
                ? t("projectDialog.noGoalsInSelectedAreas")
                : t("tasksFilterBar.noGoalsAvailable")
          }
          renderSelected={() =>
            goalIds.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {goalIds
                  .map((id) => goalOptions.find((g) => g.id === id))
                  .filter(
                    (g): g is {
                      id: string;
                      name: string;
                      area_id: string | null;
                      linkedAreaIds?: string[];
                    } => Boolean(g),
                  )
                  .map((goal) => (
                    <Badge
                      key={goal.id}
                      variant="secondary"
                      className="flex items-center gap-1 text-2xs"
                    >
                      {goal.name}
                      <button
                        type="button"
                        onClick={() => toggleGoal(goal.id)}
                        className="ml-1 rounded-full p-0.5 hover:bg-muted"
                      >
                        <X className="size-3" />
                      </button>
                    </Badge>
                  ))}
              </div>
            ) : null
          }
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{t("projectDialog.startDate")}</span>
          <DatePicker
            value={startDate || null}
            onChange={(v) => setStartDate(v ?? "")}
            placeholder={t("page.pickStartDate")}
          />
        </div>
        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{t("page.endDate")}</span>
          <DatePicker
            value={dueDate || null}
            onChange={(v) => setDueDate(v ?? "")}
            min={startDate || undefined}
            placeholder={t("page.pickEndDate")}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
        <Badge
          variant="secondary"
          className={cn("gap-1", BADGE_COLOR.orange)}
        >
          <PROJECT_ICON size={12} aria-hidden="true" /> {t("page.project")}
        </Badge>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            className="h-8 text-xs"
            onClick={handleSave}
            disabled={updateProject.isPending}
          >
            {t("inboxTaskProcessForm.process")}
          </Button>
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={onClose}>
            {t("action.cancel")}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Inbox row wrappers ─────────────────────────────────────────────────────

// ─── Inbox row wrappers ─────────────────────────────────────────────────────

interface InboxProjectRowProps {
  project: Project;
  areaOptions: { id: string; name: string; icon?: string | null }[];
  goalOptions: {
    id: string;
    name: string;
    area_id: string | null;
    linkedAreaIds?: string[];
  }[];
  expanded: boolean;
  onExpand?: () => void;
  onCollapse: () => void;
}

function InboxProjectRow({
  project,
  areaOptions,
  goalOptions,
  expanded,
  onExpand,
  onCollapse,
}: InboxProjectRowProps) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "rounded-lg border border-border/60 bg-card p-3 transition-colors",
        expanded && "border-primary/40 bg-accent/20",
      )}
    >
      <div className="flex items-center gap-3">
        <Badge
          variant="secondary"
          className={cn("shrink-0 gap-1", BADGE_COLOR.orange)}
        >
          <PROJECT_ICON size={12} aria-hidden="true" /> {t("page.project2")}
        </Badge>

        <span className="min-w-0 flex-1 truncate text-sm font-medium">{project.name}</span>

        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-muted-foreground">{relativeTime(project.created_at)}</span>
          {expanded ? (
            <button
              onClick={onCollapse}
              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              aria-label={t("action.cancel")}
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <Button size="sm" variant="outline" className="h-9 text-xs sm:h-7" onClick={onExpand} disabled={!onExpand}>
              {t("inboxTaskProcessForm.process")}
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <ProjectProcessForm
          project={project}
          areaOptions={areaOptions}
          goalOptions={goalOptions}
          onClose={onCollapse}
        />
      )}
    </div>
  );
}

interface InboxTaskRowProps {
  task: Task;
  areaOptions: { id: string; name: string; icon?: string | null }[];
  goalOptions: {
    id: string;
    name: string;
    area_id: string | null;
    linkedAreaIds?: string[];
  }[];
  projectOptions: { id: string; name: string }[];
  expanded: boolean;
  onExpand?: () => void;
  onCollapse: () => void;
}

function InboxTaskRow({
  task,
  areaOptions,
  goalOptions,
  projectOptions,
  expanded,
  onExpand,
  onCollapse,
}: InboxTaskRowProps) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "rounded-lg border border-border/60 bg-card p-3 transition-colors",
        expanded && "border-primary/40 bg-accent/20",
      )}
    >
      <div className="flex items-center gap-3">
        <Badge
          variant="secondary"
          className={cn("shrink-0 gap-1", BADGE_COLOR.blue)}
        >
          <TASK_ICON size={12} aria-hidden="true" /> {t("inboxTaskProcessForm.task")}
        </Badge>

        <span className="min-w-0 flex-1 truncate text-sm font-medium">{task.name}</span>

        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-muted-foreground">{relativeTime(task.created_at)}</span>
          {expanded ? (
            <button
              onClick={onCollapse}
              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              aria-label={t("action.cancel")}
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <Button size="sm" variant="outline" className="h-9 text-xs sm:h-7" onClick={onExpand} disabled={!onExpand}>
              {t("inboxTaskProcessForm.process")}
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <TaskProcessForm
          task={task}
          areaOptions={areaOptions}
          goalOptions={goalOptions}
          projectOptions={projectOptions}
          onClose={onCollapse}
        />
      )}
    </div>
  );
}

interface InboxNoteRowProps {
  note: Note;
  areaName?: string;
  areaOptions: { id: string; name: string; icon?: string | null }[];
  goalOptions: {
    id: string;
    name: string;
    area_id: string | null;
    linkedAreaIds?: string[];
  }[];
  projectOptions: { id: string; name: string }[];
  taskOptions: { id: string; name: string }[];
  notebookOptions: string[];
  projectGoalIdsMap: Map<string, string[]>;
  taskGoalIdsMap: Map<string, string[]>;
  expanded: boolean;
  onExpand?: () => void;
  onCollapse: () => void;
}

function InboxNoteRow({
  note,
  areaName,
  areaOptions,
  goalOptions,
  projectOptions,
  taskOptions,
  notebookOptions,
  projectGoalIdsMap,
  taskGoalIdsMap,
  expanded,
  onExpand,
  onCollapse,
}: InboxNoteRowProps) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "rounded-lg border border-border/60 bg-card p-3 transition-colors",
        expanded && "border-primary/40 bg-accent/20",
      )}
    >
      <div className="flex items-center gap-3">
        <Badge
          variant="secondary"
          className={cn("shrink-0 gap-1", BADGE_COLOR.purple)}
        >
          <NOTE_ICON size={12} aria-hidden="true" /> {t("noteInboxProcessForm.note")}
        </Badge>

        <span className="min-w-0 flex-1 truncate text-sm font-medium">{note.name}</span>

        <div className="flex shrink-0 items-center gap-2">
          {areaName && (
            <span className="hidden text-xs text-muted-foreground sm:block">{areaName}</span>
          )}
          <span className="text-xs text-muted-foreground">{relativeTime(note.created_at)}</span>
          {expanded ? (
            <button
              onClick={onCollapse}
              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              aria-label={t("action.cancel")}
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <Button size="sm" variant="outline" className="h-9 text-xs sm:h-7" onClick={onExpand} disabled={!onExpand}>
              {t("inboxTaskProcessForm.process")}
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <NoteInboxProcessForm
          note={note}
          areaOptions={areaOptions}
          goalOptions={goalOptions}
          projectOptions={projectOptions}
          taskOptions={taskOptions}
          notebookOptions={notebookOptions}
          projectGoalIdsMap={projectGoalIdsMap}
          taskGoalIdsMap={taskGoalIdsMap}
          onClose={onCollapse}
        />
      )}
    </div>
  );
}

interface InboxResourceRowProps {
  resource: Resource;
  areaName?: string;
  areaOptions: { id: string; name: string; icon?: string | null }[];
  goalOptions: {
    id: string;
    name: string;
    area_id: string | null;
    linkedAreaIds?: string[];
  }[];
  projectOptions: { id: string; name: string }[];
  taskOptions: { id: string; name: string }[];
  topicOptions: { id: string; name: string }[];
  projectGoalIdsMap: Map<string, string[]>;
  taskGoalIdsMap: Map<string, string[]>;
  expanded: boolean;
  onExpand?: () => void;
  onCollapse: () => void;
}

function InboxResourceRow({
  resource,
  areaName,
  areaOptions,
  goalOptions,
  projectOptions,
  taskOptions,
  topicOptions,
  projectGoalIdsMap,
  taskGoalIdsMap,
  expanded,
  onExpand,
  onCollapse,
}: InboxResourceRowProps) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "rounded-lg border border-border/60 bg-card p-3 transition-colors",
        expanded && "border-primary/40 bg-accent/20",
      )}
    >
      <div className="flex items-center gap-3">
        <Badge
          variant="secondary"
          className={cn("shrink-0 gap-1", BADGE_COLOR.green)}
        >
          <RESOURCE_ICON size={12} aria-hidden="true" /> {t("page.resource")}
        </Badge>

        <span className="min-w-0 flex-1 truncate text-sm font-medium">{resource.name}</span>

        <div className="flex shrink-0 items-center gap-2">
          {areaName && (
            <span className="hidden text-xs text-muted-foreground sm:block">{areaName}</span>
          )}
          <span className="text-xs text-muted-foreground">{relativeTime(resource.created_at)}</span>
          {expanded ? (
            <button
              onClick={onCollapse}
              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              aria-label={t("action.cancel")}
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <Button size="sm" variant="outline" className="h-9 text-xs sm:h-7" onClick={onExpand} disabled={!onExpand}>
              {t("inboxTaskProcessForm.process")}
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <ResourceInboxProcessForm
          resource={resource}
          areaOptions={areaOptions}
          goalOptions={goalOptions}
          projectOptions={projectOptions}
          taskOptions={taskOptions}
          topicOptions={topicOptions}
          projectGoalIdsMap={projectGoalIdsMap}
          taskGoalIdsMap={taskGoalIdsMap}
          onClose={onCollapse}
        />
      )}
    </div>
  );
}

// ─── Skeleton ───────────────────────────────────────────────────────────────

function InboxItemSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border/60 p-3">
      <Skeleton className="h-5 w-10 rounded-full" />
      <Skeleton className="h-4 flex-1" />
      <Skeleton className="h-7 w-20" />
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function InboxPage() {
  const { t } = useI18n();
  const { data: inboxProjects = [], isLoading: projectsLoading, isError: projectsError, refetch: refetchProjects } = useInboxProjects();
  const { data: inboxTasks, isLoading: tasksLoading, isError: tasksError, refetch: refetchTasks } = useInboxTasks();
  const { data: inboxNotes = [], isLoading: notesLoading, isError: notesError, refetch: refetchNotes } = useInboxNotes();
  const { data: inboxResources = [], isLoading: resourcesLoading, isError: resourcesError, refetch: refetchResources } = useInboxResources();
  const areas = useAreas();
  const goals = useGoals({ status: "all" });
  const projects = useProjects({ status: "all" });
  const topics = useTopics();
  const tasks = useTasks();
  const notebooks = useNotebooks();
  const { data: allAreas } = areas;
  const { data: allGoals = [] } = goals;
  const { data: allProjects } = projects;
  const { data: allTopics } = topics;
  const { data: allTasks = [] } = tasks;
  const { data: allNotebooks = [] } = notebooks;

  // Process forms validate selected IDs against their options. Missing
  // options would silently drop existing relationships on save.
  const projectReady = !!(areas.data && goals.data);
  const taskReady = projectReady && !!projects.data;
  const linksReady = taskReady && !!tasks.data;
  const noteReady = linksReady && !!notebooks.data;
  const resourceReady = linksReady && !!topics.data;

  const [expandedId, setExpandedId] = useState<string | null>(null);

  const isLoading = projectsLoading || tasksLoading || notesLoading || resourcesLoading;
  const totalCount =
    inboxProjects.length + inboxTasks.length + inboxNotes.length + inboxResources.length;

  const areaOptions = useMemo(
    () =>
      (allAreas ?? [])
        .filter((a) => !a.archive)
        .map((a) => ({ id: a.id, name: a.name, icon: a.icon ?? null })),
    [allAreas],
  );

  const projectOptions = useMemo(
    () =>
      (allProjects ?? [])
        .filter((p) => !p.is_archived)
        .map((p) => ({
          id: p.id,
          name: p.name,
          area_id: p.area_id ?? null,
          linkedAreaIds: p.linkedAreaIds ?? [],
          linkedGoalIds: p.linkedGoalIds ?? [],
        })),
    [allProjects],
  );

  const goalOptions = useMemo(
    () =>
      allGoals
        .filter((g) => !g.is_archived)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((g) => ({
          id: g.id,
          name: g.name,
          area_id: g.area_id ?? null,
          linkedAreaIds: g.linkedAreaIds ?? [],
        })),
    [allGoals],
  );

  const taskOptions = useMemo(
    () =>
      allTasks
        .filter((t) => !t.is_archived)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((t) => ({
          id: t.id,
          name: t.name,
          area_id: t.area_id ?? null,
          linkedAreaIds: t.linkedAreaIds ?? [],
          linkedGoalIds: t.linkedGoalIds ?? [],
          project_id: t.project_id ?? null,
        })),
    [allTasks],
  );

  const projectGoalIdsMap = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of projectOptions) {
      m.set(p.id, p.linkedGoalIds ?? []);
    }
    return m;
  }, [projectOptions]);

  const taskGoalIdsMap = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const t of taskOptions) {
      m.set(t.id, t.linkedGoalIds ?? []);
    }
    return m;
  }, [taskOptions]);

  const topicOptions = useMemo(
    () =>
      (allTopics ?? [])
        .filter((t) => !t.inactive)
        .map((t) => ({ id: t.id, name: t.name })),
    [allTopics],
  );

  const areaMap = useMemo(
    () => new Map((allAreas ?? []).map((a) => [a.id, a.name])),
    [allAreas],
  );

  // The inbox backfill sweep itself is owned by `InboxBackfillProvider`
  // in the root layout, so it runs once per session on app mount and
  // again (debounced) after every successful mutation. No page-level
  // backfill trigger is needed here.

  const failedOptions = [
    { label: t("nav.areas"), query: areas },
    { label: t("nav.goals"), query: goals },
    { label: t("nav.projects"), query: projects },
    { label: t("nav.topics"), query: topics },
    { label: t("noteMetadataPanel.notebooks"), query: notebooks },
  ].filter(({ query }) => query.isError && !query.data);
  const failed = [
    { label: t("nav.projects"), error: projectsError, retry: refetchProjects },
    { label: t("nav.tasks"), error: tasksError, retry: refetchTasks },
    { label: t("nav.notes"), error: notesError, retry: refetchNotes },
    { label: t("nav.resources"), error: resourcesError, retry: refetchResources },
  ].filter((section) => section.error);

  return (
    <div className={cn("content-fade-in reveal-stagger flex flex-col", contentColumnGrid, sectionGap)}>
      <div className="border-b border-border/50 py-5">
        <div className="flex items-center gap-3">
          <DownloadIcon size={24} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("nav.inbox")}</h1>
            <p className="text-sm text-muted-foreground">
              {isLoading
                ? t("action.loading")
                : failed.length > 0
                  ? t("error.title")
                  : totalCount === 0
                    ? t("page.inboxZeroEverythingProcessed")
                    : `${totalCount} item${totalCount !== 1 ? "s" : ""} to process`}
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-6 py-6">
        {failed.length > 0 && (
          <ErrorState
            message={[t("error.message"), failed.map((section) => section.label).join(", ")].join(" ")}
            onRetry={() => failed.forEach((section) => void section.retry())}
          />
        )}
        {totalCount > 0 && failedOptions.length > 0 && (
          <div role="alert" className="text-sm">
            {t("error.title")} · {failedOptions.map(({ label }) => label).join(", ")}{" "}
            <Button variant="outline" size="sm" onClick={() => failedOptions.forEach(({ query }) => void query.refetch())}>
              {t("action.retry")}
            </Button>
          </div>
        )}
        {!isLoading && failed.length === 0 && totalCount === 0 && (
          <EmptyState
            icon={InboxIcon}
            title={t("page.inboxZero")}
            description={t("page.allItemsHaveBeenProcessedCaptureNewTasksAn")}
          />
        )}
        {projectsLoading && <InboxItemSkeleton />}
        {inboxProjects.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <PROJECT_ICON size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              {t("nav.projects")}
              <span className="ml-0.5 font-normal">({inboxProjects.length})</span>
            </h2>
            <div className="flex flex-col gap-2">
              {inboxProjects.map((project) => (
                <InboxProjectRow
                  key={project.id}
                  project={project}
                  areaOptions={areaOptions}
                  goalOptions={goalOptions}
                  expanded={expandedId === project.id}
                  onExpand={projectReady ? () => setExpandedId(project.id) : undefined}
                  onCollapse={() => setExpandedId(null)}
                />
              ))}
            </div>
          </section>
        )}

        {tasksLoading && <InboxItemSkeleton />}
        {inboxTasks.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <TASK_ICON size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              {t("nav.tasks")}
              <span className="ml-0.5 font-normal">({inboxTasks.length})</span>
            </h2>
            <div className="flex flex-col gap-2">
              {inboxTasks.map((task) => (
                <InboxTaskRow
                  key={task.id}
                  task={task}
                  areaOptions={areaOptions}
                  goalOptions={goalOptions}
                  projectOptions={projectOptions}
                  expanded={expandedId === task.id}
                  onExpand={taskReady ? () => setExpandedId(task.id) : undefined}
                  onCollapse={() => setExpandedId(null)}
                />
              ))}
            </div>
          </section>
        )}

        {notesLoading && <InboxItemSkeleton />}
        {inboxNotes.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <NOTE_ICON size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              {t("nav.notes")}
              <span className="ml-0.5 font-normal">({inboxNotes.length})</span>
            </h2>
            <div className="flex flex-col gap-2">
              {inboxNotes.map((note) => (
                <InboxNoteRow
                  key={note.id}
                  note={note}
                  areaName={getNoteLinkedAreaIds(note)
                    .map((id) => areaMap.get(id))
                    .filter((n): n is string => Boolean(n))
                    .join(", ") || undefined}
                  areaOptions={areaOptions}
                  goalOptions={goalOptions}
                  projectOptions={projectOptions}
                  taskOptions={taskOptions}
                  notebookOptions={allNotebooks}
                  projectGoalIdsMap={projectGoalIdsMap}
                  taskGoalIdsMap={taskGoalIdsMap}
                  expanded={expandedId === note.id}
                  onExpand={noteReady ? () => setExpandedId(note.id) : undefined}
                  onCollapse={() => setExpandedId(null)}
                />
              ))}
            </div>
          </section>
        )}

        {resourcesLoading && <InboxItemSkeleton />}
        {inboxResources.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <RESOURCE_ICON size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              {t("nav.resources")}
              <span className="ml-0.5 font-normal">({inboxResources.length})</span>
            </h2>
            <div className="flex flex-col gap-2">
              {inboxResources.map((resource) => (
                <InboxResourceRow
                  key={resource.id}
                  resource={resource}
                  areaName={getResourceLinkedAreaIds(resource)
                    .map((id) => areaMap.get(id))
                    .filter((n): n is string => Boolean(n))
                    .join(", ") || undefined}
                  areaOptions={areaOptions}
                  goalOptions={goalOptions}
                  projectOptions={projectOptions}
                  taskOptions={taskOptions}
                  topicOptions={topicOptions}
                  projectGoalIdsMap={projectGoalIdsMap}
                  taskGoalIdsMap={taskGoalIdsMap}
                  expanded={expandedId === resource.id}
                  onExpand={resourceReady ? () => setExpandedId(resource.id) : undefined}
                  onCollapse={() => setExpandedId(null)}
                />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
