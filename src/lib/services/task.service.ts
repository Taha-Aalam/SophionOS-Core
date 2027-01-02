import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, DatabaseError, NotFoundError, ValidationError, mapDatabaseError } from "../api/error-handler";
import { assertOwnedIds, mapJunctionWriteError } from "../api/ownership";
import { createClient } from "../supabase/client";
import type { CreateTaskInput, Task, UpdateTaskInput } from "../types/domain.types";
import { LIST_SAFETY_CAP, TASK_STATUS, type TaskStatus } from "../utils/constants";
import {
  buildCompletePatch,
  buildUncompletePatch,
  resolveTaskCompletionOnUpdate,
} from "../utils/task-completion";
import { deriveTaskStatus } from "../utils/status-routing";
import { computeNextTaskDueDate } from "../utils/task-recurrence";
import { getLocalDateKey } from "../utils/dates";
import { createTaskSchema, updateTaskSchema } from "../validators/task.schema";

type ServiceOptions = { supabase?: SupabaseClient; statusAlreadyDerived?: boolean };

export const TASK_SELECT =
  "id, user_id, area_id, project_id, name, description, status, priority, due_date, is_completed, is_focused, is_important, is_urgent, completed_at, previous_status, smart_priority, is_archived, is_recurring, repeat_every, repeat_cycle, recurrence_source_task_id, created_at, updated_at";

// ─── Area ID helpers ──────────────────────────────────────────────────────────

function dedupeAreaIds(areaIds: Array<string | null | undefined>): string[] {
  return Array.from(new Set(areaIds.filter((id): id is string => Boolean(id))));
}

function extractTaskAreaIds<TInput extends { area_id?: string | null; area_ids?: string[] }>(
  input: TInput,
): {
  areaIds: string[] | undefined;
  taskInput: Omit<TInput, "area_ids">;
} {
  const { area_ids, area_id, ...rest } = input;

  // Merge singular area_id and area_ids so neither is silently dropped when
  // both are sent (MCP agents may send both). An explicit empty area_ids
  // array clears all areas unless a singular area_id is also provided.
  const hasAreaIds = Array.isArray(area_ids) && area_ids.length > 0;
  const hasAreaId = typeof area_id === "string" && area_id.length > 0;
  if (area_ids !== undefined || area_id !== undefined) {
    const normalizedAreaIds = dedupeAreaIds([
      ...(hasAreaIds ? area_ids : []),
      ...(hasAreaId ? [area_id] : []),
    ]);
    return {
      areaIds: normalizedAreaIds,
      taskInput: {
        ...rest,
        area_id: normalizedAreaIds[0] ?? null,
      } as Omit<TInput, "area_ids">,
    };
  }

  return {
    areaIds: undefined,
    taskInput: rest as Omit<TInput, "area_ids">,
  };
}

function isMissingTableError(error: unknown, tableName: string): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as Record<string, unknown>;
  const code = typeof e.code === "string" ? e.code : undefined;
  const message = typeof e.message === "string" ? e.message : "";
  const normalizedMessage = message.toLowerCase();
  return (
    code === "42P01" ||
    (normalizedMessage.includes(tableName) &&
      (normalizedMessage.includes("does not exist") ||
        normalizedMessage.includes("unexpected table") ||
        normalizedMessage.includes("relation")))
  );
}

function isMissingTaskAreasTableError(error: unknown): boolean {
  return isMissingTableError(error, "task_areas");
}

function isMissingTaskProjectsTableError(error: unknown): boolean {
  return isMissingTableError(error, "task_projects");
}

function withPrimaryAreaLinks(tasks: Task[]): Task[] {
  return tasks.map((task) => ({
    ...task,
    linkedAreaIds: dedupeAreaIds([task.area_id]),
  }));
}

async function hydrateTaskAreaLinks(tasks: Task[], options?: ServiceOptions): Promise<Task[]> {
  if (tasks.length === 0) return tasks;

  const taskIds = tasks.map((t) => t.id);

  try {
    const result = await (options?.supabase ?? createClient())
      .from("task_areas")
      .select("task_id, area_id")
      .in("task_id", taskIds);

    if (result.error) {
      if (isMissingTaskAreasTableError(result.error)) {
        return withPrimaryAreaLinks(tasks);
      }
      throw new DatabaseError(result.error.message);
    }

    const areaIdsByTaskId = new Map<string, string[]>();
    for (const row of result.data ?? []) {
      const current = areaIdsByTaskId.get(row.task_id) ?? [];
      current.push(row.area_id);
      areaIdsByTaskId.set(row.task_id, current);
    }

    return tasks.map((task) => ({
      ...task,
      linkedAreaIds: dedupeAreaIds([task.area_id, ...(areaIdsByTaskId.get(task.id) ?? [])]),
    }));
  } catch (error) {
    if (isMissingTaskAreasTableError(error)) {
      return withPrimaryAreaLinks(tasks);
    }
    throw error;
  }
}

async function hydrateSingleTaskAreaLinks(task: Task, options?: ServiceOptions): Promise<Task> {
  const [hydrated] = await hydrateTaskAreaLinks([task], options);
  return hydrated;
}

async function hydrateTaskGoalLinks(tasks: Task[], options?: ServiceOptions): Promise<Task[]> {
  if (tasks.length === 0) return tasks;

  const taskIds = tasks.map((t) => t.id);

  const result = await (options?.supabase ?? createClient())
    .from("goal_tasks")
    .select("task_id, goal_id")
    .in("task_id", taskIds);

  if (result.error) {
    throw new DatabaseError(result.error.message);
  }

  const goalIdsByTaskId = new Map<string, string[]>();
  for (const row of result.data ?? []) {
    const current = goalIdsByTaskId.get(row.task_id) ?? [];
    current.push(row.goal_id);
    goalIdsByTaskId.set(row.task_id, current);
  }

  return tasks.map((task) => ({
    ...task,
    linkedGoalIds: goalIdsByTaskId.get(task.id) ?? [],
  }));
}

async function hydrateSingleTaskGoalLinks(task: Task, options?: ServiceOptions): Promise<Task> {
  const [hydrated] = await hydrateTaskGoalLinks([task], options);
  return hydrated;
}

