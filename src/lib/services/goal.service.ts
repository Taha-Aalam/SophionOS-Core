import { loadProjectItems, goalProgress } from "../queries/project-progress";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "../supabase/client";
import type { CreateGoalInput, Goal, Note, Project, Resource, Task, UpdateGoalInput } from "../types/domain.types";
import {
  goalMatchesAreaId,
  getGoalLinkedAreaIds,
  type GoalStatusFilter,
  type GoalTermFilter,
} from "../utils/goals";
import { createGoalSchema, updateGoalSchema } from "../validators/goal.schema";
import { DatabaseError, NotFoundError, mapDatabaseError } from "../api/error-handler";
import { generateSlug } from "../utils";
import { assertOwnedIds, mapJunctionWriteError } from "../api/ownership";
import { LIST_SAFETY_CAP } from "../utils/constants";

type ServiceOptions = { supabase?: SupabaseClient; userId?: string };

const GOAL_SELECT =
  "id, user_id, area_id, name, description, term, priority, target_date, progress, is_completed, is_archived, is_inactive, slug, created_at, updated_at";

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function dedupeAreaIds(areaIds: Array<string | null | undefined>): string[] {
  return Array.from(new Set(areaIds.filter((areaId): areaId is string => Boolean(areaId))));
}

function isMissingGoalAreasTableError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  const normalizedMessage = message.toLowerCase();

  return (
    code === "42P01" ||
    (normalizedMessage.includes("goal_areas") &&
      (normalizedMessage.includes("does not exist") ||
        normalizedMessage.includes("unexpected table") ||
        normalizedMessage.includes("relation")))
  );
}

function withPrimaryAreaLinks(goals: Goal[]): Goal[] {
  return goals.map((goal) => ({
    ...goal,
    linkedAreaIds: dedupeAreaIds([goal.area_id]),
  }));
}

function extractGoalAreaIds<TInput extends { area_id?: string | null; area_ids?: string[] }>(
  input: TInput,
): {
  areaIds: string[] | undefined;
  goalInput: Omit<TInput, "area_ids">;
} {
  const { area_ids, area_id, ...rest } = input;

  // Merge the singular area_id and the area_ids array instead of treating
  // them as mutually exclusive. The create schema defaults area_ids to [],
  // so a sole area_id would otherwise be silently overwritten by the empty
  // default — the link would never be created (see: area_id dropped on
  // create_goal). Combining both sources ensures either field works.
  if (area_ids !== undefined || area_id !== undefined) {
    const normalizedAreaIds = dedupeAreaIds([
      ...(area_ids ?? []),
      ...(area_id ? [area_id] : []),
    ]);
    return {
      areaIds: normalizedAreaIds,
      goalInput: {
        ...rest,
        area_id: normalizedAreaIds[0] ?? null,
      } as Omit<TInput, "area_ids">,
    };
  }

  return {
    areaIds: undefined,
    goalInput: {
      ...rest,
    } as Omit<TInput, "area_ids">,
  };
}

async function hydrateGoalAreaLinks(goals: Goal[], sb: SupabaseClient): Promise<Goal[]> {
  if (goals.length === 0) {
    return goals;
  }

  const goalIds = goals.map((goal) => goal.id);
  let data:
    | Array<{
        goal_id: string;
        area_id: string;
      }>
    | null
    | undefined;

  try {
    const result = await sb
      .from("goal_areas")
      .select("goal_id, area_id")
      .in("goal_id", goalIds);

    if (result.error) {
      if (isMissingGoalAreasTableError(result.error)) {
        return withPrimaryAreaLinks(goals);
      }

      throw new DatabaseError(result.error.message);
    }

    data = result.data;
  } catch (error) {
    if (isMissingGoalAreasTableError(error)) {
      return withPrimaryAreaLinks(goals);
    }

    throw error;
  }

  const areaIdsByGoalId = new Map<string, string[]>();
  for (const row of data ?? []) {
    const currentAreaIds = areaIdsByGoalId.get(row.goal_id) ?? [];
    currentAreaIds.push(row.area_id);
    areaIdsByGoalId.set(row.goal_id, currentAreaIds);
  }

  return goals.map((goal) => ({
    ...goal,
    linkedAreaIds: dedupeAreaIds([goal.area_id, ...(areaIdsByGoalId.get(goal.id) ?? [])]),
  }));
}

