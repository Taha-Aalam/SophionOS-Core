import type { SupabaseClient } from "@supabase/supabase-js";

import { hydrateGoalProgress } from "../services/goal.service";

const GOAL_SELECT =
  "id, user_id, area_id, name, description, term, priority, target_date, progress, is_completed, is_archived, slug, created_at, updated_at";

export interface GoalServerFilters {
  status?: "active" | "completed" | "all";
  term?: "all" | "short" | "mid" | "long";
}

type GoalLike = {
  area_id: string | null;
  id: string;
  is_archived: boolean;
  is_completed: boolean;
  progress: number;
};

function dedupe(ids: Array<string | null | undefined>): string[] {
  return Array.from(new Set(ids.filter((value): value is string => Boolean(value))));
}

async function hydrateGoalAreaLinks(
  supabase: SupabaseClient,
  goals: GoalLike[],
): Promise<Array<GoalLike & { linkedAreaIds: string[] }>> {
  if (goals.length === 0) {
    return [];
  }

  const goalIds = goals.map((goal) => goal.id);
  const { data } = await supabase
    .from("goal_areas")
    .select("goal_id, area_id")
    .in("goal_id", goalIds);

  const areaIdsByGoalId = new Map<string, string[]>();
  for (const row of data ?? []) {
    const current = areaIdsByGoalId.get(row.goal_id) ?? [];
    current.push(row.area_id);
    areaIdsByGoalId.set(row.goal_id, current);
  }

  return goals.map((goal) => ({
    ...goal,
    linkedAreaIds: dedupe([goal.area_id, ...(areaIdsByGoalId.get(goal.id) ?? [])]),
  }));
}

async function hydrateGoalRollupCounts(
  supabase: SupabaseClient,
  goals: GoalLike[],
): Promise<Array<GoalLike & { noteCount: number; projectCount: number; resourceCount: number; taskCount: number }>> {
  if (goals.length === 0) {
    return [];
  }

  const goalIds = goals.map((goal) => goal.id);
  const [projectLinks, taskLinks, noteLinks, resourceLinks] = await Promise.all([
    supabase
      .from("goal_projects")
      .select("goal_id, project:projects(status, is_archived)")
      .in("goal_id", goalIds)
      .then((result) => result.data ?? []),
    supabase
      .from("goal_tasks")
      .select("goal_id, task:tasks(is_completed, is_archived)")
      .in("goal_id", goalIds)
      .then((result) => result.data ?? []),
    supabase
      .from("goal_notes")
      .select("goal_id, note:notes(status, is_archived)")
      .in("goal_id", goalIds)
      .then((result) => result.data ?? []),
    supabase
      .from("goal_resources")
      .select("goal_id, resource:resources(status, is_archived)")
      .in("goal_id", goalIds)
      .then((result) => result.data ?? []),
  ]);

  const countFor = (
    links: Array<{ goal_id: string } & Record<string, unknown>>,
    goalId: string,
    entityKey: string,
    predicate: (entity: Record<string, unknown>) => boolean,
  ) =>
    links
      .filter((link) => link.goal_id === goalId)
      .map((link) => {
        const entity = Array.isArray(link[entityKey])
          ? (link[entityKey] as Record<string, unknown>[])[0]
          : (link[entityKey] as Record<string, unknown> | undefined);
        return entity;
      })
      .filter((entity): entity is Record<string, unknown> => Boolean(entity))
      .filter(predicate).length;

  return goals.map((goal) => ({
    ...goal,
    projectCount: countFor(
      projectLinks as Array<{ goal_id: string } & Record<string, unknown>>,
      goal.id,
      "project",
      (entity) => !entity.is_archived && entity.status !== "completed",
    ),
    taskCount: countFor(
      taskLinks as Array<{ goal_id: string } & Record<string, unknown>>,
      goal.id,
      "task",
      (entity) => !entity.is_archived && !entity.is_completed,
    ),
    noteCount: countFor(
      noteLinks as Array<{ goal_id: string } & Record<string, unknown>>,
      goal.id,
      "note",
      (entity) => !entity.is_archived && entity.status !== "archive" && entity.status !== "completed",
    ),
    resourceCount: countFor(
      resourceLinks as Array<{ goal_id: string } & Record<string, unknown>>,
      goal.id,
      "resource",
      (entity) => !entity.is_archived && entity.status !== "completed",
    ),
  }));
}

export async function serverFetchGoals(
  supabase: SupabaseClient,
  userId: string,
  filters: GoalServerFilters = {},
) {
  let query = supabase
    .from("goals")
    .select(GOAL_SELECT)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (filters.status === "completed") {
    query = query.eq("is_completed", true).eq("is_archived", false);
  } else if (filters.status === "active") {
    query = query.eq("is_completed", false).eq("is_archived", false);
  }

  if (filters.term && filters.term !== "all") {
    query = query.eq("term", filters.term);
  }

  const { data, error } = await query;

  // Surface the error rather than swallowing it into an empty array — a
  // transient failure would otherwise dehydrate an empty success state that
  // the client trusts permanently (refetchOnMount is off). Throwing leaves the
  // prefetched query errored (not dehydrated), so the client refetches on
  // mount and recovers. See serverFetchResources for the full rationale.
  if (error) {
    throw error;
  }

  const rawGoals = (data ?? []) as GoalLike[];

  const [goalsWithAreas, goalsWithProgress, goalsWithRollups] = await Promise.all([
    hydrateGoalAreaLinks(supabase, rawGoals),
    hydrateGoalProgress(rawGoals, supabase),
    hydrateGoalRollupCounts(supabase, rawGoals),
  ]);

  return goalsWithAreas.map((goal, index) => ({
    ...goal,
    progress: goalsWithProgress[index]?.progress ?? goal.progress,
    projectCount: goalsWithRollups[index]?.projectCount ?? 0,
    taskCount: goalsWithRollups[index]?.taskCount ?? 0,
    noteCount: goalsWithRollups[index]?.noteCount ?? 0,
    resourceCount: goalsWithRollups[index]?.resourceCount ?? 0,
  }));
}
