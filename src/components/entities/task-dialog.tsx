"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { useEffect, useId, useMemo, useRef } from "react";
import { Controller, FormProvider, useForm, useWatch } from "react-hook-form";
import { X } from "lucide-react";
import { toast } from "sonner";

import { useAreas, useAreasByIds } from "@/lib/hooks/use-areas";
import { useDerivedStatus } from "@/lib/hooks/use-derived-status";
import { useGoals } from "@/lib/hooks/use-goals";
import { useProjects } from "@/lib/hooks/use-projects";
import {
  useCreateTask,
  useTaskWithRelations,
  useUpdateTask,
} from "@/lib/hooks/use-tasks";
import { Task } from "@/lib/types/domain.types";
import { getStableStringArray } from "@/lib/utils/stable-arrays";
import { PRIORITY, TASK_REPEAT_CYCLE_OPTIONS, TASK_STATUS } from "@/lib/utils/constants";
import { deriveTaskStatus } from "@/lib/utils/status-routing";
import {
  getTaskLinkedAreaIds,
  getTaskLinkedGoalIds,
  getTaskLinkedProjectIds,
} from "@/lib/utils/tasks";
import { computeNextTaskDueDate } from "@/lib/utils/task-recurrence";
import {
  applyGoalScopedDefaults,
  applyProjectScopedAreaGuard,
  filterAllowedProjectsForGoal,
  getScopedCandidateAreaIds,
  type GoalScopedTaskConfig,
} from "@/lib/utils/goal-scoped";
import { goalMatchesAreaId } from "@/lib/utils/goals";
import {
  computeFilteredProjects,
  computeVisibleAreasForProjects,
  computeVisibleGoalsForProjects,
} from "@/lib/utils/task-dialog-filters";
import { createTaskSchema, updateTaskSchema } from "@/lib/validators/task.schema";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TaskArchiveToggle } from "./task-archive-toggle";
import { DeleteEntityPopover } from "./delete-entity-popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FormControl, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { DatePicker } from "@/components/ui/date-picker";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

/**
 * Locked-context configuration for project-scoped task creation flows
 * (e.g., from a project detail page's Tasks section).
 *
 * When set the dialog locks both the project and its area chain, and
 * displays them as resolved names (never raw UUIDs).
 */
export interface ProjectScopedTaskConfig {
  projectId: string;
  /** Resolved project name for display. */
  projectName: string;
  /** Primary area id to persist alongside the task (may be null). */
  areaId: string | null;
  /**
   * All area ids linked to the project. Used to render resolved area name
   * chips when the project has multiple linked areas.
   */
  linkedAreaIds?: string[];
  /**
   * Goal ids already linked to the project. Goal selector will be restricted
   * to these ids and all are pre-selected by default.
   */
  linkedGoalIds?: string[];
}

interface TaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task?: Task | null;
  defaultProjectId?: string;
  defaultAreaId?: string;
  defaultGoalId?: string;
  goalId?: string;
  goalScoped?: GoalScopedTaskConfig;
  projectScoped?: ProjectScopedTaskConfig;
  allowedProjectIds?: string[];
  onSuccess?: () => void;
  /** @deprecated Use onArchiveToggle instead. */
  onDelete?: (id: string) => void;
  onArchiveToggle?: (task: Task) => void;
  onPermanentDelete?: (id: string) => void;
}

interface TaskFormValues {
  area_ids: string[];
  description: string;
  due_date: string;
  goal_ids: string[];
  is_archived: boolean;
  is_completed: boolean;
  is_focused: boolean;
  is_important: boolean;
  is_urgent: boolean;
  is_recurring: boolean;
  name: string;
  priority: Task["priority"];
  project_id: string;
  project_ids: string[];
  repeat_cycle: Task["repeat_cycle"];
  repeat_every: number | null;
  status: Task["status"];
}


const EMPTY_FORM_VALUES: TaskFormValues = {
  area_ids: [],
  description: "",
  due_date: "",
  goal_ids: [],
  is_archived: false,
  is_completed: false,
  is_focused: false,
  is_important: false,
  is_urgent: false,
  is_recurring: false,
  name: "",
  priority: PRIORITY.MEDIUM,
  project_id: "",
  project_ids: [],
  repeat_cycle: null,
  repeat_every: null,
  status: TASK_STATUS.INBOX,
};

function sameIds(left: string[], right: string[]) {
  return left.length === right.length && left.every((id, i) => id === right[i]);
}

// Compare against the opening snapshot, not refreshed props. The service
// derives project_id and is_completed from project_ids and status.
function taskChanges(values: TaskFormValues, initial: TaskFormValues) {
  const changed = Object.entries(values).filter(([key, value]) => {
    if (key === "project_id" || key === "is_completed") return false;
    const before = initial[key as keyof TaskFormValues];
    return Array.isArray(value) && Array.isArray(before)
      ? !sameIds(value, before)
      : value !== before;
  });
  const patch = Object.fromEntries(changed);
  if (patch.is_recurring === true) {
    // Enabling recurrence validates a complete schedule.
    patch.due_date = values.due_date;
    patch.repeat_every = values.repeat_every;
    patch.repeat_cycle = values.repeat_cycle;
  }
  return patch;
}