export async function hydrateGoalProgress<T extends Pick<Goal, "id" | "is_completed" | "progress">>(
  goals: T[],
  sb: SupabaseClient,
  includeCounts = false,
): Promise<Array<T & Pick<Goal, "projectCount" | "taskCount" | "noteCount" | "resourceCount">>> {
  if (goals.length === 0) {
    return goals;
  }

  const goalIds = goals.map((goal) => goal.id);

  const [
    { data: projectLinks, error: projectError },
    { data: taskLinks, error: taskError },
    { data: noteLinks, error: noteError },
    { data: resourceLinks, error: resourceError },
  ] = await Promise.all([
    sb
      .from("goal_projects")
      .select("goal_id, project:projects(id, status, is_archived, progress)")
      .in("goal_id", goalIds),
    sb
      .from("goal_tasks")
      .select("goal_id, task:tasks(id, is_completed, is_archived, project_id)")
      .in("goal_id", goalIds),
    sb
      .from("goal_notes")
      .select("goal_id, note:notes(id, status, is_archived, project_id)")
      .in("goal_id", goalIds),
    sb
      .from("goal_resources")
      .select("goal_id, resource:resources(id, status, is_archived)")
      .in("goal_id", goalIds),
  ]);

  if (projectError) throw new DatabaseError(projectError.message);
  if (taskError) throw new DatabaseError(taskError.message);
  if (noteError) throw new DatabaseError(noteError.message);
  if (resourceError) throw new DatabaseError(resourceError.message);

  type ProjectEntry = Pick<Project, "is_archived" | "status" | "progress"> & { id: string };
  type TaskEntry = Pick<Task, "id" | "is_archived" | "is_completed" | "project_id">;
  type NoteEntry = Pick<Note, "is_archived" | "status"> & { id: string; project_id: string | null };
  type ResourceEntry = Pick<Resource, "is_archived" | "status"> & {
    id: string;
  };

  const projectsByGoalId = new Map<string, ProjectEntry[]>();
  for (const link of projectLinks ?? []) {
    const p = Array.isArray(link.project) ? link.project[0] : link.project;
    if (!p) continue;
    const current = projectsByGoalId.get(link.goal_id) ?? [];
    current.push({
      id: p.id,
      is_archived: p.is_archived,
      status: p.status as Project["status"],
      progress: p.progress,
    });
    projectsByGoalId.set(link.goal_id, current);
  }

  const tasksByGoalId = new Map<string, TaskEntry[]>();
  for (const link of taskLinks ?? []) {
    const t = Array.isArray(link.task) ? link.task[0] : link.task;
    if (!t) continue;
    const current = tasksByGoalId.get(link.goal_id) ?? [];
    current.push({
      id: t.id,
      is_archived: t.is_archived,
      is_completed: t.is_completed,
      project_id: t.project_id,
    });
    tasksByGoalId.set(link.goal_id, current);
  }

  const notesByGoalId = new Map<string, NoteEntry[]>();
  for (const link of noteLinks ?? []) {
    const n = Array.isArray(link.note) ? link.note[0] : link.note;
    if (!n) continue;
    const current = notesByGoalId.get(link.goal_id) ?? [];
    current.push({
      id: n.id,
      is_archived: n.is_archived,
      status: n.status as Note["status"],
      project_id: n.project_id,
    });
    notesByGoalId.set(link.goal_id, current);
  }

  const resourcesByGoalId = new Map<string, ResourceEntry[]>();
  for (const link of resourceLinks ?? []) {
    const r = Array.isArray(link.resource) ? link.resource[0] : link.resource;
    if (!r) continue;
    const current = resourcesByGoalId.get(link.goal_id) ?? [];
    current.push({
      id: r.id,
      is_archived: r.is_archived,
      status: r.status as Resource["status"],
    });
    resourcesByGoalId.set(link.goal_id, current);
  }

  // Collect all project IDs across every goal being processed, then fetch ALL
  // tasks/notes/resources for those projects. This gives us live project progress
  // that matches what buildProjectCompletionStats computes on the client — which
  // looks at ALL project items, not just those also linked to the goal.
  const allGoalProjectIds = [
    ...new Set([...projectsByGoalId.values()].flat().map((p) => p.id)),
  ];

  const items = await loadProjectItems(sb, allGoalProjectIds);

  return goals.map(goal => {
    const projects = projectsByGoalId.get(goal.id) ?? [];
    const tasks = tasksByGoalId.get(goal.id) ?? [];
    const notes = notesByGoalId.get(goal.id) ?? [];
    const resources = resourcesByGoalId.get(goal.id) ?? [];
    return {
      ...goal,
      progress: goalProgress(goal, items, projects, tasks, notes, resources),
      // Count direct links even when progress folds a child into its project.
      ...(includeCounts && {
        projectCount: projects.filter(p => !p.is_archived && p.status !== "completed").length,
        taskCount: tasks.filter(t => !t.is_archived && !t.is_completed).length,
        noteCount: notes.filter(n => !n.is_archived && n.status !== "archive" && n.status !== "completed").length,
        resourceCount: resources.filter(r => !r.is_archived && r.status !== "completed").length,
      }),
    };
  });
}