function dedupeProjectIds(projectIds: Array<string | null | undefined>): string[] {
  return Array.from(new Set(projectIds.filter((id): id is string => Boolean(id))));
}

type ProjectLinkSource = Pick<Task, "id" | "project_id">;
type WithProjects<T> = T & { linkedProjectIds: string[] };

function withPrimaryProjectLinks<T extends ProjectLinkSource>(tasks: T[]): WithProjects<T>[] {
  return tasks.map((task) => ({
    ...task,
    linkedProjectIds: dedupeProjectIds([task.project_id]),
  }));
}

async function hydrateTaskProjectLinks<T extends ProjectLinkSource>(
  tasks: T[],
  options?: ServiceOptions,
): Promise<WithProjects<T>[]> {
  if (tasks.length === 0) return [];
  const taskIds = tasks.map((task) => task.id);

  try {
    const result = await (options?.supabase ?? createClient())
      .from("task_projects")
      .select("task_id, project_id")
      .in("task_id", taskIds);

    if (result.error) {
      if (isMissingTaskProjectsTableError(result.error)) {
        return withPrimaryProjectLinks(tasks);
      }
      throw new DatabaseError(result.error.message);
    }

    const projectIdsByTaskId = new Map<string, string[]>();
    for (const row of result.data ?? []) {
      const current = projectIdsByTaskId.get(row.task_id) ?? [];
      current.push(row.project_id);
      projectIdsByTaskId.set(row.task_id, current);
    }

    return tasks.map((task) => ({
      ...task,
      linkedProjectIds: dedupeProjectIds([
        task.project_id,
        ...(projectIdsByTaskId.get(task.id) ?? []),
      ]),
    }));
  } catch (error) {
    if (isMissingTaskProjectsTableError(error)) {
      return withPrimaryProjectLinks(tasks);
    }
    throw error;
  }
}

async function hydrateSingleTaskProjectLinks(task: Task, options?: ServiceOptions): Promise<Task> {
  const [hydrated] = await hydrateTaskProjectLinks([task], options);
  return hydrated;
}

async function hydrateSingleTaskRelations(task: Task, options?: ServiceOptions): Promise<Task> {
  const withAreas = await hydrateSingleTaskAreaLinks(task, options);
  const withGoals = await hydrateSingleTaskGoalLinks(withAreas, options);
  return hydrateSingleTaskProjectLinks(withGoals, options);
}

async function parallelHydrateTasks(tasks: Task[], options?: ServiceOptions): Promise<Task[]> {
  if (tasks.length === 0) return tasks;
  const [withAreas, withGoals, withProjects] = await Promise.all([
    hydrateTaskAreaLinks(tasks, options),
    hydrateTaskGoalLinks(tasks, options),
    hydrateTaskProjectLinks(tasks, options),
  ]);
  return withAreas.map((task, i) => ({
    ...task,
    linkedGoalIds: withGoals[i]?.linkedGoalIds ?? [],
    linkedProjectIds: withProjects[i]?.linkedProjectIds ?? [],
  }));
}

// ─── Goal ID helpers ──────────────────────────────────────────────────────────

function extractGoalIds(input: { goal_ids?: string[] }): {
  goalIds: string[] | undefined;
  taskInput: Omit<typeof input, "goal_ids">;
} {
  const { goal_ids, ...taskInput } = input;
  return {
    goalIds: goal_ids ? Array.from(new Set(goal_ids)) : undefined,
    taskInput,
  };
}

// ─── Project ID helpers ───────────────────────────────────────────────────────

function extractTaskProjectIds<
  TInput extends { project_id?: string | null; project_ids?: string[] },
>(
  input: TInput,
): {
  projectIds: string[] | undefined;
  taskInput: Omit<TInput, "project_ids">;
} {
  const { project_ids, project_id, ...rest } = input;

  // Merge singular + plural so neither is silently dropped when both arrive.
  const hasProjectIds = Array.isArray(project_ids) && project_ids.length > 0;
  const hasProjectId = typeof project_id === "string" && project_id.length > 0;
  if (project_ids !== undefined || project_id !== undefined) {
    const normalizedProjectIds = dedupeProjectIds([
      ...(hasProjectIds ? project_ids : []),
      ...(hasProjectId ? [project_id] : []),
    ]);
    return {
      projectIds: normalizedProjectIds,
      taskInput: {
        ...rest,
        project_id: normalizedProjectIds[0] ?? null,
      } as Omit<TInput, "project_ids">,
    };
  }

  return {
    projectIds: undefined,
    taskInput: rest as Omit<TInput, "project_ids">,
  };
}

// ─── Service ──────────────────────────────────────────────────────────────────

/** Result of a task completion. `spawnedTaskId` is set only for recurring tasks. */
export interface CompleteTaskResult {
  completedTask: Task;
  spawnedTaskId?: string;
}

export interface ListPageOptions {
  offset?: number;
  limit?: number;
}

