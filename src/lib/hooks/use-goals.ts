import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useAuth } from "@/components/providers/auth-provider";
import { AREAS_QUERY_KEY, AREA_DETAIL_QUERY_KEY } from "@/lib/hooks/use-areas";
import {
  GOAL_DETAIL_QUERY_KEY,
  type GoalDetailData,
} from "@/lib/hooks/use-goal-detail";
import { type AreaDetailData } from "@/lib/hooks/use-area-detail";

import { goalService } from "../services/goal.service";
import { entityLimitToastMessage } from "@/lib/entity-limit";
import { CreateGoalInput, Goal, UpdateGoalInput } from "../types/domain.types";
import {
  calculateGoalProgress,
  mergeGoalIntoFilteredList,
  type GoalListFilters,
  type GoalStatusFilter,
  type GoalTermFilter,
} from "../utils/goals";

export const GOALS_QUERY_KEY = "goals";

function invalidateGoalGraph(
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<unknown[]> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [AREAS_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] }),
  ]);
}

// Narrow invalidation for mutations that don't affect area counts
function invalidateGoalCoreGraph(
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<unknown[]> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY] }),
  ]);
}

interface GoalMutationContext {
  applied?: Partial<Goal>;
  goalId: string;
  previousGoalDetails: Array<[readonly unknown[], GoalDetailData | undefined]>;
  previousGoals: Array<[readonly unknown[], Goal | Goal[] | undefined]>;
  previousAreaDetails: Array<[readonly unknown[], AreaDetailData | undefined]>;
}

type GoalPatch = Partial<Goal> & { area_ids?: string[] };

function patchGoalCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  nextGoal: Goal,
  previousGoals: Array<[readonly unknown[], Goal | Goal[] | undefined]>,
): void {
  for (const [queryKey, data] of previousGoals) {
    if (Array.isArray(data)) {
      const filters =
        typeof queryKey[1] === "object" && queryKey[1] !== null
          ? (queryKey[1] as GoalListFilters)
          : {};
      queryClient.setQueryData(queryKey, mergeGoalIntoFilteredList(data, nextGoal, filters));
      continue;
    }

    if (data?.id === nextGoal.id) {
      queryClient.setQueryData(queryKey, nextGoal);
    }
  }

  queryClient.setQueriesData<GoalDetailData | undefined>(
    { queryKey: [GOAL_DETAIL_QUERY_KEY] },
    (current) => {
      if (!current || current.goal.id !== nextGoal.id) {
        return current;
      }

      return {
        ...current,
        goal: nextGoal,
      };
    },
  );
}

function syncResolvedGoalCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  nextGoal: Goal,
): void {
  patchGoalCaches(
    queryClient,
    nextGoal,
    queryClient.getQueriesData<Goal | Goal[] | undefined>({
      queryKey: [GOALS_QUERY_KEY],
    }),
  );
}