export interface GoalProgressSummaryRow {
  goal_id: string;
  active_project_count: number;
  active_task_count: number;
  active_resource_count: number;
  active_note_count: number;
}

// Map the goal_progress_summary RPC result onto each goal's rollup count fields.
// Pure so it can be unit-tested without a database; a goal absent from the rows
// (no links) degrades to zero counts.
export function mapGoalProgressSummary(
  goals: Goal[],
  rows: GoalProgressSummaryRow[] | null,
): Goal[] {
  const byGoalId = new Map<string, GoalProgressSummaryRow>();
  for (const row of rows ?? []) byGoalId.set(row.goal_id, row);
  return goals.map((goal) => {
    const row = byGoalId.get(goal.id);
    return {
      ...goal,
      projectCount: row?.active_project_count ?? 0,
      taskCount: row?.active_task_count ?? 0,
      noteCount: row?.active_note_count ?? 0,
      resourceCount: row?.active_resource_count ?? 0,
    };
  });
}

async function hydrateGoalRollupCounts(goals: Goal[], userId?: string, sb?: SupabaseClient): Promise<Goal[]> {
  if (goals.length === 0) return goals;
  const goalIds = goals.map((g) => g.id);

  // Aggregate active child counts in SQL (RLS-scoped goal_progress_summary RPC)
  // instead of pulling every linked row into the browser and re-filtering per
  // goal (the previous O(goals x links) countFor).
  const { data, error } = await (sb ?? createClient()).rpc("goal_progress_summary", {
    p_goal_ids: goalIds,
    p_user_id: userId,
  });
  if (error) throw new DatabaseError(error.message);

  return mapGoalProgressSummary(goals, data as GoalProgressSummaryRow[] | null);
}

async function hydrateSingleGoalProgress(goal: Goal, sb: SupabaseClient): Promise<Goal> {
  const [hydratedGoal] = await hydrateGoalProgress([goal], sb);
  return hydratedGoal;
}

async function hydrateSingleGoalAreaLinks(goal: Goal, sb: SupabaseClient): Promise<Goal> {
  const [hydratedGoal] = await hydrateGoalAreaLinks([goal], sb);
  return hydratedGoal;
}

async function hydrateSingleGoalRollupCounts(goal: Goal, userId?: string, sb?: SupabaseClient): Promise<Goal> {
  const [hydratedGoal] = await hydrateGoalRollupCounts([goal], userId, sb);
  return hydratedGoal;
}