export const taskService = {
  async listForBrief(userId: string, today: string, options?: ServiceOptions) {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .select("id,name,due_date,priority,is_focused,status,project_id")
      .eq("user_id", userId)
      .eq("is_archived", false)
      .eq("is_completed", false)
      .or(`due_date.lte.${today},is_focused.eq.true`)
      .order("created_at", { ascending: false })
      .limit(LIST_SAFETY_CAP);
    if (error) throw new DatabaseError(error.message);
    return hydrateTaskProjectLinks(data ?? [], options);
  },

  async list(userId: string, options?: ServiceOptions & ListPageOptions): Promise<Task[]> {
    let query = (options?.supabase ?? createClient())
      .from("tasks")
      .select(TASK_SELECT)
      .eq("user_id", userId)
      .eq("is_archived", false)
      .order("created_at", { ascending: false });

    // Opt-in pagination: when a page is requested, fetch exactly that window;
    // otherwise fall back to the safety cap (unbounded lists are a scaling risk).
    if (options?.limit !== undefined) {
      const offset = options.offset ?? 0;
      query = query.range(offset, offset + options.limit - 1);
    } else {
      query = query.limit(LIST_SAFETY_CAP);
    }

    const { data, error } = await query;

    if (error) {
      throw new DatabaseError(error.message);
    }

    return parallelHydrateTasks(data || [], options);
  },

  async listArchived(userId: string, options?: ServiceOptions): Promise<Task[]> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .select(TASK_SELECT)
      .eq("user_id", userId)
      .eq("is_archived", true)
      .order("created_at", { ascending: false })
      .limit(LIST_SAFETY_CAP);

    if (error) {
      throw new DatabaseError(error.message);
    }

    return parallelHydrateTasks(data || [], options);
  },

  async getById(userId: string, id: string, options?: ServiceOptions): Promise<Task> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .select(TASK_SELECT)
      .eq("user_id", userId)
      .eq("id", id)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        throw new NotFoundError("Task", id);
      }
      throw new DatabaseError(error.message);
    }

    return hydrateSingleTaskRelations(data, options);
  },

  async create(
    userId: string,
    input: CreateTaskInput,
    options?: ServiceOptions & { starterTaskId?: string },
  ): Promise<Task> {
    try {
      const validated = createTaskSchema.parse(input);
      const { areaIds, taskInput: areaCleanedInput } = extractTaskAreaIds(validated);
      const { projectIds, taskInput: projectCleanedInput } =
        extractTaskProjectIds(areaCleanedInput);
      const { goalIds, taskInput } = extractGoalIds(projectCleanedInput);
      // Derive status from context, but preserve manual user picks for
      // non-inbox states (todo, in_progress, completed, archived).
      // This matches the edit-flow behaviour (task.service.ts update).
      const preservesManual =
        validated.status === TASK_STATUS.TODO ||
        validated.status === TASK_STATUS.IN_PROGRESS ||
        validated.status === TASK_STATUS.COMPLETED ||
        validated.status === TASK_STATUS.ARCHIVED;
      const derived = deriveTaskStatus({
        area_ids: areaIds,
        goal_ids: goalIds,
        project_ids: projectIds,
        due_date: validated.due_date as string | null | undefined,
      });
      const status = preservesManual ? validated.status ?? derived : derived;
      const isCompleted = status === TASK_STATUS.COMPLETED;
      const completedAt = isCompleted ? new Date().toISOString() : null;

      // Ownership gate BEFORE the insert: the singular area_id/project_id
      // values persist with the tasks row, and the API-key path uses a
      // service-role client that bypasses RLS — a foreign parent reference
      // must be rejected before anything commits (the junction-side asserts
      // in replace*Links run only after this insert).
      const sb = options?.supabase ?? createClient();
      if (areaIds?.length) {
        await assertOwnedIds(sb, "areas", userId, areaIds, "Area");
      }
      if (projectIds?.length) {
        await assertOwnedIds(sb, "projects", userId, projectIds, "Project");
      }

      // Only the onboarding caller supplies a stable per-row UUID. Keep
      // it out of the public create schema and use the primary key as the
      // deduplication boundary, including when an insert response is lost.
      const starterId = options?.starterTaskId;
      const { data, error } = await sb
        .from("tasks")
        .insert({
          ...taskInput,
          ...(starterId ? { id: starterId } : {}),
          status,
          is_completed: isCompleted,
          completed_at: completedAt,
          user_id: userId,
        })
        .select(TASK_SELECT)
        .single();

      if (starterId && error?.code === "23505") {
        // An earlier attempt can commit the row before link hydration fails.
        // Resume through the normal owner-scoped edit path so changed fields
        // and missing junctions are applied to that same task.
        const result = await this.update(userId, starterId, input, options);
        return "completedTask" in result ? result.completedTask : result;
      }
      if (error) {
        throw mapDatabaseError(error);
      }

      const needsTouch = (areaIds?.length ?? 0) > 0 || (goalIds?.length ?? 0) > 0 || (projectIds?.length ?? 0) > 0;

      // The row already has the final status. Recomputing between junction
      // writes sees only a subset of the links and can undo a manual choice.
      const links = { ...options, statusAlreadyDerived: true };
      if (areaIds?.length) {
        await this.replaceAreaLinks(userId, data.id, areaIds, links);
      }

      if (goalIds?.length) {
        await this.replaceGoalLinks(userId, data.id, goalIds, links);
      }

      if (projectIds?.length) {
        await this.replaceProjectLinks(userId, data.id, projectIds, links);
      }

      // Hydrate the relationship ids (linkedAreaIds, linkedGoalIds,
      // linkedProjectIds) so the creation response confirms link persistence
      // in the same round-trip — consistent with create_project. The touch
      // keeps the entity graph's updated_at in sync when links changed; the
      // hydrated row (from the join tables) carries the fresh link ids.
      const persisted = needsTouch
        ? await this.touch(userId, data.id, options)
        : data;
      return hydrateSingleTaskRelations(persisted, options);
    } catch (e) {
      // AppError subclasses (ownership NotFound/Forbidden denials included)
      // keep their status codes; only unknown failures re-wrap as 400.
      if (e instanceof AppError) throw e;
      if (e instanceof z.ZodError) throw new ValidationError("Validation failed", e.issues);
      throw new ValidationError(e instanceof Error ? e.message : "Validation failed");
    }
  },

  async update(
    userId: string,
    id: string,
    input: UpdateTaskInput,
    options?: ServiceOptions,
  ): Promise<Task | CompleteTaskResult> {
    try {
      const validated = updateTaskSchema.parse(input);
      const { areaIds, taskInput: areaCleanedInput } = extractTaskAreaIds(validated);
      const { projectIds, taskInput: projectCleanedInput } =
        extractTaskProjectIds(areaCleanedInput);
      const { goalIds, taskInput } = extractGoalIds(projectCleanedInput);
      const taskInputWide = taskInput as Record<string, unknown> & {
        status?: TaskStatus;
        is_completed?: boolean;
        previous_status?: TaskStatus | null;
        completed_at?: string | null;
        is_recurring?: boolean;
        repeat_every?: number | null;
        repeat_cycle?: Task["repeat_cycle"] | null;
      };

      // When the caller turns recurrence off, the DB check constraint
      // requires `repeat_every` and `repeat_cycle` to be null. Null them
      // out explicitly so a single partial update satisfies the invariant.
      if (taskInputWide.is_recurring === false) {
        taskInputWide.repeat_every = null;
        taskInputWide.repeat_cycle = null;
      }

      const touchesCompletion =
        taskInputWide.status !== undefined || taskInputWide.is_completed !== undefined;
      let currentForTransition: Awaited<ReturnType<typeof this.getById>> | null = null;
      if (touchesCompletion) {
        const current = await this.getById(userId, id, options);
        currentForTransition = current;
        const fallback = deriveTaskStatus({
          area_ids: current.linkedAreaIds,
          goal_ids: current.linkedGoalIds,
          project_ids: current.linkedProjectIds,
          due_date: current.due_date as string | null | undefined,
        });
        const syncPatch = resolveTaskCompletionOnUpdate({
          incomingStatus: taskInputWide.status,
          incomingIsCompleted: taskInputWide.is_completed,
          current: {
            status: current.status,
            is_completed: current.is_completed,
            previous_status: current.previous_status ?? null,
          },
          fallbackStatus: fallback,
          now: new Date().toISOString(),
        });
        Object.assign(taskInputWide, syncPatch);
      }

      // Recurring-aware delegation: when the resolved transition is a
      // completion flip on a recurring row, route through complete() /
      // uncomplete() so the spawn / cleanup RPC pair runs. Non-recurring
      // rows fall through to the in-place patch path below.
      if (currentForTransition) {
        const row = currentForTransition;
        const nowRecurring =
          row.is_recurring && row.repeat_every && row.repeat_cycle;
        const transitionedToCompleted =
          !row.is_completed && taskInputWide.is_completed === true;
        const transitionedFromCompleted =
          row.is_completed && taskInputWide.is_completed === false;

        // The recurrence RPCs accept a transition only. Returning early with
        // other fields in the request would report a successful, partial save.
        if ((nowRecurring || validated.is_recurring) && (transitionedToCompleted || transitionedFromCompleted) &&
            Object.keys(validated).some(key => key !== "status" && key !== "is_completed")) {
          throw new ValidationError("Save other edits separately from completing or reopening a recurring task.");
        }
        if (nowRecurring && transitionedToCompleted) {
          return this.complete(userId, id, options);
        }
        if (nowRecurring && transitionedFromCompleted) {
          return this.uncomplete(userId, id, options, validated.status);
        }
      }

      const touchesContext = areaIds !== undefined || goalIds !== undefined ||
        projectIds !== undefined || validated.due_date !== undefined;
      if (touchesContext && validated.is_completed !== true &&
          (validated.status === undefined || validated.status === TASK_STATUS.INBOX)) {
        const current = currentForTransition ?? await this.getById(userId, id, options);
        if (current.status === TASK_STATUS.INBOX || current.status === TASK_STATUS.TODO) {
          taskInputWide.status = deriveTaskStatus({
            area_ids: areaIds ?? current.linkedAreaIds,
            goal_ids: goalIds ?? current.linkedGoalIds,
            project_ids: projectIds ?? current.linkedProjectIds,
            due_date: validated.due_date === undefined ? current.due_date : validated.due_date,
          });
        }
      }

      // Ownership gate BEFORE the update: the singular area_id/project_id
      // values persist with the tasks row (see create).
      const sb = options?.supabase ?? createClient();
      if (areaIds?.length) {
        await assertOwnedIds(sb, "areas", userId, areaIds, "Area");
      }
      if (projectIds?.length) {
        await assertOwnedIds(sb, "projects", userId, projectIds, "Project");
      }

      const data = Object.keys(taskInput).length > 0
        ? await (async () => {
            const { data: updatedTask, error } = await sb
              .from("tasks")
              .update(taskInput)
              .eq("user_id", userId)
              .eq("id", id)
              .select(TASK_SELECT)
              .single();

            if (error) {
              if (error.code === "PGRST116") throw new NotFoundError("Task", id);
              throw new DatabaseError(error.message);
            }

            return updatedTask;
          })()
        : await this.getById(userId, id, options);

      const links = { ...options, statusAlreadyDerived: taskInputWide.status !== undefined };
      if (areaIds !== undefined) {
        await this.replaceAreaLinks(userId, id, areaIds, links);
      }

      if (goalIds !== undefined) {
        await this.replaceGoalLinks(userId, id, goalIds, links);
      }

      if (projectIds !== undefined) {
        await this.replaceProjectLinks(userId, id, projectIds, links);
      }

      if (areaIds !== undefined || goalIds !== undefined || projectIds !== undefined) {
        return this.touch(userId, id, options);
      }

      return data;
    } catch (e) {
      // AppError subclasses (ownership NotFound/Forbidden denials included)
      // keep their status codes; only unknown failures re-wrap as 400.
      if (e instanceof AppError) throw e;
      if (e instanceof z.ZodError) throw new ValidationError("Validation failed", e.issues);
      throw new ValidationError(e instanceof Error ? e.message : "Validation failed");
    }
  },

  async complete(userId: string, id: string, options?: ServiceOptions): Promise<CompleteTaskResult> {
    const current = await this.getById(userId, id, options);

    // Non-recurring tasks use the existing direct update path. This keeps
    // the legacy contract (returning just the task) for callers that don't
    // need to know about spawning.
    if (!current.is_recurring || !current.repeat_every || !current.repeat_cycle) {
      const patch = buildCompletePatch(current.status, new Date().toISOString());

      const { data, error } = await (options?.supabase ?? createClient())
        .from("tasks")
        .update(patch)
        .eq("user_id", userId)
        .eq("id", id)
        .select(TASK_SELECT)
        .single();

      if (error) {
        if (error.code === "PGRST116") throw new NotFoundError("Task", id);
        throw new DatabaseError(error.message);
      }

      return { completedTask: data };
    }

    // Forward-edge guard: if this row already spawned a descendant — in any
    // state (live, completed, archived) — the recurrence chain has moved past
    // it. Re-completing such a row is a historical correction (user
    // unchecked, fixed, re-checked), not a new occurrence; the spawn must
    // not run a second time or the workspace ends up with a duplicate sibling
    // of the chain tip. Polarity is opposite to the `uncomplete()` child
    // lookup: there we look for a *live* child to delete safely; here we look
    // for *any* descendant to prove the chain forked.
    const { data: existingChild, error: childLookupError } = await (options?.supabase ?? createClient())
      .from("tasks")
      .select("id")
      .eq("user_id", userId)
      .eq("recurrence_source_task_id", id)
      .limit(1)
      .maybeSingle();

    if (childLookupError) {
      throw new DatabaseError(childLookupError.message);
    }

    if (existingChild) {
      const patch = buildCompletePatch(current.status, new Date().toISOString());

      const { data, error } = await (options?.supabase ?? createClient())
        .from("tasks")
        .update(patch)
        .eq("user_id", userId)
        .eq("id", id)
        .select(TASK_SELECT)
        .single();

      if (error) {
        if (error.code === "PGRST116") throw new NotFoundError("Task", id);
        throw new DatabaseError(error.message);
      }

      return { completedTask: data };
    }

    // Recurring completion: atomically mark the source complete and spawn
    // the next instance via the `complete_recurring_task` RPC. The RPC copies
    // area/goal/project links and copies recurrence fields, so the spawned
    // row inherits the source's identity and is linked back to it.
    if (!current.due_date) {
      throw new ValidationError("Recurring task is missing a due_date");
    }

    const nextDueDate = computeNextTaskDueDate(
      current.due_date,
      current.repeat_every,
      current.repeat_cycle,
    );

    // The next instance should keep the source's pre-completion workflow
    // status — not the just-set `completed` status. Fall back through
    // `previous_status` first, then derive from context if the source row
    // somehow lacks both.
    const preCompletionStatus =
      (current.status !== TASK_STATUS.COMPLETED
        ? current.status
        : null) ??
      current.previous_status ??
      deriveTaskStatus({
        area_ids: current.linkedAreaIds,
        goal_ids: current.linkedGoalIds,
        project_ids: current.linkedProjectIds,
        due_date: nextDueDate,
      });

    const { data: rpcResult, error: rpcError } = await (options?.supabase ?? createClient())
      .rpc("complete_recurring_task", {
        p_task_id: id,
        p_next_due_date: nextDueDate,
        p_next_status: preCompletionStatus,
      })
      .single();

    if (rpcError) {
      throw new DatabaseError(rpcError.message);
    }

    const completedTask = await this.getById(userId, id, options);
    const spawnedTaskId =
      rpcResult && typeof rpcResult === "object" && "spawned_task_id" in rpcResult
        ? (rpcResult.spawned_task_id as string | null) ?? undefined
        : undefined;

    return { completedTask, spawnedTaskId };
  },

  /**
   * Undo a completion. For recurring tasks this also removes the spawned
   * next instance via `undo_complete_recurring_task` so the workspace isn't
   * left with a duplicate open task.
   */
  async undoComplete(
    userId: string,
    completedTaskId: string,
    spawnedTaskId?: string,
    options?: ServiceOptions,
  ): Promise<Task> {
    if (spawnedTaskId) {
      const { error } = await (options?.supabase ?? createClient()).rpc("undo_complete_recurring_task", {
        p_completed_task_id: completedTaskId,
        p_spawned_task_id: spawnedTaskId,
      });

      if (error) {
        throw new DatabaseError(error.message);
      }
    }

    return this.uncomplete(userId, completedTaskId, options);
  },

  async getByStatus(userId: string, status: TaskStatus, options?: ServiceOptions): Promise<Task[]> {
    let query = (options?.supabase ?? createClient())
      .from("tasks")
      .select(TASK_SELECT)
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (status === TASK_STATUS.ARCHIVED) {
      query = query.eq("is_archived", true);
    } else if (status === TASK_STATUS.COMPLETED) {
      query = query.eq("is_archived", false).eq("is_completed", true);
    } else {
      query = query.eq("is_archived", false).eq("status", status);
    }

    const { data, error } = await query;
    if (error) throw new DatabaseError(error.message);

    return parallelHydrateTasks(data || [], options);
  },

  async getOverdue(
    userId: string,
    options?: ServiceOptions & { timezone?: string },
  ): Promise<Task[]> {
    // due_date is a DATE (YYYY-MM-DD): resolve "today" as a date key in the
    // user's timezone, not server UTC. The previous
    // `new Date().toISOString().split("T")[0]` used UTC, so tasks due
    // "yesterday local / today UTC" were never reported overdue.
    const { timezone, ...queryOptions } = options ?? {};
    const today = getLocalDateKey(timezone);
    const { data, error } = await (queryOptions?.supabase ?? createClient())
      .from("tasks")
      .select(TASK_SELECT)
      .eq("user_id", userId)
      .eq("is_archived", false)
      .lt("due_date", today)
      .eq("is_completed", false)
      .order("due_date", { ascending: true });

    if (error) throw new DatabaseError(error.message);

    return parallelHydrateTasks(data || [], queryOptions);
  },

  async getFocused(userId: string, options?: ServiceOptions): Promise<Task[]> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .select(TASK_SELECT)
      .eq("user_id", userId)
      .eq("is_archived", false)
      .eq("is_focused", true)
      .eq("is_completed", false)
      .order("created_at", { ascending: false });

    if (error) throw new DatabaseError(error.message);

    return parallelHydrateTasks(data || [], options);
  },

  async uncomplete(userId: string, id: string, options?: ServiceOptions, requestedStatus?: TaskStatus): Promise<Task> {
    const current = await this.getById(userId, id, options);

    // Recurring-aware cleanup: if this row has a live spawned child, the
    // cleanup RPC deletes the child and its join rows atomically before we
    // uncomplete the parent. The RPC's own guard (matching the
    // `recurrence_source_task_id` pointer) protects against a wrong id.
    if (current.is_recurring && current.repeat_every && current.repeat_cycle) {
      const { data: child } = await (options?.supabase ?? createClient())
        .from("tasks")
        .select("id")
        .eq("user_id", userId)
        .eq("recurrence_source_task_id", id)
        .eq("is_completed", false)
        .eq("is_archived", false)
        .limit(1)
        .maybeSingle();

      if (child?.id) {
        const { error } = await (options?.supabase ?? createClient()).rpc("undo_complete_recurring_task", {
          p_completed_task_id: id,
          p_spawned_task_id: child.id,
        });

        if (error) {
          throw new DatabaseError(error.message);
        }
      }
    }

    const fallback = deriveTaskStatus({
      area_ids: current.linkedAreaIds,
      goal_ids: current.linkedGoalIds,
      project_ids: current.linkedProjectIds,
      due_date: current.due_date as string | null | undefined,
    });
    const patch = buildUncompletePatch(requestedStatus ?? current.previous_status ?? null, fallback);

    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .update(patch)
      .eq("user_id", userId)
      .eq("id", id)
      .select(TASK_SELECT)
      .single();

    if (error) {
      if (error.code === "PGRST116") throw new NotFoundError("Task", id);
      throw new DatabaseError(error.message);
    }

    return data;
  },

  async archive(userId: string, id: string, options?: ServiceOptions): Promise<Task> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .update({ is_archived: true })
      .eq("user_id", userId)
      .eq("id", id)
      .select(TASK_SELECT)
      .single();

    if (error) {
      if (error.code === "PGRST116") throw new NotFoundError("Task", id);
      throw new DatabaseError(error.message);
    }

    return data;
  },

  async permanentDelete(userId: string, id: string, options?: ServiceOptions): Promise<void> {
    // Junction cleanup is only ever allowed for a task the caller owns.
    await assertOwnedIds(options?.supabase ?? createClient(), "tasks", userId, [id], "Task");
    // Clean up join table rows first to avoid FK violations
    const areaIds = await this.getAreaLinks(userId, id, options);
    if (areaIds.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("task_areas")
        .delete()
        .eq("task_id", id);
      if (error && !isMissingTaskAreasTableError(error)) {
        throw mapJunctionWriteError(error);
      }
    }

    const { error: goalError } = await (options?.supabase ?? createClient())
      .from("goal_tasks")
      .delete()
      .eq("task_id", id);
    if (goalError) {
      throw mapJunctionWriteError(goalError);
    }

    const { error: projectError } = await (options?.supabase ?? createClient())
      .from("task_projects")
      .delete()
      .eq("task_id", id);
    if (projectError && !isMissingTaskProjectsTableError(projectError)) {
      throw mapJunctionWriteError(projectError);
    }

    const { error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .delete()
      .eq("user_id", userId)
      .eq("id", id);

    if (error) {
      throw mapJunctionWriteError(error);
    }
  },

  async restore(userId: string, id: string, options?: ServiceOptions): Promise<Task> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .update({ is_archived: false })
      .eq("user_id", userId)
      .eq("id", id)
      .select(TASK_SELECT)
      .single();

    if (error) {
      if (error.code === "PGRST116") throw new NotFoundError("Task", id);
      throw new DatabaseError(error.message);
    }

    return data;
  },

  async getWithRelations(
    userId: string,
    id: string,
    options?: ServiceOptions,
  ): Promise<{ goal_ids: string[]; area_ids: string[]; project_ids: string[] }> {
    // Tenant-safety: the API-key path uses a service-role client that
    // bypasses RLS, so the parent task must be bound to the caller.
    await assertOwnedIds(options?.supabase ?? createClient(), "tasks", userId, [id], "Task");
    const [goalResult, areaResult, projectResult] = await Promise.all([
      (options?.supabase ?? createClient()).from("goal_tasks").select("goal_id").eq("task_id", id),
      (options?.supabase ?? createClient()).from("task_areas").select("area_id").eq("task_id", id),
      (options?.supabase ?? createClient()).from("task_projects").select("project_id").eq("task_id", id),
    ]);

    if (goalResult.error) {
      throw new DatabaseError(goalResult.error.message);
    }

    if (areaResult.error) {
      if (!isMissingTaskAreasTableError(areaResult.error)) {
        throw new DatabaseError(areaResult.error.message);
      }
    }

    if (projectResult.error) {
      if (!isMissingTaskProjectsTableError(projectResult.error)) {
        throw new DatabaseError(projectResult.error.message);
      }
    }

    return {
      goal_ids: goalResult.data?.map((r) => r.goal_id) ?? [],
      area_ids: areaResult.error ? [] : (areaResult.data?.map((r) => r.area_id) ?? []),
      project_ids: projectResult.error ? [] : (projectResult.data?.map((r) => r.project_id) ?? []),
    };
  },

  async replaceAreaLinks(userId: string, taskId: string, areaIds: string[], options?: ServiceOptions): Promise<void> {
    const sb = options?.supabase ?? createClient();
    // Parent-side ownership: the API-key path uses a service-role client
    // that bypasses RLS, so the task id must be verified like the link
    // targets (mirrors permanentDelete).
    await assertOwnedIds(sb, "tasks", userId, [taskId], "Task");
    if (areaIds.length > 0) {
      await assertOwnedIds(sb, "areas", userId, areaIds, "Area");
    }
    const existingAreaIdsList = await this.getAreaLinks(userId, taskId, options);
    const existingAreaIds = new Set(existingAreaIdsList);
    const nextAreaIds = new Set(areaIds);
    const areaIdsToAdd = areaIds.filter((areaId) => !existingAreaIds.has(areaId));
    const areaIdsToRemove = existingAreaIdsList.filter((areaId) => !nextAreaIds.has(areaId));

    if (areaIdsToAdd.length > 0) {
      const { error } = await sb
        .from("task_areas")
        .insert(areaIdsToAdd.map((area_id) => ({ area_id, task_id: taskId })));

      if (error && !isMissingTaskAreasTableError(error)) {
        throw mapJunctionWriteError(error);
      }
    }

    if (areaIdsToRemove.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("task_areas")
        .delete()
        .eq("task_id", taskId)
        .in("area_id", areaIdsToRemove);

      if (error && !isMissingTaskAreasTableError(error)) {
        throw mapJunctionWriteError(error);
      }

      // Unlink the legacy primary too, otherwise the next read revives the removed link.
      const { error: primaryError } = await (options?.supabase ?? createClient())
        .from("tasks")
        .update({ area_id: areaIds[0] ?? null })
        .eq("user_id", userId)
        .eq("id", taskId)
        .in("area_id", areaIdsToRemove);
      if (primaryError) throw mapJunctionWriteError(primaryError);
    }

    await this.syncTaskStatusFromContext(userId, taskId, options);
  },

  async replaceGoalLinks(userId: string, taskId: string, goalIds: string[], options?: ServiceOptions): Promise<void> {
    const sb = options?.supabase ?? createClient();
    // Parent-side ownership (see replaceAreaLinks).
    await assertOwnedIds(sb, "tasks", userId, [taskId], "Task");
    if (goalIds.length > 0) {
      await assertOwnedIds(sb, "goals", userId, goalIds, "Goal");
    }
    const existingGoalIdsList = await this.getGoalLinks(userId, taskId, options);
    const existingGoalIds = new Set(existingGoalIdsList);
    const nextGoalIds = new Set(goalIds);
    const goalIdsToAdd = goalIds.filter((goalId) => !existingGoalIds.has(goalId));
    const goalIdsToRemove = existingGoalIdsList.filter((goalId) => !nextGoalIds.has(goalId));

    if (goalIdsToAdd.length > 0) {
      const { error } = await sb
        .from("goal_tasks")
        .insert(goalIdsToAdd.map((goal_id) => ({ goal_id, task_id: taskId })));

      if (error) throw mapJunctionWriteError(error);
    }

    if (goalIdsToRemove.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("goal_tasks")
        .delete()
        .eq("task_id", taskId)
        .in("goal_id", goalIdsToRemove);

      if (error) throw mapJunctionWriteError(error);
    }

    await this.syncTaskStatusFromContext(userId, taskId, options);
  },

  async replaceProjectLinks(
    userId: string,
    taskId: string,
    projectIds: string[],
    options?: ServiceOptions,
  ): Promise<void> {
    const sb = options?.supabase ?? createClient();
    // Parent-side ownership (see replaceAreaLinks).
    await assertOwnedIds(sb, "tasks", userId, [taskId], "Task");
    if (projectIds.length > 0) {
      await assertOwnedIds(sb, "projects", userId, projectIds, "Project");
    }
    const existingProjectIdsList = await this.getProjectLinks(userId, taskId, options);
    const existingProjectIds = new Set(existingProjectIdsList);
    const nextProjectIds = new Set(projectIds);
    const projectIdsToAdd = projectIds.filter(
      (projectId) => !existingProjectIds.has(projectId),
    );
    const projectIdsToRemove = existingProjectIdsList.filter(
      (projectId) => !nextProjectIds.has(projectId),
    );

    if (projectIdsToAdd.length > 0) {
      const { error } = await sb
        .from("task_projects")
        .insert(projectIdsToAdd.map((project_id) => ({ project_id, task_id: taskId })));

      if (error && !isMissingTaskProjectsTableError(error)) {
        throw mapJunctionWriteError(error);
      }
    }

    if (projectIdsToRemove.length > 0) {
      const { error } = await sb
        .from("task_projects")
        .delete()
        .eq("task_id", taskId)
        .in("project_id", projectIdsToRemove);

      if (error && !isMissingTaskProjectsTableError(error)) {
        throw mapJunctionWriteError(error);
      }

      // Unlink the legacy primary too, otherwise the next read revives the removed link.
      const { error: primaryError } = await (options?.supabase ?? createClient())
        .from("tasks")
        .update({ project_id: projectIds[0] ?? null })
        .eq("user_id", userId)
        .eq("id", taskId)
        .in("project_id", projectIdsToRemove);
      if (primaryError) throw mapJunctionWriteError(primaryError);
    }

    await this.syncTaskStatusFromContext(userId, taskId, options);
  },

  /** Re-derive a task's status from its current area + goal + project + due_date context. */
  async syncTaskStatusFromContext(userId: string, taskId: string, options?: ServiceOptions): Promise<void> {
    if (options?.statusAlreadyDerived) return;
    const { data: task, error: fetchError } = await (options?.supabase ?? createClient())
      .from("tasks")
      .select("status, area_id, project_id, due_date")
      .eq("user_id", userId)
      .eq("id", taskId)
      .maybeSingle();

    if (fetchError) {
      throw new DatabaseError(fetchError.message);
    }
    if (!task) return;

    // Terminal states are preserved: a completed/archived task is not
    // pulled back to inbox/todo by a later link/unlink.
    if (
      task.status === TASK_STATUS.IN_PROGRESS ||
      task.status === TASK_STATUS.COMPLETED ||
      task.status === TASK_STATUS.ARCHIVED
    ) {
      return;
    }

    const [areaIds, goalIds, projectIds] = await Promise.all([
      this.getAreaLinks(userId, taskId, options),
      this.getGoalLinks(userId, taskId, options),
      this.getProjectLinks(userId, taskId, options),
    ]);

    const derivedStatus = deriveTaskStatus({
      area_id: task.area_id,
      area_ids: areaIds,
      goal_ids: goalIds,
      project_id: task.project_id,
      project_ids: projectIds,
      due_date: task.due_date as string | null | undefined,
    });

    if (derivedStatus !== task.status) {
      const { error } = await (options?.supabase ?? createClient())
        .from("tasks")
        .update({ status: derivedStatus })
        .eq("id", taskId)
        .eq("user_id", userId);

      if (error) {
        throw new DatabaseError(error.message);
      }
    }
  },

  async listByGoal(userId: string, goalId: string, options?: ServiceOptions): Promise<Task[]> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("goal_tasks")
      .select("task:tasks(*)")
      .eq("goal_id", goalId);

    if (error) throw new DatabaseError(error.message);

    const tasks = (data ?? []).map((r) => r.task as unknown as Task).filter(Boolean);
    return parallelHydrateTasks(tasks, options);
  },

  async touch(userId: string, id: string, options?: ServiceOptions): Promise<Task> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .update({ updated_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("id", id)
      .select(TASK_SELECT)
      .single();

    if (error) {
      if (error.code === "PGRST116") throw new NotFoundError("Task", id);
      throw new DatabaseError(error.message);
    }

    return data;
  },

  /**
   * One-shot backfill: re-derive status for every non-terminal task that
   * is currently sitting on a stale bucket. Terminal states (completed,
   * archived) are preserved. Used by the inbox page to surface tasks that
   * should already be in the inbox but were created before the
   * caller-supplied status override was wired in.
   *
   * Per-row status updates are issued (not a blanket update to a single
   * value) because a due date and a context link are both required.
   */
  async backfillStaleStatuses(userId: string, options?: ServiceOptions): Promise<number> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("tasks")
      .select(TASK_SELECT)
      .eq("user_id", userId)
      .eq("is_archived", false)
      .not("status", "in", `(${TASK_STATUS.TODO},${TASK_STATUS.IN_PROGRESS},${TASK_STATUS.COMPLETED},${TASK_STATUS.ARCHIVED})`);

    if (error) {
      throw mapJunctionWriteError(error);
    }

    const tasks = data ?? [];
    if (tasks.length === 0) return 0;
    const taskIds = tasks.map((t) => t.id);

    // The junction cleanup below is scoped to these ids; keep the write
    // tenant-scoped at the application layer too.
    await assertOwnedIds(options?.supabase ?? createClient(), "tasks", userId, taskIds, "Task");

    // Batch every junction read with a single .in(ids) query instead of three
    // per-row lookups (the old loop was O(rows) round trips). Derive in memory.
    const supabase = options?.supabase ?? createClient();
    const [areaLinks, goalLinks, projectLinks] = await Promise.all([
      supabase.from("task_areas").select("task_id, area_id").in("task_id", taskIds),
      supabase.from("goal_tasks").select("task_id, goal_id").in("task_id", taskIds),
      supabase.from("task_projects").select("task_id, project_id").in("task_id", taskIds),
    ]);

    if (areaLinks.error && !isMissingTaskAreasTableError(areaLinks.error)) {
      throw new DatabaseError(areaLinks.error.message);
    }
    if (goalLinks.error) {
      throw new DatabaseError(goalLinks.error.message);
    }
    if (projectLinks.error && !isMissingTaskProjectsTableError(projectLinks.error)) {
      throw new DatabaseError(projectLinks.error.message);
    }

    const areasByTask = new Map<string, string[]>();
    for (const row of areaLinks.data ?? []) {
      areasByTask.set(row.task_id, [...(areasByTask.get(row.task_id) ?? []), row.area_id]);
    }
    const goalsByTask = new Map<string, string[]>();
    for (const row of goalLinks.data ?? []) {
      goalsByTask.set(row.task_id, [...(goalsByTask.get(row.task_id) ?? []), row.goal_id]);
    }
    const projectsByTask = new Map<string, string[]>();
    for (const row of projectLinks.data ?? []) {
      projectsByTask.set(row.task_id, [...(projectsByTask.get(row.task_id) ?? []), row.project_id]);
    }

    // Bucket rows by the status they should become so we can issue ONE update
    // per distinct status instead of one update per row.
    const idsByDerivedStatus = new Map<TaskStatus, string[]>();
    for (const task of tasks) {
      const derived = deriveTaskStatus({
        area_id: task.area_id,
        area_ids: areasByTask.get(task.id) ?? [],
        goal_ids: goalsByTask.get(task.id) ?? [],
        project_id: task.project_id,
        project_ids: projectsByTask.get(task.id) ?? [],
        due_date: task.due_date as string | null | undefined,
      });
      if (derived !== task.status) {
        idsByDerivedStatus.set(derived, [...(idsByDerivedStatus.get(derived) ?? []), task.id]);
      }
    }

    let fixed = 0;
    for (const [status, ids] of idsByDerivedStatus) {
      const { error: updateError } = await (options?.supabase ?? createClient())
        .from("tasks")
        .update({ status })
        .in("id", ids)
        .eq("user_id", userId);
      if (updateError) {
        throw mapJunctionWriteError(updateError);
      }
      fixed += ids.length;
    }

    return fixed;
  },

  async getGoalLinks(userId: string, taskId: string, options?: ServiceOptions): Promise<string[]> {
    const sb = options?.supabase ?? createClient();
    // Tenant-safety: the API-key path uses a service-role client that
    // bypasses RLS, so the parent task must be bound to the caller before
    // the junction read.
    await assertOwnedIds(sb, "tasks", userId, [taskId], "Task");
    const { data, error } = await sb
      .from("goal_tasks")
      .select("goal_id")
      .eq("task_id", taskId);
    if (error) throw new DatabaseError(error.message);
    return data?.map((r) => r.goal_id) ?? [];
  },

  async getAreaLinks(userId: string, taskId: string, options?: ServiceOptions): Promise<string[]> {
    const sb = options?.supabase ?? createClient();
    // Tenant-safety (see getGoalLinks).
    await assertOwnedIds(sb, "tasks", userId, [taskId], "Task");
    const result = await sb.from("task_areas").select("area_id").eq("task_id", taskId);
    if (result.error) {
      if (isMissingTaskAreasTableError(result.error)) return [];
      throw new DatabaseError(result.error.message);
    }
    return result.data?.map((r) => r.area_id) ?? [];
  },

  async getProjectLinks(userId: string, taskId: string, options?: ServiceOptions): Promise<string[]> {
    const sb = options?.supabase ?? createClient();
    // Tenant-safety (see getGoalLinks).
    await assertOwnedIds(sb, "tasks", userId, [taskId], "Task");
    const result = await sb
      .from("task_projects")
      .select("project_id")
      .eq("task_id", taskId);
    if (result.error) {
      if (isMissingTaskProjectsTableError(result.error)) return [];
      throw new DatabaseError(result.error.message);
    }
    return result.data?.map((r) => r.project_id) ?? [];
  },

  hydrateTaskAreaLinks,
  hydrateTaskGoalLinks,
  hydrateTaskProjectLinks,
};
