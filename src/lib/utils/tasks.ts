import type { Task } from "@/lib/types/domain.types";
import { TASK_STATUS, type TaskStatus } from "@/lib/utils/constants";

export const TASK_VIEW = {
  ALL: "all",
  INBOX: "inbox",
  UPCOMING: "upcoming",
  OVERDUE: "overdue",
  COMPLETED: "completed",
  FOCUS: "focus",
  SMART_PRIORITY: "smart",
  CALENDAR: "calendar",
  BY_AREA: "by-area",
  BY_GOAL: "by-goal",
  BY_PROJECT: "by-project",
  ARCHIVE: "archive",
} as const;

export type TaskView = (typeof TASK_VIEW)[keyof typeof TASK_VIEW];
export type TaskTimingFilter = "overdue" | "upcoming";

export interface TaskViewFilters {
  completedOnly?: boolean;
  focusOnly?: boolean;
  includeArchived: boolean;
  includeCompleted: boolean;
  sortBy?: "smart_priority";
  status?: TaskStatus;
  timing?: TaskTimingFilter;
}

export interface TaskCounts {
  all: number;
  calendar: number;
  completed: number;
  focus: number;
  inbox: number;
  overdue: number;
  smartPriority: number;
  upcoming: number;
}

function parseDateOnly(value: string): Date {
  const [year, month, day] = value.split("T")[0].split("-").map(Number);
  return new Date(year, month - 1, day);
}