async function optimisticallyPatchGoal(
  queryClient: ReturnType<typeof useQueryClient>,
  goalId: string,
  patch: GoalPatch,
): Promise<GoalMutationContext> {
  await Promise.all([
    queryClient.cancelQueries({ queryKey: [GOALS_QUERY_KEY] }),
    queryClient.cancelQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY] }),
    queryClient.cancelQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] }),
  ]);

  const previousGoals = queryClient.getQueriesData<Goal | Goal[] | undefined>({
    queryKey: [GOALS_QUERY_KEY],
  });
  const previousGoalDetails = queryClient.getQueriesData<GoalDetailData | undefined>({
    queryKey: [GOAL_DETAIL_QUERY_KEY],
  });
  const previousAreaDetails = queryClient.getQueriesData<AreaDetailData | undefined>({
    queryKey: [AREA_DETAIL_QUERY_KEY],
  });
  const goalDetailData = previousGoalDetails.find(([, data]) => data?.goal.id === goalId)?.[1];

  const cachedSingleGoal = previousGoals
    .map(([, data]) => data)
    .find((data): data is Goal => !Array.isArray(data) && data?.id === goalId);
  const cachedListGoal = previousGoals
    .flatMap(([, data]) => (Array.isArray(data) ? data : []))
    .find((goal) => goal.id === goalId);
  const currentGoal: Goal | undefined = goalDetailData?.goal ?? cachedSingleGoal ?? cachedListGoal;

  if (!currentGoal) {
    return {
      goalId,
      previousGoalDetails,
      previousGoals,
      previousAreaDetails,
    };
  }

  const nextPatch: Partial<Goal> = { ...patch };
  if (patch.area_ids !== undefined) {
    nextPatch.linkedAreaIds = [...patch.area_ids];
    nextPatch.area_id = patch.area_ids[0] ?? null;
    delete (nextPatch as GoalPatch).area_ids;
  }
  if (patch.is_completed === true && patch.progress === undefined) {
    nextPatch.progress = 100;
  } else if (patch.is_completed === false && patch.progress === undefined && goalDetailData) {
    nextPatch.progress = calculateGoalProgress(
      { ...currentGoal, is_completed: false, progress: 0 },
      goalDetailData.projects,
      goalDetailData.tasks,
      goalDetailData.notes,
      goalDetailData.resources,
    );
  } else if (patch.is_completed === false && patch.progress === undefined) {
    nextPatch.progress = 0;
  }

  const nextGoal: Goal = {
    ...currentGoal,
    ...nextPatch,
  };

  patchGoalCaches(queryClient, nextGoal, previousGoals);

  // Also patch area-detail caches so linked-area pages reflect the change
  // immediately (e.g. goals moving between active/archived/inactive tabs).
  queryClient.setQueriesData<AreaDetailData>({ queryKey: [AREA_DETAIL_QUERY_KEY] }, (current) => {
    if (!current) return current;
    const patchGoalInList = (goals: Goal[]) =>
      goals.map((g) => (g.id === goalId ? { ...g, ...nextPatch } : g));
    return {
      ...current,
      goals: patchGoalInList(current.goals),
      allGoals: patchGoalInList(current.allGoals),
    };
  });

  return {
    goalId,
    applied: nextPatch,
    previousGoalDetails,
    previousGoals,
    previousAreaDetails,
  };
}

function restoreGoalCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  context?: GoalMutationContext,
): void {
  if (!context?.applied) return;
  const id = context.goalId;
  const fields = Object.entries(context.applied);
  const undo = (current: Goal, previous: Goal) => {
    const next = { ...current };
    for (const [field, applied] of fields) {
      const value = Reflect.get(current, field);
      const matches = value === applied || (Array.isArray(value) && Array.isArray(applied) &&
        value.length === applied.length && value.every((item, i) => item === applied[i]));
      if (matches) Reflect.set(next, field, Reflect.get(previous, field));
    }
    return next;
  };
  const restoreRow = (current: Goal[], previous: Goal[]) => {
    const old = previous.find((goal) => goal.id === id);
    const row = current.find((goal) => goal.id === id);
    if (row && old) return current.map((goal) => goal.id === id ? undo(goal, old) : goal);
    const rows = current.filter((goal) => goal.id !== id);
    if (old) rows.splice(previous.indexOf(old), 0, old);
    return rows;
  };
  for (const [key, previous] of context.previousGoals) {
    if (Array.isArray(previous)) {
      queryClient.setQueryData<Goal[]>(key, (current) => current && restoreRow(current, previous));
    } else if (previous?.id === id) {
      queryClient.setQueryData<Goal>(key, (current) => current && undo(current, previous));
    }
  }
  for (const [key, previous] of context.previousGoalDetails) {
    if (previous?.goal.id === id) queryClient.setQueryData<GoalDetailData>(key, (current) =>
      current && { ...current, goal: undo(current.goal, previous.goal) },
    );
  }
  for (const [key, previous] of context.previousAreaDetails) {
    if (!previous) continue;
    queryClient.setQueryData<AreaDetailData>(key, (current) => current && {
      ...current,
      goals: restoreRow(current.goals, previous.goals),
      allGoals: restoreRow(current.allGoals, previous.allGoals),
    });
  }
}

export interface GoalQueryFilters {
  term?: GoalTermFilter;
  priority?: string;
  areaId?: string;
  status?: GoalStatusFilter;
}

export function useGoals(filters: GoalQueryFilters, options?: { enabled?: boolean }) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [GOALS_QUERY_KEY, filters],
    queryFn: () => goalService.list(user!.id, filters),
    enabled: !!user && (options?.enabled ?? true),
  });
}

export function useGoal(id: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [GOALS_QUERY_KEY, id],
    queryFn: () => goalService.getById(user!.id, id),
    enabled: !!user && !!id,
  });
}

export function useCreateGoal() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: CreateGoalInput) => goalService.create(user!.id, input),
    onSuccess: (goal) => {
      syncResolvedGoalCaches(queryClient, goal);
      void invalidateGoalGraph(queryClient);
      toast.success("Goal created successfully");
    },
    onError: (error: Error) => {
      toast.error(entityLimitToastMessage(error, "Failed to create goal"));
    },
  });
}

