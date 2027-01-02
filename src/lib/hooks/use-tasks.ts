import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useAuth } from "@/components/providers/auth-provider";
import { TASK_STATUS } from "@/lib/utils/constants";
import { deriveTaskStatus } from "@/lib/utils/status-routing";
import { AREAS_QUERY_KEY, AREA_DETAIL_QUERY_KEY } from "@/lib/hooks/use-areas";
import { CONTACTS_QUERY_KEY } from "@/lib/hooks/use-contacts";
import { GOAL_DETAIL_QUERY_KEY } from "@/lib/hooks/use-goal-detail";
import { GOALS_QUERY_KEY } from "@/lib/hooks/use-goals";
import { PROJECTS_QUERY_KEY } from "@/lib/hooks/use-projects";
import { DASHBOARD_QUERY_KEY } from "@/lib/services/dashboard.service";
import { type AreaDetailData } from "@/lib/hooks/use-area-detail";
import { taskService } from "../services/task.service";
import { entityLimitToastMessage } from "@/lib/entity-limit";
import { CreateTaskInput, Task, UpdateTaskInput } from "../types/domain.types";

export const TASKS_QUERY_KEY = "tasks";

export function invalidateTaskGraph(queryClient: ReturnType<typeof useQueryClient>): Promise<unknown[]> {
  // Derived-progress list caches (areas/goals/projects) need refetchType: "all" because the
  // global query-provider sets refetchOnMount: false — without it, invalidated-but-inactive
  // queries stay stale until manual refresh when the user navigates back.
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [TASKS_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [AREAS_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [PROJECTS_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [CONTACTS_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [DASHBOARD_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY] }),
  ]);
}

// Narrow invalidation for mutations that don't affect area/goal/project counts
function invalidateTaskCoreGraph(
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<unknown[]> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [TASKS_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [DASHBOARD_QUERY_KEY] }),
  ]);
}

export function useTasks(options?: { enabled?: boolean }) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [TASKS_QUERY_KEY],
    queryFn: () => taskService.list(user!.id),
    enabled: !!user && (options?.enabled ?? true),
  });
}

/**
 * Lists tasks where `is_archived = true`. Used by the Archive tab on the
 * tasks page so that archived tasks remain visible after archival.
 *
 * `useTasks()` filters archived tasks out at the service layer, so the
 * archive tab cannot derive its data from that cache.
 */
export function useArchivedTasks(options?: { enabled?: boolean }) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [TASKS_QUERY_KEY, "archived"],
    queryFn: () => taskService.listArchived(user!.id),
    enabled: !!user && (options?.enabled ?? true),
  });
}

export function useTask(id: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [TASKS_QUERY_KEY, id],
    queryFn: () => taskService.getById(user!.id, id),
    enabled: !!user && !!id,
  });
}

export function useTaskWithRelations(id: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [TASKS_QUERY_KEY, "relations", id],
    queryFn: () => taskService.getWithRelations(user!.id, id),
    enabled: !!user && !!id,
  });
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: CreateTaskInput) => taskService.create(user!.id, input),
    onSuccess: async () => {
      await invalidateTaskGraph(queryClient);
      queryClient.invalidateQueries({ queryKey: ["goal-detail"] });
      toast.success("Task created");
    },
    onError: (error: Error) => {
      toast.error(entityLimitToastMessage(error, "Failed to create task"));
    },
  });
}

