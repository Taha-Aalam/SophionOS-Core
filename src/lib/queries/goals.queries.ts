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

  const [goalsWithAreas, goalsWithProgress] = await Promise.all([
    hydrateGoalAreaLinks(supabase, rawGoals),
    hydrateGoalProgress(rawGoals, supabase, true),
  ]);

  return goalsWithAreas.map((goal, index) => ({
    ...goal,
    progress: goalsWithProgress[index]?.progress ?? goal.progress,
    projectCount: goalsWithProgress[index]?.projectCount ?? 0,
    taskCount: goalsWithProgress[index]?.taskCount ?? 0,
    noteCount: goalsWithProgress[index]?.noteCount ?? 0,
    resourceCount: goalsWithProgress[index]?.resourceCount ?? 0,
  }));
}