function buildTaskFormValues(
  task: Task | null | undefined,
  goalIds: string[],
  linkedAreaIds: string[],
  linkedProjectIds: string[],
  defaultAreaId?: string,
  defaultProjectId?: string,
  defaultGoalId?: string,
  goalScoped?: GoalScopedTaskConfig,
  projectScoped?: ProjectScopedTaskConfig,
): TaskFormValues {
  if (!task) {
    if (goalScoped) {
      const scopedAreaIds = goalScoped.linkedAreaIds?.length
        ? goalScoped.linkedAreaIds
        : goalScoped.areaId
          ? [goalScoped.areaId]
          : [];
      return {
        ...EMPTY_FORM_VALUES,
        area_ids: scopedAreaIds,
        project_id: "",
        project_ids: [],
        goal_ids: [goalScoped.goalId],
        status: deriveTaskStatus({
          area_ids: scopedAreaIds,
          goal_ids: [goalScoped.goalId],
        }),
      };
    }
    if (projectScoped) {
      const scopedAreaIds = projectScoped.linkedAreaIds?.length
        ? projectScoped.linkedAreaIds
        : projectScoped.areaId
          ? [projectScoped.areaId]
          : [];
      return {
        ...EMPTY_FORM_VALUES,
        area_ids: scopedAreaIds,
        project_id: projectScoped.projectId,
        project_ids: [projectScoped.projectId],
        goal_ids: projectScoped.linkedGoalIds?.length
          ? projectScoped.linkedGoalIds
          : defaultGoalId
            ? [defaultGoalId]
            : [],
        status: deriveTaskStatus({
          area_ids: scopedAreaIds,
          goal_ids: projectScoped.linkedGoalIds?.length
            ? projectScoped.linkedGoalIds
            : defaultGoalId
              ? [defaultGoalId]
              : [],
          project_ids: [projectScoped.projectId],
        }),
      };
    }
    return {
      ...EMPTY_FORM_VALUES,
      area_ids: defaultAreaId ? [defaultAreaId] : [],
      project_id: defaultProjectId ?? "",
      project_ids: defaultProjectId ? [defaultProjectId] : [],
      goal_ids: defaultGoalId ? [defaultGoalId] : [],
      status: deriveTaskStatus({
        area_ids: defaultAreaId ? [defaultAreaId] : [],
        goal_ids: defaultGoalId ? [defaultGoalId] : [],
        project_ids: defaultProjectId ? [defaultProjectId] : [],
      }),
    };
  }

  const resolvedAreaIds =
    linkedAreaIds.length > 0
      ? linkedAreaIds
      : getTaskLinkedAreaIds(task);

  const resolvedGoalIds =
    goalIds.length > 0
      ? goalIds
      : getTaskLinkedGoalIds(task);

  const resolvedProjectIds =
    linkedProjectIds.length > 0
      ? linkedProjectIds
      : getTaskLinkedProjectIds(task);

  return {
    area_ids: resolvedAreaIds,
    description: task.description ?? "",
    due_date: task.due_date ?? "",
    goal_ids: resolvedGoalIds,
    is_archived: task.is_archived,
    is_completed: task.is_completed,
    is_focused: task.is_focused,
    is_important: task.is_important,
    is_urgent: task.is_urgent,
    is_recurring: task.is_recurring,
    name: task.name,
    priority: task.priority,
    project_id: resolvedProjectIds[0] ?? getTaskLinkedProjectIds(task)[0] ?? "",
    project_ids: resolvedProjectIds,
    repeat_cycle: task.repeat_cycle ?? null,
    repeat_every: task.repeat_every ?? null,
    status: task.status,
  };
}