// Undo only fields still showing the rejected value. Other rows and edits
// made after the snapshot must survive a failed calendar drop or inline edit.
export function undoTaskEdit(rows: Task[], previous: Task[], id: string, input: UpdateTaskInput) {
  const before = previous.find((row) => row.id === id);
  if (!before) return rows;
  return rows.map((row) => {
    if (row.id !== id) return row;
    const restored = { ...row };
    for (const [key, value] of Object.entries(input)) {
      if (Reflect.get(row, key) !== value) continue;
      if (key in before) Reflect.set(restored, key, Reflect.get(before, key));
      else Reflect.deleteProperty(restored, key);
    }
    return restored;
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTaskInput }) =>
      taskService.update(user!.id, id, input),
    // Optimistic update: patch every tasks-list cache with the incoming
    // changes BEFORE the server roundtrip. Without this, the calendar view
    // keeps the task on its old date until the post-mutation refetch
    // arrives, which manifests as a "snap back" for ~50-300ms after a drop.
    onMutate: async ({ id, input }) => {
      await queryClient.cancelQueries({ queryKey: [TASKS_QUERY_KEY] });
      const previousData = queryClient.getQueriesData<Task[]>({
        queryKey: [TASKS_QUERY_KEY],
      });

      queryClient.setQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] }, (old) => {
        if (!Array.isArray(old)) {
          return old;
        }
        return old.map((task) => (task.id === id ? { ...task, ...input } : task));
      });

      return { previousData };
    },
    onError: (error: Error, { id, input }, context) => {
      for (const [key, previous] of context?.previousData ?? []) {
        if (!Array.isArray(previous)) continue;
        queryClient.setQueryData<Task[]>(key, (rows) =>
          Array.isArray(rows) ? undoTaskEdit(rows, previous, id, input) : rows,
        );
      }
      toast.error(error.message || "Failed to update task");
    },
    onSettled: () => {
      void invalidateTaskCoreGraph(queryClient);
      queryClient.invalidateQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
    },
  });
}

/** @deprecated Use `useArchiveTask` instead. Kept as alias for backwards compat. */
export function useDeleteTask() {
  return useArchiveTask();
}

export function useArchiveTask() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => taskService.archive(user!.id, id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
      const previousAreaDetails = queryClient.getQueriesData<AreaDetailData | undefined>({
        queryKey: [AREA_DETAIL_QUERY_KEY],
      });

      // Optimistically move the task from active to archived in area-detail caches.
      queryClient.setQueriesData<AreaDetailData>({ queryKey: [AREA_DETAIL_QUERY_KEY] }, (current) => {
        if (!current) return current;
        const active = current.tasks.filter((t) => t.id !== id);
        const archived = current.archivedTasks.find((t) => t.id === id)
          ? current.archivedTasks
          : [...current.archivedTasks, { ...current.tasks.find((t) => t.id === id), is_archived: true } as Task];
        return { ...current, tasks: active, archivedTasks: archived };
      });

      return { previousAreaDetails };
    },
    onSuccess: async () => {
      await invalidateTaskGraph(queryClient);
      toast.success("Task archived");
    },
    onError: (error: Error, _id, context) => {
      context?.previousAreaDetails.forEach(([queryKey, data]) => {
        queryClient.setQueryData(queryKey, data);
      });
      toast.error(error.message || "Failed to archive task");
    },
  });
}

export function useRestoreTask() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => taskService.restore(user!.id, id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
      const previousAreaDetails = queryClient.getQueriesData<AreaDetailData | undefined>({
        queryKey: [AREA_DETAIL_QUERY_KEY],
      });

      // Optimistically move the task from archived back to active in area-detail caches.
      queryClient.setQueriesData<AreaDetailData>({ queryKey: [AREA_DETAIL_QUERY_KEY] }, (current) => {
        if (!current) return current;
        const archived = current.archivedTasks.filter((t) => t.id !== id);
        const restored = { ...current.archivedTasks.find((t) => t.id === id), is_archived: false } as Task;
        const active = current.tasks.find((t) => t.id === id) ? current.tasks : [...current.tasks, restored];
        return { ...current, tasks: active, archivedTasks: archived };
      });

      return { previousAreaDetails };
    },
    onSuccess: async () => {
      await invalidateTaskGraph(queryClient);
      toast.success("Task restored");
    },
    onError: (error: Error, _id, context) => {
      context?.previousAreaDetails.forEach(([queryKey, data]) => {
        queryClient.setQueryData(queryKey, data);
      });
      toast.error(error.message || "Failed to restore task");
    },
  });
}