export function useUpdateGoal() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateGoalInput }) =>
      goalService.update(user!.id, id, input),
    onMutate: async ({ id, input }) => optimisticallyPatchGoal(queryClient, id, input),
    onSuccess: (updatedGoal) => {
      syncResolvedGoalCaches(queryClient, updatedGoal);
      toast.success("Goal updated successfully");
    },
    onError: (error: Error, _variables, context) => {
      restoreGoalCaches(queryClient, context);
      toast.error(error.message || "Failed to update goal");
    },
    onSettled: () => {
      void invalidateGoalCoreGraph(queryClient);
    },
  });
}

export function useArchiveGoal() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => goalService.archive(user!.id, id),
    onMutate: async (id: string) =>
      optimisticallyPatchGoal(queryClient, id, { is_archived: true }),
    onSuccess: (updatedGoal) => {
      syncResolvedGoalCaches(queryClient, updatedGoal);
      toast.success("Goal archived");
    },
    onError: (error: Error, _id, context) => {
      restoreGoalCaches(queryClient, context);
      toast.error(error.message || "Failed to archive goal");
    },
    onSettled: () => {
      void invalidateGoalCoreGraph(queryClient);
    },
  });
}

export function useCompleteGoal() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => goalService.update(user!.id, id, {
      is_completed: true,
      progress: 100,
    }),
    onMutate: async (id: string) =>
      optimisticallyPatchGoal(queryClient, id, { is_completed: true, progress: 100 }),
    onSuccess: (updatedGoal) => {
      syncResolvedGoalCaches(queryClient, updatedGoal);
      toast.success("Goal marked as completed!");
    },
    onError: (error: Error, _id, context) => {
      restoreGoalCaches(queryClient, context);
      toast.error(error.message || "Failed to complete goal");
    },
    onSettled: () => {
      void invalidateGoalCoreGraph(queryClient);
    },
  });
}

export function useRestoreGoal() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => goalService.restore(user!.id, id),
    onMutate: async (id: string) =>
      optimisticallyPatchGoal(queryClient, id, { is_archived: false }),
    onSuccess: (updatedGoal) => {
      syncResolvedGoalCaches(queryClient, updatedGoal);
      toast.success("Goal restored");
    },
    onError: (error: Error, _id, context) => {
      restoreGoalCaches(queryClient, context);
      toast.error(error.message || "Failed to restore goal");
    },
    onSettled: () => {
      void invalidateGoalCoreGraph(queryClient);
    },
  });
}

export function useDeleteGoal() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => goalService.delete(user!.id, id),
    onSuccess: (_, id) => {
      for (const [key, value] of queryClient.getQueriesData<Goal | Goal[]>({ queryKey: [GOALS_QUERY_KEY] })) {
        if (Array.isArray(value)) queryClient.setQueryData(key, value.filter((g) => g.id !== id));
        else if (value?.id === id) queryClient.removeQueries({ queryKey: key, exact: true });
      }
      queryClient.setQueriesData<AreaDetailData>({ queryKey: [AREA_DETAIL_QUERY_KEY] }, (area) =>
        area && {
          ...area,
          goals: area.goals.filter((goal) => goal.id !== id),
          allGoals: area.allGoals.filter((goal) => goal.id !== id),
        },
      );
      queryClient.removeQueries({
        queryKey: [GOAL_DETAIL_QUERY_KEY],
        predicate: (q) => (q.state.data as GoalDetailData | undefined)?.goal?.id === id,
      });
      void invalidateGoalGraph(queryClient);
      toast.success("Goal deleted successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to delete goal");
    },
  });
}

export function useLinkGoalToArea() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ goalId, areaId }: { goalId: string; areaId: string }) =>
      goalService.linkToArea(user!.id, goalId, areaId),
    onSuccess: async () => {
      await invalidateGoalGraph(queryClient);
      toast.success("Area linked to goal");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to link area to goal");
    },
  });
}

export function useUnlinkGoalFromArea() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ goalId, areaId }: { goalId: string; areaId: string }) =>
      goalService.unlinkFromArea(user!.id, goalId, areaId),
    onSuccess: async () => {
      await invalidateGoalGraph(queryClient);
      toast.success("Area unlinked from goal");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to unlink area from goal");
    },
  });
}