export function TaskDialog({
  open,
  onOpenChange,
  task,
  defaultProjectId,
  defaultAreaId,
  defaultGoalId,
  goalId,
  goalScoped,
  projectScoped,
  allowedProjectIds,
  onSuccess,
  onDelete,
  onArchiveToggle,
  onPermanentDelete,
}: TaskDialogProps) {
  const { t } = useI18n();
  const fieldId = useId();
  const options = useRef<HTMLDetailsElement>(null);
  const showDetails = Boolean(task || goalScoped || projectScoped || defaultAreaId || defaultGoalId || defaultProjectId || goalId);
  const isGoalScoped = Boolean(goalScoped) && !task;
  const isProjectScoped = Boolean(projectScoped) && !task && !isGoalScoped;
  const { data: allAreas = [], isLoading: isLoadingAreas } = useAreas();
  const { data: allGoals = [], isLoading: isLoadingGoals } = useGoals({ status: "all" });
  const { data: allProjects = [], isLoading: isLoadingProjects } = useProjects({ status: "all" });
  const { data: taskRelations } = useTaskWithRelations(task?.id ?? "");

  const scopedCandidateIds = useMemo(() => {
    if (isGoalScoped && goalScoped) return getScopedCandidateAreaIds(goalScoped);
    if (isProjectScoped && projectScoped) return getScopedCandidateAreaIds(projectScoped);
    return [];
  }, [isGoalScoped, isProjectScoped, goalScoped, projectScoped]);

  const { data: scopedAreas = [], isLoading: isScopedAreasLoading } =
    useAreasByIds(scopedCandidateIds);

  const createTask = useCreateTask();
  const updateTask = useUpdateTask();

  const areas = useMemo(() => allAreas.filter((area) => !area.archive), [allAreas]);
  const projects = useMemo(
    () => allProjects.filter((project) => !project.is_archived),
    [allProjects],
  );
  const goals = useMemo(
    () =>
      allGoals
        .filter((goal) => !goal.is_archived)
        .sort((left, right) => left.name.localeCompare(right.name)),
    [allGoals],
  );
  const projectById = useMemo(
    () => new Map(projects.map((project) => [project.id, project])),
    [projects],
  );
  const linkedGoalIds = getStableStringArray(taskRelations?.goal_ids);
  const linkedAreaIds = getStableStringArray(taskRelations?.area_ids ?? []);
  const linkedProjectIds = getStableStringArray(taskRelations?.project_ids ?? []);

  const form = useForm<TaskFormValues>({
    defaultValues: EMPTY_FORM_VALUES,
  });

  /**
   * Tracks the "session key" for the last form reset.
   * Reset fires only when the dialog opens (open transitions false→true) or
   * when the task being edited changes. This prevents goalScoped/projectScoped
   * object-literal props — which carry new references on every parent render —
   * from triggering repeated resets that wipe the user's in-progress selections.
   */
  const hasHydratedRelationsRef = useRef(false);
  const initialValues = useRef(EMPTY_FORM_VALUES);
  const lastResetKeyRef = useRef<string>("");

  useEffect(() => {
    if (!open) {
      lastResetKeyRef.current = "";
      return;
    }

    const resetKey = task?.id ?? "create";
    if (lastResetKeyRef.current === resetKey) {
      return;
    }
    lastResetKeyRef.current = resetKey;
    hasHydratedRelationsRef.current = false;

    initialValues.current = buildTaskFormValues(
      task,
      linkedGoalIds,
      linkedAreaIds,
      linkedProjectIds,
      defaultAreaId,
      defaultProjectId,
      defaultGoalId ?? goalId,
      goalScoped,
      projectScoped,
    );
    form.reset(initialValues.current);
  }, [
    defaultAreaId,
    defaultProjectId,
    defaultGoalId,
    form,
    goalId,
    goalScoped,
    projectScoped,
    linkedGoalIds,
    linkedAreaIds,
    linkedProjectIds,
    open,
    task,
  ]);

  useEffect(() => {
    if (!open || !task || !taskRelations || hasHydratedRelationsRef.current) return;
    // Late reads establish the baseline, never an edit. Keep selections the
    // user has already made while the request was in flight.
    for (const field of ["area_ids", "goal_ids", "project_ids"] as const) {
      // Empty goal links are authoritative. Legacy tasks may still have
      // a primary area or project even when the junction is empty.
      const primary = field === "area_ids" ? task.area_id
        : field === "project_ids" ? task.project_id : null;
      const ids = taskRelations[field]?.length
        ? taskRelations[field]
        : primary ? [primary] : [];
      const changed = !sameIds(form.getValues(field), initialValues.current[field]);
      initialValues.current[field] = ids;
      if (!changed) form.setValue(field, ids);
    }
    hasHydratedRelationsRef.current = true;
  }, [open, task, taskRelations, form]);

  const watchedAreaIds = useWatch({ control: form.control, name: "area_ids" });
  const watchedGoalIds = useWatch({ control: form.control, name: "goal_ids" });
  const watchedProjectIds = useWatch({ control: form.control, name: "project_ids" });
  const selectedAreaIds = useMemo(() => watchedAreaIds ?? [], [watchedAreaIds]);
  const selectedGoalIds = useMemo(() => watchedGoalIds ?? [], [watchedGoalIds]);
  const selectedProjectIds = useMemo(() => watchedProjectIds ?? [], [watchedProjectIds]);
  // Primary project_id mirrors the first selected project for backward compat
  // with code paths that read task.project_id directly.
  const selectedProjectId = useWatch({ control: form.control, name: "project_id" });
  const isPending = createTask.isPending || updateTask.isPending;

  // Live re-derive status from current area/goal/project + due_date context
  // (only meaningful in create mode — edit mode keeps the existing entity's
  // stored status untouched).
  const status = useWatch({ control: form.control, name: "status" });
  const statusLabels = {
    inbox: t("nav.inbox"),
    todo: t("taskDialog.toDo"),
    in_progress: t("projects.tabs.inProgress"),
    completed: t("tasks.tabs.completed"),
    archived: t("tasks.tabs.archive"),
  };
  const selectedDueDate = useWatch({ control: form.control, name: "due_date" }) ?? "";

  // Recurrence preview — the next due date is derived-only, never stored.
  // Re-render whenever any of the four recurrence inputs change.
  const isRecurring = useWatch({ control: form.control, name: "is_recurring" });
  const repeatEvery = useWatch({ control: form.control, name: "repeat_every" });
  const repeatCycle = useWatch({ control: form.control, name: "repeat_cycle" });
  const nextDueDatePreview = useMemo(() => {
    if (!isRecurring) return "";
    if (!selectedDueDate || !repeatEvery || !repeatCycle) return "";
    try {
      return computeNextTaskDueDate(selectedDueDate, repeatEvery, repeatCycle);
    } catch {
      return "";
    }
  }, [isRecurring, selectedDueDate, repeatEvery, repeatCycle]);
  // Live re-derive status from context, but preserve the user's manual pick
  // across area/goal/project/due_date changes within the same dialog session.
  // Override resets only when the dialog opens/closes or the task being
  // edited changes (new session starts).
  useDerivedStatus<TaskFormValues>(
    form,
    () => task ? form.getValues("status") : deriveTaskStatus({
        area_ids: selectedAreaIds,
        goal_ids: selectedGoalIds,
        project_ids: selectedProjectIds,
        due_date: selectedDueDate as string | null | undefined,
      }),
    [selectedAreaIds, selectedGoalIds, selectedProjectIds, selectedDueDate],
    [open, task?.id],
  );

  // Keep the legacy single `project_id` form field in sync with the
  // first item in `project_ids`. The service layer also sets the row's
  // primary project_id from the first array entry, so this stays consistent
  // across UI and persistence.
  useEffect(() => {
    if (isProjectScoped) return;
    const nextPrimary = selectedProjectIds[0] ?? "";
    if (nextPrimary !== selectedProjectId) {
      form.setValue("project_id", nextPrimary, {
        shouldDirty: true,
        shouldTouch: true,
        shouldValidate: true,
      });
    }
  }, [selectedProjectIds, selectedProjectId, form, isProjectScoped]);

  useEffect(() => {
    if (isGoalScoped || isProjectScoped) return;
    // Don't strip goals while reference data is still loading — empty defaults
    // would mark every existing goal as "invalid" and wipe junction links.
    if (isLoadingGoals || isLoadingAreas || isLoadingProjects) return;

    const preselectedGoals = new Set(initialValues.current.goal_ids);
    const invalidGoalIds = selectedGoalIds.filter((goalId) => {
      // Preselected (already-linked) goals are always kept — the
      // cross-filter is for narrowing dropdown options, not for
      // stripping existing junction links on open.
      if (preselectedGoals.has(goalId)) return false;
      // A goal is allowed if at least one selected project allows it.
      // If no projects are selected, the project dimension imposes no
      // constraint. If a selected project has no linkedGoalIds, treat it
      // as unconstrained (the project simply doesn't track goal links).
      if (selectedProjectIds.length > 0) {
        let anyAllows = false;
        for (const pid of selectedProjectIds) {
          const proj = projectById.get(pid);
          const linked = proj?.linkedGoalIds ?? [];
          if (linked.length === 0 || linked.includes(goalId)) {
            anyAllows = true;
            break;
          }
        }
        if (!anyAllows) return true;
      }
      const goal = allGoals.find((g) => g.id === goalId);
      if (!goal) return true;
      if (selectedAreaIds.length === 0) return false;
      return !selectedAreaIds.some((areaId) => goalMatchesAreaId(goal, areaId));
    });

    if (invalidGoalIds.length > 0) {
      const nextGoalIds = selectedGoalIds.filter((id) => !invalidGoalIds.includes(id));
      form.setValue("goal_ids", nextGoalIds, {
        shouldDirty: true,
        shouldTouch: true,
        shouldValidate: true,
      });
    }
  }, [selectedAreaIds, selectedProjectIds, allGoals, selectedGoalIds, form, isGoalScoped, isProjectScoped, projectById, isLoadingGoals, isLoadingAreas, isLoadingProjects]);

  /** Goals visible in the goal selector — restricted to project-linked goals when project-scoped, or area-linked goals when an area is selected. */
  const visibleGoals = useMemo(() => {
    if (isProjectScoped && projectScoped?.linkedGoalIds?.length) {
      const allowedSet = new Set(projectScoped.linkedGoalIds);
      return goals.filter((goal) => allowedSet.has(goal.id));
    }

    if (!isGoalScoped) {
      return computeVisibleGoalsForProjects(goals, selectedProjectIds, selectedAreaIds, projectById);
    }

    return goals;
  }, [isGoalScoped, isProjectScoped, projectScoped, goals, selectedAreaIds, selectedProjectIds, projectById]);

  const filteredProjects = useMemo(() => {
    if (isGoalScoped && goalScoped) {
      return filterAllowedProjectsForGoal(projects, goalScoped.allowedProjectIds);
    }

    if (allowedProjectIds && allowedProjectIds.length > 0) {
      return filterAllowedProjectsForGoal(projects, allowedProjectIds);
    }

    return computeFilteredProjects(projects, selectedGoalIds, selectedAreaIds);
  }, [goalScoped, isGoalScoped, projects, selectedAreaIds, selectedGoalIds, allowedProjectIds]);

  // Clear projects from the multi-selection that are no longer allowed
  // (e.g. user picks a goal that the project doesn't belong to).
  useEffect(() => {
    if (isGoalScoped || isProjectScoped) return;
    if (selectedProjectIds.length === 0) return;
    // Wait until reference data is loaded before stripping — empty
    // `filteredProjects` would wipe a just-picked project link before the
    // user has a chance to submit.
    if (isLoadingGoals || isLoadingAreas || isLoadingProjects) return;
    const preselectedProjects = new Set(initialValues.current.project_ids);
    const allowedIds = new Set(filteredProjects.map((p) => p.id));
    const filtered = selectedProjectIds.filter(
      (id) => preselectedProjects.has(id) || allowedIds.has(id),
    );
    if (filtered.length !== selectedProjectIds.length) {
      form.setValue("project_ids", filtered, {
        shouldDirty: true,
        shouldTouch: true,
        shouldValidate: true,
      });
    }
  }, [filteredProjects, selectedProjectIds, form, isGoalScoped, isProjectScoped, isLoadingGoals, isLoadingAreas, isLoadingProjects]);

  /** Areas visible in the area selector — AND-intersection of goal and project areas. */
  const visibleAreas = useMemo(
    () =>
      computeVisibleAreasForProjects(
        areas,
        selectedGoalIds,
        selectedProjectIds,
        projectById,
        goals,
      ),
    [areas, selectedGoalIds, selectedProjectIds, projectById, goals],
  );

  useEffect(() => {
    if (isGoalScoped || isProjectScoped) return;
    // Wait until reference data is loaded before stripping areas —
    // an empty `allGoals`/`allAreas` snapshot would wipe a just-picked
    // area link before the user submits.
    if (isLoadingGoals || isLoadingAreas || isLoadingProjects) return;

    const preselectedAreas = new Set(initialValues.current.area_ids);
    const invalidAreaIds = selectedAreaIds.filter((areaId) => {
      // Preselected (already-linked) areas are always kept — the
      // cross-filter is for narrowing dropdown options, not for
      // stripping existing junction links on open.
      if (preselectedAreas.has(areaId)) return false;
      // An area is allowed if it appears in ANY selected project's chain.
      // Empty selectedProjectIds means no project constraint.
      if (selectedProjectIds.length > 0) {
        let anyProjectAllows = false;
        for (const pid of selectedProjectIds) {
          const proj = projectById.get(pid);
          if (!proj) continue;
          const projAreaIds = new Set([
            ...(proj.linkedAreaIds ?? []),
            ...(proj.area_id ? [proj.area_id] : []),
          ]);
          if (projAreaIds.has(areaId)) {
            anyProjectAllows = true;
            break;
          }
        }
        if (!anyProjectAllows) return true;
      }
      if (selectedGoalIds.length === 0) return false;
      return !selectedGoalIds.some((goalId) => {
        const goal = allGoals.find((g) => g.id === goalId);
        if (!goal) return false;
        return goalMatchesAreaId(goal, areaId);
      });
    });

    if (invalidAreaIds.length > 0) {
      const nextAreaIds = selectedAreaIds.filter((id: string) => !invalidAreaIds.includes(id));
      form.setValue("area_ids", nextAreaIds, {
        shouldDirty: true,
        shouldTouch: true,
        shouldValidate: true,
      });
    }
  }, [selectedGoalIds, selectedProjectIds, allGoals, selectedAreaIds, form, isGoalScoped, isProjectScoped, projectById, isLoadingAreas, isLoadingGoals, isLoadingProjects]);

  const handleGoalToggle = (goalId: string, checked: boolean) => {
    const nextGoalIds = checked
      ? Array.from(new Set([...selectedGoalIds, goalId]))
      : selectedGoalIds.filter((selectedGoalId) => selectedGoalId !== goalId);

    form.setValue("goal_ids", nextGoalIds, {
      shouldDirty: true,
      shouldTouch: true,
      shouldValidate: true,
    });
  };

  // A collapsed section must never hide a validation error.
  const { errors, submitCount } = form.formState;
  useEffect(() => {
    if (options.current && Object.keys(errors).some((key) => key !== "name" && key !== "due_date")) {
      options.current.open = true;
    }
  }, [errors, submitCount]);

  const submitValues = async (values: TaskFormValues) => {
    form.clearErrors();

    try {
      if (task) {
        const changes = taskChanges(values, initialValues.current);
        // Validate the effective schedule without resending untouched fields.
        if (values.is_recurring) {
          if (!values.repeat_every) {
            form.setError("repeat_every", { message: "Repeat every is required." });
            return;
          }
          if (!values.repeat_cycle) {
            form.setError("repeat_cycle", { message: "Repeat cycle is required." });
            return;
          }
          if (!values.due_date) {
            form.setError("due_date", { message: "Recurring tasks require a due date." });
            return;
          }
        }
        const validation = updateTaskSchema.safeParse(changes);

        if (!validation.success) {
          for (const issue of validation.error.issues) {
            const fieldName = issue.path[0];

            if (typeof fieldName === "string") {
              form.setError(fieldName as keyof TaskFormValues, {
                message: issue.message,
                type: "validate",
              });
            }
          }

          return;
        }

        if (Object.keys(validation.data).length) {
          await updateTask.mutateAsync({ id: task.id, input: validation.data });
        }
      } else {
        // intentionally re-applied below for goal-scoped mode
        const validation = createTaskSchema.safeParse(values);

        if (!validation.success) {
          for (const issue of validation.error.issues) {
            const fieldName = issue.path[0];

            if (typeof fieldName === "string") {
              form.setError(fieldName as keyof TaskFormValues, {
                message: issue.message,
                type: "validate",
              });
            }
          }

          toast.error(t("taskDialog.pleaseFixTheErrorsInTheForm"));
          return;
        }

        let payload: typeof validation.data;
        if (isGoalScoped && goalScoped) {
          payload = applyGoalScopedDefaults(validation.data as TaskFormValues, goalScoped);
        } else if (isProjectScoped && projectScoped) {
          payload = applyProjectScopedAreaGuard(validation.data, projectScoped);
        } else {
          payload = validation.data;
        }
        await createTask.mutateAsync(payload);
      }

      onOpenChange(false);
      onSuccess?.();
    } catch {
      // Mutation hooks already surface the error via toast.
    }
  };
  const handleSubmit = (event?: React.FormEvent<HTMLFormElement>) =>
    form.handleSubmit(submitValues)(event);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{task ? t("taskDialog.editTask") : t("taskDialog.createTask")}</DialogTitle>
        </DialogHeader>

        <FormProvider {...form}>
          <form className="space-y-5" onSubmit={handleSubmit}>
            <FormItem>
              <label className="font-medium" htmlFor={fieldId}>{t("taskDialog.taskName")}</label>
              <FormControl>
                <Input
                  id={fieldId}
                  autoFocus
                  aria-invalid={!!errors.name}
                  aria-describedby={errors.name ? `${fieldId}-error` : undefined}
                  placeholder={t("taskDialog.whatNeedsToBeDone")}
                  maxLength={255}
                  className="h-11 text-base"
                  {...form.register("name")}
                />
              </FormControl>
              <FormMessage id={`${fieldId}-error`} role="alert">{errors.name?.message}</FormMessage>
            </FormItem>

            <FormItem>
              <label className="font-medium" htmlFor={`${fieldId}-due`}>{t("taskDialog.dueDate")}</label>
              <Controller
                control={form.control}
                name="due_date"
                render={({ field }) => (
                  <FormControl>
                    <DatePicker
                      id={`${fieldId}-due`}
                      className="h-10"
                      value={field.value || null}
                      onChange={(value) => field.onChange(value ?? "")}
                      min={!task ? new Date().toISOString().split("T")[0] : undefined}
                      ariaInvalid={!!form.formState.errors.due_date}
                    />
                  </FormControl>
                )}
              />
              <FormMessage>{form.formState.errors.due_date?.message}</FormMessage>
            </FormItem>

            <details ref={options} open={showDetails} className="open:space-y-5 border-t pt-2">
              <summary className="cursor-pointer rounded-sm py-3 font-medium focus-visible:ring-2 focus-visible:ring-ring">
                {t("chrome.moreOptions")}{" "}
                <span className="ms-2 text-xs font-normal text-muted-foreground">
                  {t("taskDialog.status")} · {statusLabels[status]}
                </span>
              </summary>
              <FormItem>
                <label className="font-medium" htmlFor={`${fieldId}-description`}>{t("taskDialog.description")}</label>
                <FormControl>
                  <Textarea
                    id={`${fieldId}-description`}
                    placeholder={t("taskDialog.addContextNotesOrTheNextAction")}
                    rows={3}
                    maxLength={1000}
                    {...form.register("description")}
                  />
                </FormControl>
                <FormMessage>{form.formState.errors.description?.message}</FormMessage>
              </FormItem>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <FormItem>
                  <FormLabel>{t("taskDialog.status")}</FormLabel>
                  <Controller
                    control={form.control}
                    name="status"
                    render={({ field }) => (
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger aria-label={t("taskDialog.status")} className="w-full h-12">
                            <SelectValue>{statusLabels[field.value]}</SelectValue>
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value={TASK_STATUS.INBOX}>{t("nav.inbox")}</SelectItem>
                          <SelectItem value={TASK_STATUS.TODO}>{t("taskDialog.toDo")}</SelectItem>
                          <SelectItem value={TASK_STATUS.IN_PROGRESS}>{t("projects.tabs.inProgress")}</SelectItem>
                          <SelectItem value={TASK_STATUS.COMPLETED}>{t("tasks.tabs.completed")}</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  />
                  <FormMessage>{form.formState.errors.status?.message}</FormMessage>
                </FormItem>

                <FormItem>
                  <FormLabel>{t("taskDialog.priority")}</FormLabel>
                  <Controller
                    control={form.control}
                    name="priority"
                    render={({ field }) => (
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger aria-label={t("taskDialog.priority")} className="w-full h-12">
                            <SelectValue>{t(`taskDialog.${field.value}`)}</SelectValue>
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value={PRIORITY.LOW}>{t("taskDialog.low")}</SelectItem>
                          <SelectItem value={PRIORITY.MEDIUM}>{t("taskDialog.medium")}</SelectItem>
                          <SelectItem value={PRIORITY.HIGH}>{t("taskDialog.high")}</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  />
                  <FormMessage>{form.formState.errors.priority?.message}</FormMessage>
                </FormItem>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Area — all three scoped variants preserved, positional move only */}
                {isGoalScoped ? (
                  <FormItem>
                    <div className="flex items-center justify-between gap-3">
                      <FormLabel>{t("taskDialog.area")}</FormLabel>
                      {scopedAreas.length > 1 && selectedAreaIds.length > 0 && (
                        <Badge variant="secondary">{selectedAreaIds.length} {t("taskDialog.selected")}</Badge>
                      )}
                    </div>
                    {(() => {
                      if (scopedCandidateIds.length === 0 || scopedAreas.length === 0) {
                        return (
                          <div
                            className="flex min-h-9 w-full flex-wrap items-center gap-1 rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
                            aria-readonly="true"
                            data-testid="task-dialog-area-locked"
                          >
                            {isScopedAreasLoading ? t("taskDialog.loadingArea") : t("taskDialog.inheritedFromGoal")}
                          </div>
                        );
                      }

                      if (scopedAreas.length === 1) {
                        return (
                          <div
                            className="flex min-h-9 w-full flex-wrap items-center gap-1 rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
                            aria-readonly="true"
                            data-testid="task-dialog-area-locked"
                          >
                            {`${scopedAreas[0].icon ? `${scopedAreas[0].icon} ` : ""}${scopedAreas[0].name} (from goal)`}
                          </div>
                        );
                      }

                      return (
                        <Controller
                          control={form.control}
                          name="area_ids"
                          render={({ field }) => (
                            <ScrollArea
                              className="h-28 rounded-md border"
                              data-testid="task-dialog-area-scoped-multi"
                            >
                              <div className="space-y-2 p-3">
                                {scopedAreas.map((area) => {
                                  const checked = (field.value ?? []).includes(area.id);
                                  return (
                                    <label
                                      key={area.id}
                                      className="flex cursor-pointer items-center gap-3 rounded-md px-1 py-1 transition-colors hover:bg-muted/40"
                                      data-testid={`task-dialog-scoped-area-option-${area.id}`}
                                    >
                                      <Checkbox
                                        checked={checked}
                                        onCheckedChange={(next) => {
                                          const nextAreaIds =
                                            next === true
                                              ? Array.from(new Set([...(field.value ?? []), area.id]))
                                              : (field.value ?? []).filter((id) => id !== area.id);
                                          field.onChange(nextAreaIds);
                                        }}
                                      />
                                      <span className="text-sm">
                                        {area.icon ? `${area.icon} ` : ""}{area.name}
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                            </ScrollArea>
                          )}
                        />
                      );
                    })()}
                  </FormItem>
                ) : isProjectScoped ? (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <FormLabel>{t("nav.areas")}</FormLabel>
                      {scopedAreas.length > 0 && (
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            className={buttonVariants({ variant: "outline", size: "sm" })}
                          >
                            {selectedAreaIds.length === 0
                              ? t("taskDialog.selectAreas")
                              : `${selectedAreaIds.length} selected`}
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="w-56 max-h-80">
                            <DropdownMenuItem
                              onSelect={(e) => e.preventDefault()}
                              onClick={() => {
                                form.setValue("area_ids", [], { shouldDirty: true });
                              }}
                            >
                              {t("taskDialog.clearSelection")}
                            </DropdownMenuItem>
                            <div className="max-h-64 overflow-y-auto">
                              {scopedAreas.map((area) => {
                                const isSelected = selectedAreaIds.includes(area.id);
                                return (
                                  <DropdownMenuItem
                                    key={area.id}
                                    onSelect={(e) => e.preventDefault()}
                                    onClick={() => {
                                      const nextAreaIds = isSelected
                                        ? selectedAreaIds.filter((id) => id !== area.id)
                                        : [...selectedAreaIds, area.id];
                                      form.setValue("area_ids", nextAreaIds, { shouldDirty: true });
                                    }}
                                    className="flex items-center gap-2"
                                    data-testid={`task-dialog-scoped-area-option-${area.id}`}
                                  >
                                    <Checkbox checked={isSelected} />
                                    {area.icon ? `${area.icon} ` : ""}
                                    {area.name}
                                  </DropdownMenuItem>
                                );
                              })}
                            </div>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                    {scopedCandidateIds.length === 0 || scopedAreas.length === 0 ? (
                      <div
                        className="flex min-h-9 w-full flex-wrap items-center gap-1 rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
                        aria-readonly="true"
                        data-testid="task-dialog-area-locked"
                      >
                        {isScopedAreasLoading ? t("taskDialog.loadingArea2") : t("taskDialog.inheritedFromProject")}
                      </div>
                    ) : selectedAreaIds.length > 0 ? (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {selectedAreaIds
                          .map((id) => scopedAreas.find((area) => area.id === id))
                          .filter(Boolean)
                          .map((area) => (
                            <Badge
                              key={area!.id}
                              variant="secondary"
                              className="flex items-center gap-1"
                            >
                              {area!.icon ? `${area!.icon} ` : ""}
                              {area!.name}
                              <button
                                type="button"
                                onClick={() => {
                                  const nextAreaIds = selectedAreaIds.filter((id) => id !== area!.id);
                                  form.setValue("area_ids", nextAreaIds, { shouldDirty: true });
                                }}
                                className="ml-1 rounded-full p-0.5 hover:bg-muted"
                              >
                                <X className="size-3" />
                              </button>
                            </Badge>
                          ))}
                      </div>
                    ) : null}
                    <FormMessage>{form.formState.errors.area_ids?.message}</FormMessage>
                  </FormItem>
                ) : (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <FormLabel>{t("nav.areas")}</FormLabel>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          className={buttonVariants({ variant: "outline", size: "sm" })}
                        >
                          {selectedAreaIds.length === 0
                            ? t("taskDialog.selectAreas2")
                            : `${selectedAreaIds.length} selected`}
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="w-56 max-h-80">
                          <DropdownMenuItem
                            onSelect={(e) => e.preventDefault()}
                            onClick={() => {
                              form.setValue("area_ids", [], { shouldDirty: true });
                            }}
                          >
                            {t("taskDialog.clearSelection2")}
                          </DropdownMenuItem>
                          <div className="max-h-64 overflow-y-auto">
                            {visibleAreas.map((area) => {
                              const checked = selectedAreaIds.includes(area.id);
                              return (
                                <DropdownMenuItem
                                  key={area.id}
                                  onSelect={(e) => e.preventDefault()}
                                  onClick={() => {
                                    const nextAreaIds = checked
                                      ? selectedAreaIds.filter((id) => id !== area.id)
                                      : [...selectedAreaIds, area.id];
                                    form.setValue("area_ids", nextAreaIds, { shouldDirty: true });
                                  }}
                                  className="flex items-center gap-2"
                                >
                                  <Checkbox checked={checked} />
                                  {area.icon ? `${area.icon} ` : ""}
                                  {area.name}
                                </DropdownMenuItem>
                              );
                            })}
                          </div>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    {selectedAreaIds.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {selectedAreaIds
                          .map((id) => areas.find((area) => area.id === id))
                          .filter(Boolean)
                          .map((area) => (
                            <Badge
                              key={area!.id}
                              variant="secondary"
                              className="flex items-center gap-1"
                            >
                              {area!.icon ? `${area!.icon} ` : ""}
                              {area!.name}
                              <button
                                type="button"
                                onClick={() => {
                                  const nextAreaIds = selectedAreaIds.filter((id) => id !== area!.id);
                                  form.setValue("area_ids", nextAreaIds, { shouldDirty: true });
                                }}
                                className="ml-1 rounded-full p-0.5 hover:bg-muted"
                              >
                                <X className="size-3" />
                              </button>
                            </Badge>
                          ))}
                      </div>
                    )}
                    <FormMessage>{form.formState.errors.area_ids?.message}</FormMessage>
                  </FormItem>
                )}

                {/* Goals — compact dropdown (replaces ScrollArea) */}
                {isGoalScoped ? (
                  <FormItem>
                    <FormLabel>{t("taskDialog.linkedGoal")}</FormLabel>
                    <div
                      className="flex items-center gap-2 rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
                      data-testid="task-dialog-goal-locked"
                    >
                      {t("taskDialog.lockedToCurrentGoal")}
                      <Badge variant="secondary">{t("taskDialog.n1Linked")}</Badge>
                    </div>
                  </FormItem>
                ) : (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <FormLabel>{t("nav.goals")}</FormLabel>
                      <DropdownMenu>
                        <DropdownMenuTrigger className={buttonVariants({ variant: "outline", size: "sm" })}>
                          {selectedGoalIds.length === 0 ? t("taskDialog.selectGoals") : `${selectedGoalIds.length} selected`}
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="w-56 max-h-80">
                          <DropdownMenuItem onSelect={(e) => e.preventDefault()} onClick={() => form.setValue("goal_ids", [], { shouldDirty: true })}>
                            {t("taskDialog.clearSelection3")}
                          </DropdownMenuItem>
                          <div className="max-h-64 overflow-y-auto">
                            {visibleGoals.length === 0 ? (
                              <div className="px-2 py-1.5 text-sm text-muted-foreground">
                                {isProjectScoped
                                  ? t("taskDialog.noGoalsLinkedToThisProject")
                                  : t("taskDialog.noActiveGoalsAvailable")}
                              </div>
                            ) : (
                              visibleGoals.map((goal) => (
                                <DropdownMenuItem
                                  key={goal.id}
                                  onSelect={(e) => e.preventDefault()}
                                  onClick={() => handleGoalToggle(goal.id, !selectedGoalIds.includes(goal.id))}
                                  className="flex items-center gap-2"
                                >
                                  <Checkbox checked={selectedGoalIds.includes(goal.id)} />
                                  {goal.name}
                                </DropdownMenuItem>
                              ))
                            )}
                          </div>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    {selectedGoalIds.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {selectedGoalIds
                          .map((id) => goals.find((g) => g.id === id))
                          .filter((g): g is NonNullable<typeof g> => Boolean(g))
                          .map((goal) => (
                            <Badge key={goal.id} variant="secondary" className="flex items-center gap-1">
                              {goal.name}
                              <button
                                type="button"
                                onClick={() => handleGoalToggle(goal.id, false)}
                                className="ml-1 rounded-full p-0.5 hover:bg-muted"
                              >
                                <X className="size-3" />
                              </button>
                            </Badge>
                          ))}
                      </div>
                    )}
                    <FormMessage>{form.formState.errors.goal_ids?.message}</FormMessage>
                  </FormItem>
                )}
              </div>

              {/* Row 4: Projects (multi-select, full width) */}
              {isProjectScoped ? (
                <FormItem>
                  <div className="flex items-center justify-between">
                    <FormLabel>{t("taskDialog.project")}</FormLabel>
                    <div
                      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-events-none opacity-60 cursor-default")}
                      aria-readonly="true"
                      data-testid="task-dialog-project-locked"
                    >
                      {projectScoped?.projectName ?? t("taskDialog.inheritedFromProject2")}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Badge variant="secondary" className="flex items-center gap-1">
                      {projectScoped?.projectName ?? t("taskDialog.inheritedFromProject3")}
                    </Badge>
                  </div>
                </FormItem>
              ) : (
                <FormItem>
                  <div className="flex items-center justify-between">
                    <FormLabel>{t("nav.projects")}</FormLabel>
                    <DropdownMenu>
                      <DropdownMenuTrigger className={buttonVariants({ variant: "outline", size: "sm" })}>
                        {selectedProjectIds.length === 0
                          ? t("taskDialog.selectProjects")
                          : `${selectedProjectIds.length} selected`}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-56 max-h-80">
                        <DropdownMenuItem
                          onSelect={(e) => e.preventDefault()}
                          onClick={() => {
                            form.setValue("project_ids", [], { shouldDirty: true, shouldTouch: true, shouldValidate: true });
                          }}
                        >
                          {t("taskDialog.clearSelection4")}
                        </DropdownMenuItem>
                        <div className="max-h-64 overflow-y-auto">
                          {filteredProjects.length === 0 ? (
                            <div className="px-2 py-1.5 text-sm text-muted-foreground">{t("taskDialog.noProjectsAvailable")}</div>
                          ) : filteredProjects.map((project) => {
                            const isSelected = selectedProjectIds.includes(project.id);
                            return (
                              <DropdownMenuItem
                                key={project.id}
                                onSelect={(e) => e.preventDefault()}
                                onClick={() => {
                                  const nextIds = isSelected
                                    ? selectedProjectIds.filter((id) => id !== project.id)
                                    : [...selectedProjectIds, project.id];
                                  form.setValue("project_ids", nextIds, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
                                }}
                                className="flex items-center gap-2"
                              >
                                <Checkbox checked={isSelected} />
                                {project.name}
                              </DropdownMenuItem>
                            );
                          })}
                        </div>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  {selectedProjectIds.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {selectedProjectIds
                        .map((id) => projectById.get(id))
                        .filter((p): p is NonNullable<typeof p> => Boolean(p))
                        .map((project) => (
                          <Badge key={project.id} variant="secondary" className="flex items-center gap-1">
                            {project.name}
                            <button
                              type="button"
                              onClick={() => {
                                const nextIds = selectedProjectIds.filter((id) => id !== project.id);
                                form.setValue("project_ids", nextIds, { shouldDirty: true, shouldTouch: true, shouldValidate: true });
                              }}
                              className="ml-1 rounded-full p-0.5 hover:bg-muted"
                            >
                              <X className="size-3" />
                            </button>
                            </Badge>
                        ))}
                    </div>
                  )}
                  <FormMessage>{form.formState.errors.project_ids?.message}</FormMessage>
                </FormItem>
              )}

              <div className="flex flex-wrap items-center gap-6 pt-1">
                <Controller
                  control={form.control}
                  name="is_focused"
                  render={({ field }) => (
                    <label
                      htmlFor="task-dialog-is-focused"
                      className="flex cursor-pointer items-center gap-2"
                    >
                      <Checkbox
                        id="task-dialog-is-focused"
                        checked={field.value}
                        onCheckedChange={(checked) => field.onChange(checked === true)}
                      />
                      <span className="text-sm font-normal">{t("tasks.tabs.focus")}</span>
                    </label>
                  )}
                />

                <Controller
                  control={form.control}
                  name="is_important"
                  render={({ field }) => (
                    <label
                      htmlFor="task-dialog-is-important"
                      className="flex cursor-pointer items-center gap-2"
                    >
                      <Checkbox
                        id="task-dialog-is-important"
                        checked={field.value}
                        onCheckedChange={(checked) => field.onChange(checked === true)}
                      />
                      <span className="text-sm font-normal">{t("taskDialog.important")}</span>
                    </label>
                  )}
                />

                <Controller
                  control={form.control}
                  name="is_urgent"
                  render={({ field }) => (
                    <label
                      htmlFor="task-dialog-is-urgent"
                      className="flex cursor-pointer items-center gap-2"
                    >
                      <Checkbox
                        id="task-dialog-is-urgent"
                        checked={field.value}
                        onCheckedChange={(checked) => field.onChange(checked === true)}
                      />
                      <span className="text-sm font-normal">{t("taskDialog.urgent")}</span>
                    </label>
                  )}
                />
              </div>

              <Controller
                control={form.control}
                name="is_recurring"
                render={({ field }) => (
                  <label
                    htmlFor="task-dialog-is-recurring"
                    className="flex cursor-pointer items-center gap-2 pt-1"
                  >
                    <Checkbox
                      id="task-dialog-is-recurring"
                      checked={field.value}
                      onCheckedChange={(checked) => field.onChange(checked === true)}
                    />
                    <span className="text-sm font-normal">{t("taskDialog.makeThisTaskRecurring")}</span>
                  </label>
                )}
              />

              {isRecurring && (
                <div
                  className="grid gap-4 rounded-xl border border-border bg-muted/30 p-4"
                  data-testid="task-dialog-recurrence-panel"
                >
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <FormItem>
                      <FormLabel>{t("taskDialog.repeatEvery")}</FormLabel>
                      <Input
                        type="number"
                        min={1}
                        data-testid="task-dialog-repeat-every-input"
                        aria-label={t("taskDialog.repeatEvery")}
                        value={repeatEvery ?? ""}
                        onChange={(event) => {
                          const raw = event.target.value;
                          form.setValue(
                            "repeat_every",
                            raw === "" ? null : Number(raw),
                            { shouldDirty: true, shouldTouch: true, shouldValidate: true },
                          );
                        }}
                      />
                      <FormMessage>{form.formState.errors.repeat_every?.message}</FormMessage>
                    </FormItem>

                    <FormItem>
                      <FormLabel>{t("taskDialog.repeatCycle")}</FormLabel>
                      <Controller
                        control={form.control}
                        name="repeat_cycle"
                        render={({ field }) => (
                          <Select
                            onValueChange={field.onChange}
                            value={field.value ?? ""}
                          >
                            <FormControl>
                              <SelectTrigger aria-label={t("taskDialog.repeatCycle")} className="w-full h-12">
                                <SelectValue placeholder={t("taskDialog.selectRepeatCycle")} />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent>
                              {TASK_REPEAT_CYCLE_OPTIONS.map((option) => (
                                <SelectItem key={option.value} value={option.value}>
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                      <FormMessage>{form.formState.errors.repeat_cycle?.message}</FormMessage>
                    </FormItem>
                  </div>

                  <FormItem>
                    <FormLabel>{t("taskDialog.nextDueDate")}</FormLabel>
                    <div
                      className="flex h-12 w-full items-center rounded-md border border-input bg-muted/40 px-3 text-sm text-muted-foreground"
                      data-testid="task-dialog-next-due-date-preview"
                    >
                      {nextDueDatePreview ||
                        t("taskDialog.setDueDateRepeatEveryAndRepeatCycleToPrevi")}
                    </div>
                  </FormItem>
                </div>
              )}
            </details>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {task && (onArchiveToggle || onDelete) && (
                <span>
                  <TaskArchiveToggle
                    isArchived={task.is_archived}
                    mode="detail"
                    disabled={isPending}
                    onClick={() => {
                      if (onArchiveToggle) {
                        onArchiveToggle(task);
                      } else {
                        onDelete!(task.id);
                      }
                      onOpenChange(false);
                    }}
                  />
                </span>
              )}
              {task && task.is_archived && onPermanentDelete && (
                <DeleteEntityPopover
                  variant="detail"
                  entityLabel="task"
                  entityName={task.name}
                  requireTypedConfirmation={false}
                  disabled={isPending}
                  onConfirm={() => {
                    onPermanentDelete(task.id);
                    onOpenChange(false);
                  }}
                />
              )}
              <div className="ms-auto flex flex-wrap gap-3 [&_button]:min-h-10">
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
                  {t("action.cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={isPending}
                  onClick={(event) => {
                    event.preventDefault();
                    void handleSubmit();
                  }}
                >
                  {isPending ? "Saving..." : task ? t("taskDialog.updateTask") : t("taskDialog.createTask2")}
                </Button>
              </div>
            </div>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