export function usePermanentDeleteTask() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => taskService.permanentDelete(user!.id, id),
    onSuccess: async () => {
      await invalidateTaskGraph(queryClient);
      toast.success("Task permanently deleted");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to delete task");
    },
  });
}

export function useCompleteTask() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => taskService.complete(user!.id, id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: [TASKS_QUERY_KEY] });
      const previousData = queryClient.getQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] });

      queryClient.setQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] }, (old) => {
        if (!Array.isArray(old)) {
          return old;
        }

        return old.map((task) =>
          task.id === id
            ? {
                ...task,
                completed_at: new Date().toISOString(),
                is_completed: true,
                status: TASK_STATUS.COMPLETED,
              }
            : task,
        );
      });

      return { previousData };
    },
    onSuccess: (result, id) => {
      toast.success("Task completed", {
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await taskService.undoComplete(user!.id, id, result.spawnedTaskId);
              await invalidateTaskGraph(queryClient);
              toast.success("Task restored");
            } catch {
              toast.error("Failed to undo");
            }
          },
        },
      });
    },
    onError: (_error, _id, context) => {
      if (context?.previousData) {
        context.previousData.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }

      toast.error("Failed to complete task");
    },
    onSettled: async () => {
      await invalidateTaskGraph(queryClient);
      queryClient.invalidateQueries({ queryKey: ["goal-detail"] });
    },
  });
}

/**
 * Mark a task as not completed.
 *
 * For recurring tasks, the service layer also deletes the live spawned
 * child (the next instance queued by the most recent `complete()` call) by
 * looking it up via `recurrence_source_task_id`. Callers do not need to
 * know the spawned child's id — that is the service's job. This hook
 * supersedes the older "undo via spawnedTaskId" path used by the toast
 * Undo action; the page-level toggle is now safe to use for any
 * uncheck.
 */
export function useUncompleteTask() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => taskService.uncomplete(user!.id, id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: [TASKS_QUERY_KEY] });
      const previousData = queryClient.getQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] });

      queryClient.setQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] }, (old) => {
        if (!Array.isArray(old)) return old;
        return old.map((task) =>
          task.id === id
            ? {
                ...task,
                completed_at: null,
                is_completed: false,
                status:
                  task.previous_status ??
                  deriveTaskStatus({
                    area_ids: task.linkedAreaIds,
                    goal_ids: task.linkedGoalIds,
                    project_ids: task.linkedProjectIds,
                  }),
              }
            : task,
        );
      });

      return { previousData };
    },
    onError: (_error, _id, context) => {
      if (context?.previousData) {
        context.previousData.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
      toast.error("Failed to restore task");
    },
    onSettled: async () => {
      await invalidateTaskGraph(queryClient);
      queryClient.invalidateQueries({ queryKey: ["goal-detail"] });
    },
  });
}