function startOfToday(): Date {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

export function isTaskOverdue(task: Task, today: Date = startOfToday()): boolean {
  if (task.is_archived || task.is_completed || !task.due_date) {
    return false;
  }

  return parseDateOnly(task.due_date).getTime() < today.getTime();
}

export function isTaskUpcoming(task: Task, today: Date = startOfToday()): boolean {
  if (task.is_archived || task.is_completed || !task.due_date) {
    return false;
  }

  return parseDateOnly(task.due_date).getTime() >= today.getTime();
}

export function getTaskFiltersForView(view: TaskView): TaskViewFilters {
  switch (view) {
    case TASK_VIEW.INBOX:
      return { includeArchived: false, includeCompleted: false, status: TASK_STATUS.INBOX };
    case TASK_VIEW.UPCOMING:
      return { includeArchived: false, includeCompleted: false, timing: "upcoming" };
    case TASK_VIEW.OVERDUE:
      return { includeArchived: false, includeCompleted: false, timing: "overdue" };
    case TASK_VIEW.COMPLETED:
      return { includeArchived: false, includeCompleted: true, completedOnly: true };
    case TASK_VIEW.FOCUS:
      return { includeArchived: false, includeCompleted: false, focusOnly: true };
    case TASK_VIEW.SMART_PRIORITY:
      return { includeArchived: false, includeCompleted: false, sortBy: "smart_priority" };
    case TASK_VIEW.CALENDAR:
      return { includeArchived: false, includeCompleted: false, timing: "upcoming" };
    case TASK_VIEW.ALL:
    default:
      return { includeArchived: false, includeCompleted: true };
  }
}

export function getTaskViewFromFilters(filters: TaskViewFilters): TaskView {
  if (filters.completedOnly) {
    return TASK_VIEW.COMPLETED;
  }

  if (filters.focusOnly) {
    return TASK_VIEW.FOCUS;
  }

  if (filters.status === TASK_STATUS.INBOX) {
    return TASK_VIEW.INBOX;
  }

  if (filters.timing === "overdue") {
    return TASK_VIEW.OVERDUE;
  }

  if (filters.sortBy === "smart_priority") {
    return TASK_VIEW.SMART_PRIORITY;
  }

  return TASK_VIEW.ALL;
}

export function getVisibleTasks(tasks: Task[], view: TaskView): Task[] {
  const today = startOfToday();
  const filters = getTaskFiltersForView(view);
  let visibleTasks = tasks.filter((task) => {
    if (!filters.includeArchived && task.is_archived) {
      return false;
    }

    if (!filters.includeCompleted && task.is_completed) {
      return false;
    }

    if (filters.completedOnly) {
      return task.is_completed && !task.is_archived;
    }

    if (filters.focusOnly) {
      return task.is_focused && !task.is_completed && !task.is_archived;
    }

    if (filters.status) {
      return task.status === filters.status && !task.is_completed && !task.is_archived;
    }

    if (view === TASK_VIEW.CALENDAR) {
      return Boolean(task.due_date && !task.is_completed && !task.is_archived);
    }

    if (filters.timing === "overdue") {
      return isTaskOverdue(task, today);
    }

    if (filters.timing === "upcoming") {
      return isTaskUpcoming(task, today);
    }

    return true;
  });

  if (filters.sortBy === "smart_priority") {
    visibleTasks = [...visibleTasks].sort((left, right) => {
      if (right.smart_priority !== left.smart_priority) {
        return right.smart_priority - left.smart_priority;
      }

      if (!left.due_date && !right.due_date) {
        return left.name.localeCompare(right.name);
      }

      if (!left.due_date) {
        return 1;
      }

      if (!right.due_date) {
        return -1;
      }

      return parseDateOnly(left.due_date).getTime() - parseDateOnly(right.due_date).getTime();
    });
  }

  return visibleTasks;
}

export function getTaskLinkedAreaIds(task: Task): string[] {
  if (task.linkedAreaIds && task.linkedAreaIds.length > 0) {
    return task.linkedAreaIds;
  }
  return task.area_id ? [task.area_id] : [];
}

export function taskMatchesAreaId(task: Task, areaId: string): boolean {
  return getTaskLinkedAreaIds(task).includes(areaId);
}

export function getTaskLinkedGoalIds(task: Task): string[] {
  return task.linkedGoalIds ?? [];
}

export function taskMatchesGoalId(task: Task, goalId: string): boolean {
  return getTaskLinkedGoalIds(task).includes(goalId);
}

export function getTaskLinkedProjectIds(task: Task): string[] {
  if (task.linkedProjectIds && task.linkedProjectIds.length > 0) {
    return task.linkedProjectIds;
  }
  return task.project_id ? [task.project_id] : [];
}

export function taskMatchesProjectId(task: Task, projectId: string): boolean {
  return getTaskLinkedProjectIds(task).includes(projectId);
}

export function getTaskCounts(tasks: Task[]): TaskCounts {
  const today = startOfToday().getTime();
  const counts: TaskCounts = {
    all: 0, calendar: 0, completed: 0, focus: 0,
    inbox: 0, overdue: 0, smartPriority: 0, upcoming: 0,
  };

  // Count memberships directly. Only the visible Smart Priority list needs sorting.
  for (const task of tasks) {
    if (task.is_archived) continue;
    counts.all++;
    if (task.is_completed) {
      counts.completed++;
      continue;
    }

    counts.smartPriority++;
    if (task.is_focused) counts.focus++;
    if (task.status === TASK_STATUS.INBOX) counts.inbox++;
    if (task.due_date) {
      counts.calendar++;
      const due = parseDateOnly(task.due_date).getTime();
      // An invalid date belongs to neither timing filter.
      if (due < today) counts.overdue++;
      if (due >= today) counts.upcoming++;
    }
  }
  return counts;
}

export function getTaskLinkedAreaNames(
  task: Task,
  areaNames: Map<string, string>,
): string[] {
  return getTaskLinkedAreaIds(task)
    .map((id) => areaNames.get(id))
    .filter((n): n is string => Boolean(n));
}

export function getTaskLinkedAreaIcons(
  task: Task,
  areaIcons: Map<string, string | null>,
): (string | null)[] {
  return getTaskLinkedAreaIds(task).map((id) => areaIcons.get(id) ?? null);
}

export function getTaskLinkedGoalNames(
  task: Task,
  goalNames: Map<string, string>,
): string[] {
  return getTaskLinkedGoalIds(task)
    .map((id) => goalNames.get(id))
    .filter((n): n is string => Boolean(n));
}

export function getTaskLinkedProjectNames(
  task: Task,
  projectNames: Map<string, string>,
): string[] {
  return getTaskLinkedProjectIds(task)
    .map((id) => projectNames.get(id))
    .filter((n): n is string => Boolean(n));
}
