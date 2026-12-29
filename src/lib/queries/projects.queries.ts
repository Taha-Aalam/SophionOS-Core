import { activeProjectGoalIds, loadProjectItems, projectProgress } from "./project-progress";
import type { SupabaseClient } from "@supabase/supabase-js";

const PROJECT_SELECT =
  "id, user_id, area_id, name, description, status, priority, start_date, due_date, progress, is_archived, slug, created_at, updated_at";

export interface ProjectServerFilters {
  status?: "active" | "completed" | "paused" | "cancelled" | "all";
}

type ProjectLike = {
  area_id: string | null;
  id: string;
  status?: string;
  progress?: number | null;
};

type ProjectWithLinkedGoalIds = {
  id: string;
  linkedGoalIds?: string[] | null;
};

export interface ProjectRollupCounts {
  goalCount: number;
  taskCount: number;
  noteCount: number;
  resourceCount: number;
}

export async function hydrateProjectRollupCounts<T extends ProjectWithLinkedGoalIds & { status?: string; progress?: number | null }>(
  supabase: SupabaseClient,
  projects: T[],
  loaded?: Awaited<ReturnType<typeof loadProjectItems>>,
): Promise<Array<T & ProjectRollupCounts>> {
  const ids = [...new Set(projects.flatMap(p => p.linkedGoalIds ?? []))];
  const [items, active] = await Promise.all([
    loaded ?? loadProjectItems(supabase, projects.map(p => p.id)),
    activeProjectGoalIds(supabase, ids),
  ]);
  return projects.map(project => {
    const stats = items.get(project.id);
    return {
      ...project,
      progress: projectProgress(project, stats),
      goalCount: (project.linkedGoalIds ?? []).filter(id => active.has(id)).length,
      taskCount: stats?.taskCount ?? 0,
      noteCount: stats?.noteCount ?? 0,
      resourceCount: stats?.resourceCount ?? 0,
    };
  });
}

function dedupe(ids: Array<string | null | undefined>): string[] {
  return Array.from(new Set(ids.filter((value): value is string => Boolean(value))));
}

async function hydrateAreaLinks(
  supabase: SupabaseClient,
  projects: ProjectLike[],
): Promise<Array<ProjectLike & { linkedAreaIds: string[] }>> {
  if (projects.length === 0) {
    return [];
  }

  const projectIds = projects.map((project) => project.id);
  const { data } = await supabase
    .from("project_areas")
    .select("project_id, area_id")
    .in("project_id", projectIds);

  const areaIdsByProjectId = new Map<string, string[]>();
  for (const row of data ?? []) {
    const current = areaIdsByProjectId.get(row.project_id) ?? [];
    current.push(row.area_id);
    areaIdsByProjectId.set(row.project_id, current);
  }

  return projects.map((project) => ({
    ...project,
    linkedAreaIds: dedupe([project.area_id, ...(areaIdsByProjectId.get(project.id) ?? [])]),
  }));
}

async function hydrateGoalLinks(
  supabase: SupabaseClient,
  projects: ProjectLike[],
): Promise<Array<ProjectLike & { linkedGoalIds: string[] }>> {
  if (projects.length === 0) {
    return [];
  }

  const projectIds = projects.map((project) => project.id);
  const { data } = await supabase
    .from("goal_projects")
    .select("project_id, goal_id")
    .in("project_id", projectIds);

  const goalIdsByProjectId = new Map<string, string[]>();
  for (const row of data ?? []) {
    const current = goalIdsByProjectId.get(row.project_id) ?? [];
    current.push(row.goal_id);
    goalIdsByProjectId.set(row.project_id, current);
  }

  return projects.map((project) => ({
    ...project,
    linkedGoalIds: goalIdsByProjectId.get(project.id) ?? [],
  }));
}

export async function serverFetchLinkedProjects(
  supabase: SupabaseClient,
  userId: string,
  filters: ProjectServerFilters = {},
) {
  let query = supabase
    .from("projects")
    .select(PROJECT_SELECT)
    .eq("user_id", userId)
    .eq("is_archived", false)
    .order("created_at", { ascending: false });

  if (filters.status && filters.status !== "all") {
    query = query.eq("status", filters.status);
  }

  const { data } = await query;
  const projects = (data ?? []) as ProjectLike[];

  const [withAreas, withGoals] = await Promise.all([
    hydrateAreaLinks(supabase, projects),
    hydrateGoalLinks(supabase, projects),
  ]);

  return projects.map((project, index) => ({
    ...project,
    linkedAreaIds: withAreas[index]?.linkedAreaIds ?? dedupe([project.area_id]),
    linkedGoalIds: withGoals[index]?.linkedGoalIds ?? [],
  }));
}

export async function serverFetchProjects(
  supabase: SupabaseClient,
  userId: string,
  filters: ProjectServerFilters = {},
) {
  const projects = await serverFetchLinkedProjects(supabase, userId, filters);
  return hydrateProjectRollupCounts(supabase, projects);
}