export function useFocusTask() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ id, is_focused }: { id: string; is_focused: boolean }) =>
      taskService.update(user!.id, id, { is_focused }),
    onMutate: async ({ id, is_focused }) => {
      await queryClient.cancelQueries({ queryKey: [TASKS_QUERY_KEY] });
      await queryClient.cancelQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
      await queryClient.cancelQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY] });
      const previousData = queryClient.getQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] });
      const previousAreaDetailData = queryClient.getQueriesData<unknown>({ queryKey: [AREA_DETAIL_QUERY_KEY] });
      const previousGoalDetailData = queryClient.getQueriesData<unknown>({ queryKey: [GOAL_DETAIL_QUERY_KEY] });

      queryClient.setQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] }, (old) => {
        if (!Array.isArray(old)) {
          return old;
        }

        return old.map((task) => (task.id === id ? { ...task, is_focused } : task));
      });

      // Optimistically update the area-detail cache so the focus icon
      // updates instantly on the area detail page.
      queryClient.setQueriesData<{ tasks?: Task[]; archivedTasks?: Task[] } | undefined>(
        { queryKey: [AREA_DETAIL_QUERY_KEY] },
        (old) => {
          if (!old) return old;
          const patchTask = (t: Task) => (t.id === id ? { ...t, is_focused } : t);
          return {
            ...old,
            tasks: old.tasks ? old.tasks.map(patchTask) : old.tasks,
            archivedTasks: old.archivedTasks ? old.archivedTasks.map(patchTask) : old.archivedTasks,
          };
        },
      );

      // Mirror the same patch into the goal-detail cache. Without this,
      // toggling Focus on the goal detail page does not flip the icon
      // until a manual refresh, because goalData.tasks is the only source
      // of truth on that page.
      queryClient.setQueriesData<{ tasks?: Task[] } | undefined>(
        { queryKey: [GOAL_DETAIL_QUERY_KEY] },
        (old) => {
          if (!old) return old;
          const patchTask = (t: Task) => (t.id === id ? { ...t, is_focused } : t);
          return {
            ...old,
            tasks: old.tasks ? old.tasks.map(patchTask) : old.tasks,
          };
        },
      );

      return { previousData, previousAreaDetailData, previousGoalDetailData };
    },
    onError: (error: Error, { id, is_focused }, context) => {
      for (const [key, previous] of context?.previousData ?? []) {
        if (!Array.isArray(previous)) continue;
        queryClient.setQueryData<Task[]>(key, (rows) =>
          Array.isArray(rows) ? undoTaskEdit(rows, previous, id, { is_focused }) : rows,
        );
      }
      type Parent = { tasks?: Task[]; archivedTasks?: Task[] };
      for (const [key, previous] of [
        ...(context?.previousAreaDetailData ?? []),
        ...(context?.previousGoalDetailData ?? []),
      ]) {
        queryClient.setQueryData<Parent>(key, (current) => {
          if (!current || !previous) return current;
          const next = { ...current };
          for (const field of ["tasks", "archivedTasks"] as const) {
            const before = (previous as Parent)[field];
            if (current[field] && before) next[field] = undoTaskEdit(current[field], before, id, { is_focused });
          }
          return next;
        });
      }
      toast.error(error.message || "Failed to update focus");
    },
    onSettled: () => {
      void invalidateTaskCoreGraph(queryClient);
      queryClient.invalidateQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
    },
  });
}

export function useTasksByGoal(goalId: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [TASKS_QUERY_KEY, "byGoal", user?.id ?? null, goalId],
    queryFn: () => taskService.listByGoal(user!.id, goalId),
    enabled: !!user && !!goalId,
  });
}

export function useCompleteTaskWithGoalRefresh() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => taskService.complete(user!.id, id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: [TASKS_QUERY_KEY] });
      const previousData = queryClient.getQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] });

      queryClient.setQueriesData<Task[]>({ queryKey: [TASKS_QUERY_KEY] }, (old) => {
        if (!Array.isArray(old)) {
          return old;
        }

        return old.map((task) =>
          task.id === id
            ? {
                ...task,
                completed_at: new Date().toISOString(),
                is_completed: true,
                status: TASK_STATUS.COMPLETED,
              }
            : task,
        );
      });

      return { previousData };
    },
    onSuccess: (result, id) => {
      toast.success("Task completed", {
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await taskService.undoComplete(user!.id, id, result.spawnedTaskId);
              await invalidateTaskGraph(queryClient);
              toast.success("Task restored");
            } catch {
              toast.error("Failed to undo");
            }
          },
        },
      });
    },
    onError: (_error, _id, context) => {
      if (context?.previousData) {
        context.previousData.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }

      toast.error("Failed to complete task");
    },
    onSettled: async () => {
      await invalidateTaskGraph(queryClient);
      queryClient.invalidateQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
    },
  });
}