export const goalService = {
  async list(
    userId: string,
    filters: {
      term?: GoalTermFilter;
      priority?: string;
      areaId?: string;
      status?: GoalStatusFilter;
    } = {},
    options?: ServiceOptions,
  ): Promise<Goal[]> {
    const sb = options?.supabase ?? createClient();
    let query = sb
      .from("goals")
      .select(GOAL_SELECT)
      .eq("user_id", userId);

    if (filters.term && filters.term !== "all") {
      query = query.eq("term", filters.term);
    }
    if (filters.priority && filters.priority !== "all") {
      query = query.eq("priority", filters.priority);
    }

    if (filters.status === "active") {
      query = query.eq("is_completed", false).eq("is_archived", false);
    } else if (filters.status === "completed") {
      query = query.eq("is_completed", true).eq("is_archived", false);
    } else if (filters.status === "inactive") {
      query = query.eq("is_completed", false).eq("is_archived", false);
    } else if (filters.status === "archived") {
      query = query.eq("is_archived", true);
    }

    const { data, error } = await query.order("created_at", { ascending: false }).limit(LIST_SAFETY_CAP);
    if (error) {
      throw new DatabaseError(error.message);
    }

    const rawGoals = data || [];
    const [goalsWithAreas, goalsWithProgress, goalsWithRollups] = await Promise.all([
      hydrateGoalAreaLinks(rawGoals, sb),
      hydrateGoalProgress(rawGoals, sb),
      hydrateGoalRollupCounts(rawGoals, userId, sb),
    ]);

    let goals = goalsWithAreas.map((goal, i) => ({
      ...goal,
      progress: goalsWithProgress[i]?.progress ?? goal.progress,
      projectCount: goalsWithRollups[i]?.projectCount,
      taskCount: goalsWithRollups[i]?.taskCount,
      noteCount: goalsWithRollups[i]?.noteCount,
      resourceCount: goalsWithRollups[i]?.resourceCount,
    }));

    if (filters.areaId) {
      goals = goals.filter((goal) => goalMatchesAreaId(goal, filters.areaId));
    }

    return goals;
  },

  async getById(userId: string, id: string, options?: ServiceOptions): Promise<Goal> {
    const sb = options?.supabase ?? createClient();
    const { data, error } = await sb
      .from("goals")
      .select(GOAL_SELECT)
      .eq("user_id", userId)
      .eq("id", id)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        throw new NotFoundError("Goal", id);
      }

      throw new DatabaseError(error.message);
    }

    const areaHydrated = await hydrateSingleGoalAreaLinks(data, sb);
    const [progressHydrated] = await hydrateGoalProgress([areaHydrated], sb);
    return hydrateSingleGoalRollupCounts(progressHydrated, userId, sb);
  },

  async getBySlug(userId: string, slug: string, options?: ServiceOptions): Promise<Goal> {
    const sb = options?.supabase ?? createClient();
    const { data, error } = await sb
      .from("goals")
      .select(GOAL_SELECT)
      .eq("user_id", userId)
      .eq("slug", slug)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        throw new NotFoundError("Goal", slug);
      }
      throw new DatabaseError(error.message);
    }

    const areaHydrated = await hydrateSingleGoalAreaLinks(data, sb);
    const [progressHydrated] = await hydrateGoalProgress([areaHydrated], sb);
    return hydrateSingleGoalRollupCounts(progressHydrated, userId, sb);
  },

  async getByIdentifier(userId: string, identifier: string, options?: ServiceOptions): Promise<Goal> {
    try {
      return await this.getBySlug(userId, identifier, options);
    } catch (error) {
      if (!(error instanceof NotFoundError)) {
        throw error;
      }
    }

    if (!isUuid(identifier)) {
      throw new NotFoundError("Goal", identifier);
    }

    return this.getById(userId, identifier, options);
  },

  async create(userId: string, input: CreateGoalInput, options?: ServiceOptions): Promise<Goal> {
    const sb = options?.supabase ?? createClient();
    const validated = createGoalSchema.parse(input);
    const { areaIds, goalInput } = extractGoalAreaIds(validated);

    // Ownership gate BEFORE the insert (mirrors task.service.create): the
    // singular area_id value persists with the goals row, and the API-key
    // path uses a service-role client that bypasses RLS.
    if (areaIds?.length) {
      await assertOwnedIds(sb, "areas", userId, areaIds, "Area");
    }

    const baseSlug = validated.slug ?? generateSlug(validated.name);
    const slug = await this.generateUniqueSlug(userId, baseSlug, options);

    const { data, error } = await sb
      .from("goals")
      .insert({ ...goalInput, user_id: userId, slug })
      .select(GOAL_SELECT)
      .single();

    if (error) {
      if (error.code === "23505") {
        throw new DatabaseError("Slug collision — please try a different name");
      }
      throw mapDatabaseError(error);
    }

    if (areaIds?.length) {
      await this.replaceAreaLinks(userId, data.id, areaIds, options);
    }

    return hydrateSingleGoalAreaLinks(data, sb);
  },

  async generateUniqueSlug(userId: string, baseSlug: string, options?: ServiceOptions): Promise<string> {
    // Fetch all slugs sharing this prefix in ONE query, then resolve the next
    // free suffix in memory. The previous while(true) issued one COUNT
    // round-trip per collision (baseSlug, baseSlug-1, baseSlug-2, …) — fine in
    // dev where collisions are rare, but a slug like "tasks" on a busy account
    // turns a create into N serial DB calls. Mirrors projectService.
    const sb = options?.supabase ?? createClient();
    const { data, error } = await sb
      .from("goals")
      .select("slug")
      .eq("user_id", userId)
      .ilike("slug", `${baseSlug}%`);

    if (error) {
      throw new DatabaseError(error.message);
    }

    const existingSlugs = new Set((data ?? []).map((r) => r.slug));
    if (!existingSlugs.has(baseSlug)) {
      return baseSlug;
    }

    let counter = 1;
    while (existingSlugs.has(`${baseSlug}-${counter}`)) {
      counter++;
    }
    return `${baseSlug}-${counter}`;
  },

  async update(userId: string, id: string, input: UpdateGoalInput, options?: ServiceOptions): Promise<Goal> {
    const sb = options?.supabase ?? createClient();
    const validated = updateGoalSchema.parse(input);
    const { areaIds, goalInput } = extractGoalAreaIds(validated);
    let nextInput = goalInput;

    // Ownership gate BEFORE the update (see create): the singular area_id
    // value persists with the goals row.
    if (areaIds?.length) {
      await assertOwnedIds(sb, "areas", userId, areaIds, "Area");
    }

    if (goalInput.is_completed === true && goalInput.progress === undefined) {
      nextInput = { ...goalInput, progress: 100 };
    } else if (goalInput.is_completed === false && goalInput.progress === undefined) {
      const currentGoal = await this.getById(userId, id, options);
      const reopenedGoal = await hydrateSingleGoalProgress({
        ...currentGoal,
        is_completed: false,
        progress: 0,
      }, sb);
      nextInput = {
        ...goalInput,
        progress: reopenedGoal.progress,
      };
    }

    const hasGoalUpdates = Object.keys(nextInput).length > 0;
    const { data, error } = hasGoalUpdates
      ? await sb
          .from("goals")
          .update(nextInput)
          .eq("user_id", userId)
          .eq("id", id)
          .select(GOAL_SELECT)
          .single()
      : { data: await this.getById(userId, id, options), error: null };

    if (error) {
      if (error.code === "PGRST116") {
        throw new NotFoundError("Goal", id);
      }

      throw new DatabaseError(error.message);
    }

    if (areaIds !== undefined) {
      await this.replaceAreaLinks(userId, id, areaIds, options);
    }

    return hydrateSingleGoalRollupCounts(
      await hydrateSingleGoalAreaLinks(await hydrateSingleGoalProgress(data, sb), sb),
      userId,
      sb,
    );
  },

  async countByArea(userId: string, areaId: string, options?: ServiceOptions): Promise<number> {
    const sb = options?.supabase ?? createClient();
    const [{ data: primaryGoals, error: primaryError }, { data: linkedGoals, error: linkedError }] =
      await Promise.all([
        sb
          .from("goals")
          .select("id")
          .eq("user_id", userId)
          .eq("area_id", areaId)
          .eq("is_archived", false),
        sb
          .from("goal_areas")
          .select("goal_id, goal:goals!inner(id, user_id, is_archived)")
          .eq("area_id", areaId),
      ]);

    if (primaryError) {
      throw new DatabaseError(primaryError.message);
    }

    if (linkedError) {
      if (isMissingGoalAreasTableError(linkedError)) {
        return (primaryGoals ?? []).length;
      }

      throw new DatabaseError(linkedError.message);
    }

    const goalIds = new Set((primaryGoals ?? []).map((goal) => goal.id));
    for (const row of linkedGoals ?? []) {
      const linkedGoal = Array.isArray(row.goal) ? row.goal[0] : row.goal;
      if (linkedGoal?.user_id === userId && linkedGoal.is_archived === false) {
        goalIds.add(row.goal_id);
      }
    }

    return goalIds.size;
  },

  async getLinkedAreaIds(goalId: string, options?: ServiceOptions): Promise<string[]> {
    const sb = options?.supabase ?? createClient();
    try {
      const { data, error } = await sb
        .from("goal_areas")
        .select("area_id")
        .eq("goal_id", goalId);

      if (error) {
        if (isMissingGoalAreasTableError(error)) {
          const { data: goalData, error: goalError } = await sb
            .from("goals")
            .select("area_id")
            .eq("id", goalId)
            .single();

          if (goalError) {
            throw new DatabaseError(goalError.message);
          }

          return dedupeAreaIds([goalData.area_id]);
        }

        throw new DatabaseError(error.message);
      }

      return dedupeAreaIds((data ?? []).map((row) => row.area_id));
    } catch (error) {
      if (isMissingGoalAreasTableError(error)) {
        const { data: goalData, error: goalError } = await sb
          .from("goals")
          .select("area_id")
          .eq("id", goalId)
          .single();

        if (goalError) {
          throw new DatabaseError(goalError.message);
        }

        return dedupeAreaIds([goalData.area_id]);
      }

      throw error;
    }
  },

  async replaceAreaLinks(userId: string, goalId: string, areaIds: string[], options?: ServiceOptions): Promise<void> {
    const sb = options?.supabase ?? createClient();
    const normalizedAreaIds = dedupeAreaIds(areaIds);

    if (normalizedAreaIds.length > 0) {
      await assertOwnedIds(sb, "areas", userId, normalizedAreaIds, "Area");
    }

    const { error: updateError } = await sb
      .from("goals")
      .update({ area_id: normalizedAreaIds[0] ?? null })
      .eq("user_id", userId)
      .eq("id", goalId);

    if (updateError) {
      throw mapJunctionWriteError(updateError);
    }

    try {
      const { error: deleteError } = await sb
        .from("goal_areas")
        .delete()
        .eq("goal_id", goalId);

      if (deleteError) {
        if (isMissingGoalAreasTableError(deleteError)) {
          return;
        }

        throw mapJunctionWriteError(deleteError);
      }
    } catch (error) {
      if (isMissingGoalAreasTableError(error)) {
        return;
      }

      throw error;
    }

    if (normalizedAreaIds.length === 0) {
      return;
    }

    try {
      const { error: insertError } = await sb
        .from("goal_areas")
        .insert(
          normalizedAreaIds.map((area_id) => ({
            area_id,
            goal_id: goalId,
          })),
        );

      if (insertError) {
        if (isMissingGoalAreasTableError(insertError)) {
          return;
        }

        throw mapJunctionWriteError(insertError);
      }
    } catch (error) {
      if (isMissingGoalAreasTableError(error)) {
        return;
      }

      throw error;
    }
  },

  async linkToArea(userId: string, goalId: string, areaId: string, options?: ServiceOptions): Promise<Goal> {
    const goal = await this.getById(userId, goalId, options);
    const nextAreaIds = dedupeAreaIds([...getGoalLinkedAreaIds(goal), areaId]);
    await this.replaceAreaLinks(userId, goalId, nextAreaIds, options);
    return this.getById(userId, goalId, options);
  },

  async unlinkFromArea(userId: string, goalId: string, areaId: string, options?: ServiceOptions): Promise<Goal> {
    const goal = await this.getById(userId, goalId, options);
    const nextAreaIds = getGoalLinkedAreaIds(goal).filter((linkedAreaId) => linkedAreaId !== areaId);
    await this.replaceAreaLinks(userId, goalId, nextAreaIds, options);
    return this.getById(userId, goalId, options);
  },

  async delete(userId: string, id: string, options?: ServiceOptions): Promise<void> {
    const sb = options?.supabase ?? createClient();
    const { error } = await sb
      .from("goals")
      .delete()
      .eq("user_id", userId)
      .eq("id", id);

    if (error) {
      throw new DatabaseError(error.message);
    }
  },

  async archive(userId: string, id: string, options?: ServiceOptions): Promise<Goal> {
    return this.update(userId, id, { is_archived: true }, options);
  },

  async restore(userId: string, id: string, options?: ServiceOptions): Promise<Goal> {
    return this.update(userId, id, { is_archived: false }, options);
  },
};
