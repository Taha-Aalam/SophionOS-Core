import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "../supabase/client";
import type {
  CreateNoteInput,
  Note,
  RelatedNotebookGroup,
  UpdateNoteInput,
} from "../types/domain.types";
import { createNoteSchema, updateNoteSchema } from "../validators/note.schema";
import { AppError, DatabaseError, NotFoundError, ValidationError, mapDatabaseError } from "../api/error-handler";
import { assertOwnedIds, mapJunctionWriteError } from "../api/ownership";
import { LIST_SAFETY_CAP, NOTE_STATUS, type NoteStatus } from "../utils/constants";
import { deriveNoteStatus } from "../utils/status-routing";
import {
  buildSlug,
  dedupeAreaIds,
  extractGoalIds,
  extractNoteAreaIds,
  extractProjectIds,
  extractTaskIds,
  isMissingNoteAreasTableError,
  isMissingTaskNotesTableError,
  isValidUUID,
  normalizeTypeSlug,
} from "./note.helpers";

type ServiceOptions = { supabase?: SupabaseClient };

const NOTE_SELECT =
  "id, user_id, area_id, project_id, topic_id, name, slug, content, type, status, favorite, pin, is_archived, metadata, created_at, updated_at";

function withPrimaryAreaLinks(notes: Note[]): Note[] {
  return notes.map((note) => ({
    ...note,
    linkedAreaIds: dedupeAreaIds([note.area_id]),
  }));
}

async function hydrateNoteAreaLinks(notes: Note[], options?: ServiceOptions): Promise<Note[]> {
  if (notes.length === 0) return notes;

  const noteIds = notes.map((n) => n.id);

  try {
    const result = await (options?.supabase ?? createClient())
      .from("note_areas")
      .select("note_id, area_id")
      .in("note_id", noteIds);

    if (result.error) {
      if (isMissingNoteAreasTableError(result.error)) {
        return withPrimaryAreaLinks(notes);
      }
      throw new DatabaseError(result.error.message);
    }

    const areaIdsByNoteId = new Map<string, string[]>();
    for (const row of result.data ?? []) {
      const current = areaIdsByNoteId.get(row.note_id) ?? [];
      current.push(row.area_id);
      areaIdsByNoteId.set(row.note_id, current);
    }

    return notes.map((note) => ({
      ...note,
      linkedAreaIds: dedupeAreaIds([note.area_id, ...(areaIdsByNoteId.get(note.id) ?? [])]),
    }));
  } catch (error) {
    if (isMissingNoteAreasTableError(error)) {
      return withPrimaryAreaLinks(notes);
    }
    throw error;
  }
}

async function hydrateNoteGoalLinks(notes: Note[], options?: ServiceOptions): Promise<Note[]> {
  if (notes.length === 0) return notes;

  const noteIds = notes.map((n) => n.id);

  const result = await (options?.supabase ?? createClient())
    .from("goal_notes")
    .select("note_id, goal_id")
    .in("note_id", noteIds);

  if (result.error) {
    throw new DatabaseError(result.error.message);
  }

  const goalIdsByNoteId = new Map<string, string[]>();
  for (const row of result.data ?? []) {
    const current = goalIdsByNoteId.get(row.note_id) ?? [];
    current.push(row.goal_id);
    goalIdsByNoteId.set(row.note_id, current);
  }

  return notes.map((note) => ({
    ...note,
    linkedGoalIds: goalIdsByNoteId.get(note.id) ?? [],
  }));
}

async function hydrateNoteTaskLinks(notes: Note[], options?: ServiceOptions): Promise<Note[]> {
  if (notes.length === 0) return notes;

  const noteIds = notes.map((n) => n.id);

  try {
    const result = await (options?.supabase ?? createClient())
      .from("task_notes")
      .select("note_id, task_id")
      .in("note_id", noteIds);

    if (result.error) {
      if (isMissingTaskNotesTableError(result.error)) {
        return notes.map((n) => ({ ...n, linkedTaskIds: [] }));
      }
      throw new DatabaseError(result.error.message);
    }

    const taskIdsByNoteId = new Map<string, string[]>();
    for (const row of result.data ?? []) {
      const current = taskIdsByNoteId.get(row.note_id) ?? [];
      current.push(row.task_id);
      taskIdsByNoteId.set(row.note_id, current);
    }

    return notes.map((note) => ({
      ...note,
      linkedTaskIds: taskIdsByNoteId.get(note.id) ?? [],
    }));
  } catch (error) {
    if (isMissingTaskNotesTableError(error)) {
      return notes.map((n) => ({ ...n, linkedTaskIds: [] }));
    }
    throw error;
  }
}

async function hydrateNoteProjectLinks(notes: Note[], options?: ServiceOptions): Promise<Note[]> {
  if (notes.length === 0) return notes;

  const noteIds = notes.map((n) => n.id);

  try {
    const result = await (options?.supabase ?? createClient())
      .from("note_projects")
      .select("note_id, project_id")
      .in("note_id", noteIds);

    if (result.error) {
      if (result.error.code === "42P01") {
        return notes.map((note) => ({
          ...note,
          linkedProjectIds: dedupeAreaIds([note.project_id]),
        }));
      }
      throw new DatabaseError(result.error.message);
    }

    const projectIdsByNoteId = new Map<string, string[]>();
    for (const row of result.data ?? []) {
      const current = projectIdsByNoteId.get(row.note_id) ?? [];
      current.push(row.project_id);
      projectIdsByNoteId.set(row.note_id, current);
    }

    return notes.map((note) => ({
      ...note,
      linkedProjectIds: dedupeAreaIds([
        note.project_id,
        ...(projectIdsByNoteId.get(note.id) ?? []),
      ]),
    }));
  } catch (error) {
    if (error instanceof DatabaseError) throw error;
    return notes.map((note) => ({
      ...note,
      linkedProjectIds: dedupeAreaIds([note.project_id]),
    }));
  }
}

async function hydrateNoteNotebookLinks(notes: Note[], options?: ServiceOptions): Promise<Note[]> {
  if (notes.length === 0) return notes;
  const noteIds = notes.map((n) => n.id);
  const { data, error } = await (options?.supabase ?? createClient())
    .from("note_notebooks")
    .select("note_id, notebook")
    .in("note_id", noteIds);
  if (error) {
    if (error.code === "42P01") {
      return notes.map((note) => ({ ...note, notebooks: [] }));
    }
    throw new DatabaseError(error.message);
  }
  const byNote = new Map<string, string[]>();
  for (const row of data ?? []) {
    byNote.set(row.note_id, [...(byNote.get(row.note_id) ?? []), row.notebook]);
  }
  return notes.map((note) => ({ ...note, notebooks: (byNote.get(note.id) ?? []).sort() }));
}

async function hydrateNoteRelations(notes: Note[], options?: ServiceOptions): Promise<Note[]> {
  if (notes.length === 0) return notes;

  // Junction tables are independent: fan out in parallel instead of 5 serial
  // round trips (dashboard SSR + list pages). Merge link fields by note id.
  const [withAreas, withGoals, withProjects, withTasks, withNotebooks] = await Promise.all([
    hydrateNoteAreaLinks(notes, options),
    hydrateNoteGoalLinks(notes, options),
    hydrateNoteProjectLinks(notes, options),
    hydrateNoteTaskLinks(notes, options),
    hydrateNoteNotebookLinks(notes, options),
  ]);

  const goalsById = new Map(withGoals.map((note) => [note.id, note]));
  const projectsById = new Map(withProjects.map((note) => [note.id, note]));
  const tasksById = new Map(withTasks.map((note) => [note.id, note]));
  const notebooksById = new Map(withNotebooks.map((note) => [note.id, note]));

  return withAreas.map((note) => {
    const goals = goalsById.get(note.id);
    const projects = projectsById.get(note.id);
    const tasks = tasksById.get(note.id);
    const notebooks = notebooksById.get(note.id);
    return {
      ...note,
      linkedGoalIds: goals?.linkedGoalIds ?? [],
      linkedProjectIds: projects?.linkedProjectIds ?? [],
      linkedTaskIds: tasks?.linkedTaskIds ?? [],
      notebooks: notebooks?.notebooks ?? [],
    };
  });
}

async function hydrateSingleNoteRelations(note: Note, options?: ServiceOptions): Promise<Note> {
  const [hydrated] = await hydrateNoteRelations([note], options);
  return hydrated;
}

async function upsertNoteType(userId: string, typeName: string, options?: ServiceOptions): Promise<void> {
  const slug = normalizeTypeSlug(typeName);
  if (!slug) return;

  const { error } = await (options?.supabase ?? createClient())
    .from("note_types")
    .upsert({ user_id: userId, name: typeName.trim(), slug }, { onConflict: "user_id,slug" });

  if (error) {
    if (!isMissingNoteAreasTableError(error)) {
      throw new DatabaseError(error.message);
    }
  }
}

export const noteService = {
  async list(
    userId: string,
    filters?: {
      status?: NoteStatus | "all";
      favorite?: boolean;
      areaId?: string;
      projectId?: string;
      includeArchived?: boolean;
    },
    options?: ServiceOptions,
  ): Promise<Note[]> {
    let query = (options?.supabase ?? createClient())
      .from("notes")
      .select(NOTE_SELECT)
      .eq("user_id", userId);

    if (!filters?.includeArchived) {
      query = query.eq("is_archived", false);
    }

    if (filters?.status && filters.status !== "all") {
      query = query.eq("status", filters.status);
    }
    if (filters?.favorite !== undefined) {
      query = query.eq("favorite", filters.favorite);
    }
    // notebook column dropped in favor of note_notebooks junction table
    if (filters?.areaId) {
      query = query.eq("area_id", filters.areaId);
    }
    if (filters?.projectId) {
      query = query.eq("project_id", filters.projectId);
    }

    const { data, error } = await query.order("updated_at", { ascending: false }).limit(LIST_SAFETY_CAP);
    if (error) {
      throw new DatabaseError(error.message);
    }

    return hydrateNoteRelations(data || [], options);
  },

  async getById(userId: string, id: string, options?: ServiceOptions): Promise<Note> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("notes")
      .select(NOTE_SELECT)
      .eq("user_id", userId)
      .eq("id", id)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        throw new NotFoundError("Note", id);
      }
      throw new DatabaseError(error.message);
    }

    return hydrateSingleNoteRelations(data, options);
  },

  async getBySlug(userId: string, slug: string, options?: ServiceOptions): Promise<Note | null> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("notes")
      .select(NOTE_SELECT)
      .eq("user_id", userId)
      .eq("slug", slug)
      .maybeSingle();

    if (error) {
      throw new DatabaseError(error.message);
    }

    if (!data) return null;
    return hydrateSingleNoteRelations(data, options);
  },

  /** Resolves by UUID when identifier looks like a UUID, otherwise tries slug. */
  async getByIdentifier(userId: string, identifier: string, options?: ServiceOptions): Promise<Note> {
    if (isValidUUID(identifier)) {
      return this.getById(userId, identifier, options);
    }
    const note = await this.getBySlug(userId, identifier, options);
    if (!note) {
      throw new NotFoundError("Note", identifier);
    }
    return note;
  },

  async create(userId: string, input: CreateNoteInput, options?: ServiceOptions): Promise<Note> {
    try {
      const { notebooks: notebooksInput, ...inputWithoutNotebooks } = input;
      const notebooks = Array.from(
        new Set((notebooksInput ?? []).map((n) => n.trim()).filter((n) => n.length > 0)),
      );
      const validated = createNoteSchema.parse(inputWithoutNotebooks);
      // `notebooks` is a relation, not a column on `notes`. Strip it after
      // schema validation so the insert payload doesn't reference a missing
      // column. Junction rows are written separately via replaceNotebooks().
      const { notebooks: _notebooksValidated, ...validatedForInsert } = validated;
      const { areaIds, noteInput: areaCleanedInput } = extractNoteAreaIds(validatedForInsert);
      const { goalIds, noteInput: goalCleanedInput } = extractGoalIds(areaCleanedInput);
      const { noteInput: projectCleanedInput } = extractProjectIds(goalCleanedInput);
      const projectIds = dedupeAreaIds([validated.project_id, ...validated.project_ids]);
      const { taskIds, noteInput: taskCleanedInput } = extractTaskIds(projectCleanedInput);

      // Derive status from context, but preserve manual user picks for
      // non-inbox states (active, completed, archive).
      // This matches the edit-flow behaviour (note.service.ts update).
      const preservesManual =
        validated.status === NOTE_STATUS.ACTIVE ||
        validated.status === NOTE_STATUS.COMPLETED ||
        validated.status === NOTE_STATUS.ARCHIVE;
      const derived = deriveNoteStatus({
        area_ids: areaIds,
        project_ids: projectIds,
        goal_ids: goalIds,
        task_ids: taskIds,
        topic_id: validated.topic_id,
      });
      const status = preservesManual ? validated.status ?? derived : derived;

      // Ownership gate BEFORE the insert (mirrors task.service.create): the
      // singular area_id/project_id/topic_id values persist with the notes
      // row, the API-key path uses a service-role client that bypasses RLS,
      // and topic_id previously had no gate at all.
      const sb = options?.supabase ?? createClient();
      const noteAreaIds = areaIds ?? (validated.area_id ? [validated.area_id] : undefined);
      if (noteAreaIds?.length) {
        await assertOwnedIds(sb, "areas", userId, noteAreaIds, "Area");
      }
      if (projectIds.length) {
        await assertOwnedIds(sb, "projects", userId, projectIds, "Project");
      }
      if (validated.topic_id) {
        await assertOwnedIds(sb, "topics", userId, [validated.topic_id], "Topic");
      }

      if (validated.type) {
        await upsertNoteType(userId, validated.type, options);
      }

      const baseSlug = buildSlug(validated.name);
      let slug = baseSlug;
      let counter = 2;
      let data: Note | null = null;

      while (!data) {
        const { data: insertData, error } = await sb
          .from("notes")
          .insert({ ...taskCleanedInput, status, user_id: userId, slug })
          .select(NOTE_SELECT)
          .single();

        if (!error) {
          data = insertData;
          break;
        }

        if (error.code === "23505") {
          slug = `${baseSlug}-${counter}`;
          counter++;
          continue;
        }

        throw mapDatabaseError(error);
      }

      if (areaIds?.length) {
        await this.replaceAreaLinks(userId, data.id, areaIds, options);
      }

      if (goalIds?.length) {
        await this.replaceGoalLinks(userId, data.id, goalIds, options);
      }

      if (projectIds?.length) {
        await this.replaceProjectLinks(userId, data.id, projectIds, options);
      }

      if (taskIds?.length) {
        await this.replaceTaskLinks(userId, data.id, taskIds, options);
      }

      if (notebooks.length) {
        await this.replaceNotebooks(userId, data.id, notebooks, options);
      }

      return hydrateSingleNoteRelations(data, options);
    } catch (e) {
      // AppError subclasses (ownership NotFound/Forbidden denials included)
      // keep their status codes; only unknown failures re-wrap as 400.
      if (e instanceof AppError) throw e;
      if (e instanceof z.ZodError) throw new ValidationError("Validation failed", e.issues);
      throw new ValidationError(e instanceof Error ? e.message : "Validation failed");
    }
  },

  async update(userId: string, id: string, input: UpdateNoteInput, options?: ServiceOptions): Promise<Note> {
    try {
      const { goal_ids, task_ids, project_ids, notebooks, ...rest } = input;
      const goalIds = goal_ids ? Array.from(new Set(goal_ids)) : undefined;
      const taskIds = task_ids ? Array.from(new Set(task_ids)) : undefined;
      const projectIds = project_ids !== undefined ? [...new Set(project_ids)] :
        input.project_id === undefined ? undefined : input.project_id ? [input.project_id] : [];
      const { areaIds, noteInput: areaCleanedInput } = extractNoteAreaIds({ ...rest, project_ids });
      const { noteInput: projectCleanedInput } = extractProjectIds(areaCleanedInput);
      const noteInputFinal = projectIds !== undefined
        ? { ...projectCleanedInput, project_id: projectIds[0] ?? null }
        : projectCleanedInput;
      const validated = updateNoteSchema.parse(noteInputFinal);
      const changesContext = areaIds !== undefined || goalIds !== undefined ||
        projectIds !== undefined || taskIds !== undefined || validated.topic_id !== undefined;
      if (changesContext && (!validated.status || validated.status === "inbox" || validated.status === "to_review")) {
        const current = await this.getById(userId, id, options);
        if (validated.status || current.status === "inbox" || current.status === "to_review") {
          validated.status = deriveNoteStatus({
            area_ids: areaIds ?? current.linkedAreaIds,
            project_ids: projectIds ?? current.linkedProjectIds,
            goal_ids: goalIds ?? current.linkedGoalIds,
            task_ids: taskIds ?? current.linkedTaskIds,
            topic_id: validated.topic_id === undefined ? current.topic_id : validated.topic_id,
          });
        }
      }

      // Ownership gate BEFORE the update (see create): singular
      // area_id/project_id/topic_id values persist with the notes row.
      const sb = options?.supabase ?? createClient();
      const updateAreaIds =
        areaIds && areaIds.length > 0
          ? areaIds
          : validated.area_id
            ? [validated.area_id as string]
            : undefined;
      const updateProjectIds =
        projectIds && projectIds.length > 0
          ? projectIds
          : validated.project_id
            ? [validated.project_id as string]
            : undefined;
      if (updateAreaIds?.length) {
        await assertOwnedIds(sb, "areas", userId, updateAreaIds, "Area");
      }
      if (updateProjectIds?.length) {
        await assertOwnedIds(sb, "projects", userId, updateProjectIds, "Project");
      }
      if (validated.topic_id) {
        await assertOwnedIds(sb, "topics", userId, [validated.topic_id as string], "Topic");
      }

      if (validated.type) {
        await upsertNoteType(userId, validated.type, options);
      }

      const note = Object.keys(validated).length > 0
        ? await (async () => {
            const { data, error } = await sb
              .from("notes")
              .update(validated)
              .eq("user_id", userId)
              .eq("id", id)
              .select(NOTE_SELECT)
              .single();

            if (error) {
              if (error.code === "PGRST116") {
                throw new NotFoundError("Note", id);
              }
              throw new DatabaseError(error.message);
            }

            return data;
          })()
        : await (async () => {
            const { data, error } = await (options?.supabase ?? createClient())
              .from("notes")
              .select(NOTE_SELECT)
              .eq("user_id", userId)
              .eq("id", id)
              .single();

            if (error) {
              if (error.code === "PGRST116") {
                throw new NotFoundError("Note", id);
              }
              throw new DatabaseError(error.message);
            }

            return data;
          })();

      if (areaIds !== undefined) {
        await this.replaceAreaLinks(userId, id, areaIds, options);
      }

      if (goalIds !== undefined) {
        await this.replaceGoalLinks(userId, id, goalIds, options);
      }

      if (projectIds !== undefined) {
        await this.replaceProjectLinks(userId, id, projectIds, options);
      }

      if (taskIds !== undefined) {
        await this.replaceTaskLinks(userId, id, taskIds, options);
      }

      if (notebooks !== undefined) {
        await this.replaceNotebooks(userId, id, notebooks, options);
      }

      return hydrateSingleNoteRelations(note, options);
    } catch (e) {
      // AppError subclasses (ownership NotFound/Forbidden denials included)
      // keep their status codes; only unknown failures re-wrap as 400.
      if (e instanceof AppError) throw e;
      if (e instanceof z.ZodError) throw new ValidationError("Validation failed", e.issues);
      throw new ValidationError(e instanceof Error ? e.message : "Validation failed");
    }
  },

  async archive(userId: string, id: string, options?: ServiceOptions): Promise<Note> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("notes")
      .update({ is_archived: true })
      .eq("user_id", userId)
      .eq("id", id)
      .select(NOTE_SELECT)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        throw new NotFoundError("Note", id);
      }
      throw new DatabaseError(error.message);
    }

    return hydrateSingleNoteRelations(data, options);
  },

  async delete(userId: string, id: string, options?: ServiceOptions): Promise<void> {
    const { error } = await (options?.supabase ?? createClient())
      .from("notes")
      .delete()
      .eq("user_id", userId)
      .eq("id", id);

    if (error) {
      throw new DatabaseError(error.message);
    }
  },

  async listByArea(userId: string, areaId: string, options?: ServiceOptions): Promise<Note[]> {
    return this.list(userId, { areaId }, options);
  },

  async listByTopic(userId: string, topicId: string, options?: ServiceOptions): Promise<Note[]> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("notes")
      .select(NOTE_SELECT)
      .eq("user_id", userId)
      .eq("topic_id", topicId)
      .order("updated_at", { ascending: false });

    if (error) throw new DatabaseError(error.message);
    return hydrateNoteRelations(data ?? [], options);
  },

  async listByProject(userId: string, projectId: string, options?: ServiceOptions): Promise<Note[]> {
    const { data: links, error: linksError } = await (options?.supabase ?? createClient())
      .from("note_projects")
      .select("note_id")
      .eq("project_id", projectId);

    if (linksError) {
      if (linksError.code === "42P01") return [];
      throw new DatabaseError(linksError.message);
    }

    const noteIds = (links ?? []).map((l) => l.note_id);
    if (noteIds.length === 0) return [];

    const { data, error } = await (options?.supabase ?? createClient())
      .from("notes")
      .select(NOTE_SELECT)
      .eq("user_id", userId)
      .in("id", noteIds)
      .order("updated_at", { ascending: false });

    if (error) throw new DatabaseError(error.message);
    return hydrateNoteRelations(data ?? [], options);
  },

  async listNotebooks(userId: string, options?: ServiceOptions): Promise<string[]> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("note_notebooks")
      .select("notebook, notes!inner(user_id)")
      .eq("notes.user_id", userId);
    if (error) {
      if (error.code === "42P01") return [];
      throw new DatabaseError(error.message);
    }
    const set = new Set<string>();
    for (const row of data ?? []) set.add(row.notebook);
    return Array.from(set).sort();
  },

  async listByGoal(userId: string, goalId: string, options?: ServiceOptions): Promise<Note[]> {
    const sb = options?.supabase ?? createClient();
    // Tenant-safety: the API-key path uses a service-role client that bypasses
    // RLS, so the parent goal must be bound to the caller before hydration.
    await assertOwnedIds(sb, "goals", userId, [goalId], "Goal");
    const { data, error } = await sb
      .from("goal_notes")
      .select("note:notes(*)")
      .eq("goal_id", goalId);

    if (error) {
      throw new DatabaseError(error.message);
    }

    const notes = (data ?? []).map((r) => r.note as unknown as Note).filter(Boolean);
    return hydrateNoteRelations(notes, options);
  },

  async linkToGoal(userId: string, goalId: string, noteId: string, options?: ServiceOptions): Promise<void> {
    const sb = options?.supabase ?? createClient();
    await assertOwnedIds(sb, "goals", userId, [goalId], "Goal");
    await assertOwnedIds(sb, "notes", userId, [noteId], "Note");
    const { error } = await sb
      .from("goal_notes")
      .upsert({ goal_id: goalId, note_id: noteId });

    if (error) {
      throw mapJunctionWriteError(error);
    }

    await this.syncNoteStatusFromContext(noteId, options);
  },

  async unlinkFromGoal(userId: string, goalId: string, noteId: string, options?: ServiceOptions): Promise<void> {
    const sb = options?.supabase ?? createClient();
    await assertOwnedIds(sb, "goals", userId, [goalId], "Goal");
    await assertOwnedIds(sb, "notes", userId, [noteId], "Note");
    const { error } = await sb
      .from("goal_notes")
      .delete()
      .eq("goal_id", goalId)
      .eq("note_id", noteId);

    if (error) {
      throw mapJunctionWriteError(error);
    }

    await this.syncNoteStatusFromContext(noteId, options);
  },

  async linkToTask(userId: string, taskId: string, noteId: string, options?: ServiceOptions): Promise<void> {
    const sb = options?.supabase ?? createClient();
    await assertOwnedIds(sb, "tasks", userId, [taskId], "Task");
    await assertOwnedIds(sb, "notes", userId, [noteId], "Note");
    const { error } = await sb
      .from("task_notes")
      .upsert({ task_id: taskId, note_id: noteId });

    if (error) {
      if (!isMissingTaskNotesTableError(error)) {
        throw mapJunctionWriteError(error);
      }
    }

    await this.syncNoteStatusFromContext(noteId, options);
  },

  async unlinkFromTask(userId: string, taskId: string, noteId: string, options?: ServiceOptions): Promise<void> {
    const sb = options?.supabase ?? createClient();
    await assertOwnedIds(sb, "tasks", userId, [taskId], "Task");
    await assertOwnedIds(sb, "notes", userId, [noteId], "Note");
    const { error } = await sb
      .from("task_notes")
      .delete()
      .eq("task_id", taskId)
      .eq("note_id", noteId);

    if (error) {
      if (!isMissingTaskNotesTableError(error)) {
        throw mapJunctionWriteError(error);
      }
    }

    await this.syncNoteStatusFromContext(noteId, options);
  },

  /** Re-derive a note's status from its current area/project/goal/task/topic context. */
  async syncNoteStatusFromContext(noteId: string, options?: ServiceOptions): Promise<void> {
    const relations = await this.getWithRelations(noteId, options);
    const { data: note, error: fetchError } = await (options?.supabase ?? createClient())
      .from("notes")
      .select("status, area_id, project_id, topic_id")
      .eq("id", noteId)
      .maybeSingle();

    if (fetchError) {
      throw new DatabaseError(fetchError.message);
    }
    if (!note) return;

    // Manual states (active, completed, archive) are preserved: a user
    // who explicitly filed a note to one of those states should not have
    // it pulled back to a derived inbox/to_review by a later link/unlink.
    if (
      note.status === NOTE_STATUS.ACTIVE ||
      note.status === NOTE_STATUS.COMPLETED ||
      note.status === NOTE_STATUS.ARCHIVE
    ) {
      return;
    }

    const derivedStatus = deriveNoteStatus({
      area_id: note.area_id,
      area_ids: relations.area_ids,
      project_id: note.project_id,
      project_ids: relations.project_ids,
      goal_ids: relations.goal_ids,
      task_ids: relations.task_ids,
      topic_id: note.topic_id,
    });

    if (derivedStatus !== note.status) {
      const { error } = await (options?.supabase ?? createClient())
        .from("notes")
        .update({ status: derivedStatus })
        .eq("status", note.status)
        .eq("is_archived", false)
        .eq("id", noteId);

      if (error) {
        throw new DatabaseError(error.message);
      }
    }
  },

  async getWithRelations(noteId: string, options?: ServiceOptions): Promise<{ goal_ids: string[]; task_ids: string[]; area_ids: string[]; project_ids: string[] }> {
    const [goalResult, taskResult, areaResult, projectResult] = await Promise.all([
      (options?.supabase ?? createClient()).from("goal_notes").select("goal_id").eq("note_id", noteId),
      (options?.supabase ?? createClient()).from("task_notes").select("task_id").eq("note_id", noteId),
      (options?.supabase ?? createClient()).from("note_areas").select("area_id").eq("note_id", noteId),
      (options?.supabase ?? createClient()).from("note_projects").select("project_id").eq("note_id", noteId),
    ]);

    if (goalResult.error) {
      throw new DatabaseError(goalResult.error.message);
    }

    const isMissingProjectsTable = projectResult.error?.code === "42P01";
    const projectIds = isMissingProjectsTable
      ? []
      : (projectResult.data?.map((r) => r.project_id) || []);

    if (taskResult.error) {
      if (isMissingTaskNotesTableError(taskResult.error)) {
        return {
          goal_ids: goalResult.data?.map((r) => r.goal_id) || [],
          task_ids: [],
          area_ids: areaResult.error && isMissingNoteAreasTableError(areaResult.error)
            ? []
            : areaResult.data?.map((r) => r.area_id) || [],
          project_ids: projectIds,
        };
      }
      throw new DatabaseError(taskResult.error.message);
    }

    if (areaResult.error) {
      if (isMissingNoteAreasTableError(areaResult.error)) {
        return {
          goal_ids: goalResult.data?.map((r) => r.goal_id) || [],
          task_ids: taskResult.data?.map((r) => r.task_id) || [],
          area_ids: [],
          project_ids: projectIds,
        };
      }
      throw new DatabaseError(areaResult.error.message);
    }

    if (projectResult.error && !isMissingProjectsTable) {
      throw new DatabaseError(projectResult.error.message);
    }

    return {
      goal_ids: goalResult.data?.map((r) => r.goal_id) || [],
      task_ids: taskResult.data?.map((r) => r.task_id) || [],
      area_ids: areaResult.data?.map((r) => r.area_id) || [],
      project_ids: projectIds,
    };
  },

  async replaceGoalLinks(userId: string, noteId: string, goalIds: string[], options?: ServiceOptions): Promise<void> {
    if (goalIds.length > 0) {
      const sb = options?.supabase ?? createClient();
      await assertOwnedIds(sb, "goals", userId, goalIds, "Goal");
    }
    const existingRelations = await this.getWithRelations(noteId, options);
    const existingGoalIds = new Set(existingRelations.goal_ids);
    const nextGoalIds = new Set(goalIds);
    const goalIdsToAdd = goalIds.filter((goalId) => !existingGoalIds.has(goalId));
    const goalIdsToRemove = existingRelations.goal_ids.filter((goalId) => !nextGoalIds.has(goalId));

    if (goalIdsToAdd.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("goal_notes")
        .insert(goalIdsToAdd.map((goal_id) => ({ goal_id, note_id: noteId })));

      if (error) {
        throw mapJunctionWriteError(error);
      }
    }

    if (goalIdsToRemove.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("goal_notes")
        .delete()
        .eq("note_id", noteId)
        .in("goal_id", goalIdsToRemove);

      if (error) {
        throw mapJunctionWriteError(error);
      }
    }

    await this.syncNoteStatusFromContext(noteId, options);
  },

  async replaceAreaLinks(userId: string, noteId: string, areaIds: string[], options?: ServiceOptions): Promise<void> {
    if (areaIds.length > 0) {
      const sb = options?.supabase ?? createClient();
      await assertOwnedIds(sb, "areas", userId, areaIds, "Area");
    }
    const existingRelations = await this.getWithRelations(noteId, options);
    const existingAreaIds = new Set(existingRelations.area_ids);
    const nextAreaIds = new Set(areaIds);
    const areaIdsToAdd = areaIds.filter((areaId) => !existingAreaIds.has(areaId));
    const areaIdsToRemove = existingRelations.area_ids.filter((areaId) => !nextAreaIds.has(areaId));

    if (areaIdsToAdd.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("note_areas")
        .insert(areaIdsToAdd.map((area_id) => ({ area_id, note_id: noteId })));

      if (error && !isMissingNoteAreasTableError(error)) {
        throw mapJunctionWriteError(error);
      }
    }

    if (areaIdsToRemove.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("note_areas")
        .delete()
        .eq("note_id", noteId)
        .in("area_id", areaIdsToRemove);

      if (error && !isMissingNoteAreasTableError(error)) {
        throw mapJunctionWriteError(error);
      }

      // Unlink the legacy primary too, otherwise the next read revives the removed link.
      const { error: primaryError } = await (options?.supabase ?? createClient())
        .from("notes")
        .update({ area_id: areaIds[0] ?? null })
        .eq("user_id", userId)
        .eq("id", noteId)
        .in("area_id", areaIdsToRemove);
      if (primaryError) throw mapJunctionWriteError(primaryError);
    }

    await this.syncNoteStatusFromContext(noteId, options);
  },

  async replaceProjectLinks(userId: string, noteId: string, projectIds: string[], options?: ServiceOptions): Promise<void> {
    if (projectIds.length > 0) {
      const sb = options?.supabase ?? createClient();
      await assertOwnedIds(sb, "projects", userId, projectIds, "Project");
    }
    const existingRelations = await this.getWithRelations(noteId, options);
    const existingProjectIds = new Set(existingRelations.project_ids);
    const nextProjectIds = new Set(projectIds);
    const projectIdsToAdd = projectIds.filter((projectId) => !existingProjectIds.has(projectId));
    const projectIdsToRemove = existingRelations.project_ids.filter((projectId) => !nextProjectIds.has(projectId));

    if (projectIdsToAdd.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("note_projects")
        .insert(projectIdsToAdd.map((project_id) => ({ project_id, note_id: noteId })));

      if (error) {
        if (error.code !== "42P01") {
          throw mapJunctionWriteError(error);
        }
      }
    }

    if (projectIdsToRemove.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("note_projects")
        .delete()
        .eq("note_id", noteId)
        .in("project_id", projectIdsToRemove);

      if (error) {
        if (error.code !== "42P01") {
          throw mapJunctionWriteError(error);
        }
      }

      // Unlink the legacy primary too, otherwise the next read revives the removed link.
      const { error: primaryError } = await (options?.supabase ?? createClient())
        .from("notes")
        .update({ project_id: projectIds[0] ?? null })
        .eq("user_id", userId)
        .eq("id", noteId)
        .in("project_id", projectIdsToRemove);
      if (primaryError) throw mapJunctionWriteError(primaryError);
    }

    await this.syncNoteStatusFromContext(noteId, options);
  },

  async replaceTaskLinks(userId: string, noteId: string, taskIds: string[], options?: ServiceOptions): Promise<void> {
    if (taskIds.length > 0) {
      const sb = options?.supabase ?? createClient();
      await assertOwnedIds(sb, "tasks", userId, taskIds, "Task");
    }
    const existingRelations = await this.getWithRelations(noteId, options);
    const existingTaskIds = new Set(existingRelations.task_ids);
    const nextTaskIds = new Set(taskIds);
    const taskIdsToAdd = taskIds.filter((taskId) => !existingTaskIds.has(taskId));
    const taskIdsToRemove = existingRelations.task_ids.filter((taskId) => !nextTaskIds.has(taskId));

    if (taskIdsToAdd.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("task_notes")
        .insert(taskIdsToAdd.map((task_id) => ({ task_id, note_id: noteId })));

      if (error) {
        if (!isMissingTaskNotesTableError(error)) {
          throw mapJunctionWriteError(error);
        }
      }
    }

    if (taskIdsToRemove.length > 0) {
      const { error } = await (options?.supabase ?? createClient())
        .from("task_notes")
        .delete()
        .eq("note_id", noteId)
        .in("task_id", taskIdsToRemove);

      if (error) {
        if (!isMissingTaskNotesTableError(error)) {
          throw mapJunctionWriteError(error);
        }
      }
    }

    await this.syncNoteStatusFromContext(noteId, options);
  },

  async getByNotebook(userId: string, notebook: string, options?: ServiceOptions): Promise<Note[]> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("notes")
      .select(`${NOTE_SELECT}, note_notebooks!inner(notebook)`)
      .eq("user_id", userId)
      .eq("is_archived", false)
      .eq("note_notebooks.notebook", notebook)
      .order("updated_at", { ascending: false })
      .limit(LIST_SAFETY_CAP);
    if (error) {
      if (error.code === "42P01") return [];
      throw new DatabaseError(error.message);
    }
    // Strip the embedded join object before hydration.
    const rows = (data ?? []).map(({ note_notebooks: _omit, ...note }) => note) as Note[];
    return hydrateNoteRelations(rows, options);
  },

  async replaceNotebooks(userId: string, noteId: string, notebooks: string[], options?: ServiceOptions): Promise<void> {
    const client = options?.supabase ?? createClient();
    // Notebook membership rows are keyed by the owning note; the API-key
    // path must not be able to rewrite another tenant's notebook rows.
    await assertOwnedIds(client, "notes", userId, [noteId], "Note");
    const { error: delError } = await client.from("note_notebooks").delete().eq("note_id", noteId);
    if (delError) {
      if (delError.code === "42P01") return;
      throw mapJunctionWriteError(delError);
    }
    if (notebooks.length === 0) return;
    const rows = notebooks.map((notebook) => ({ note_id: noteId, notebook }));
    const { error } = await client.from("note_notebooks").insert(rows);
    if (error) {
      if (error.code === "42P01") return;
      throw mapJunctionWriteError(error);
    }
  },

  async addNotesToNotebook(userId: string, notebook: string, noteIds: string[], options?: ServiceOptions): Promise<void> {
    if (noteIds.length === 0) return;
    // `userId` is load-bearing: without this assertion an API-key caller could
    // attach notebooks to (or remove them from) notes it does not own, since
    // the API-key path uses a service-role client that bypasses RLS.
    await assertOwnedIds(
      options?.supabase ?? createClient(),
      "notes",
      userId,
      noteIds,
      "Note",
    );
    const rows = noteIds.map((note_id) => ({ note_id, notebook }));
    const { error } = await (options?.supabase ?? createClient())
      .from("note_notebooks")
      .upsert(rows, { onConflict: "note_id,notebook" });
    if (error) {
      if (error.code === "42P01") return;
      throw mapJunctionWriteError(error);
    }
  },

  async removeNoteFromNotebook(userId: string, noteId: string, notebook: string, options?: ServiceOptions): Promise<void> {
    await assertOwnedIds(
      options?.supabase ?? createClient(),
      "notes",
      userId,
      [noteId],
      "Note",
    );
    const { error } = await (options?.supabase ?? createClient())
      .from("note_notebooks")
      .delete()
      .eq("note_id", noteId)
      .eq("notebook", notebook);
    if (error) {
      if (error.code === "42P01") return;
      throw mapJunctionWriteError(error);
    }
  },

  async getRelatedByNotebook(userId: string, noteId: string, options?: ServiceOptions): Promise<RelatedNotebookGroup[]> {
    const { data: nbRows, error: nbError } = await (options?.supabase ?? createClient())
      .from("note_notebooks")
      .select("notebook")
      .eq("note_id", noteId);
    if (nbError) {
      if (nbError.code === "42P01") return [];
      throw new DatabaseError(nbError.message);
    }

    const notebooks = Array.from(new Set((nbRows ?? []).map((r) => r.notebook))).sort();
    if (notebooks.length === 0) return [];

    const groups: RelatedNotebookGroup[] = [];
    for (const notebook of notebooks) {
      const members = await this.getByNotebook(userId, notebook, options);
      const others = members.filter((n) => n.id !== noteId);
      if (others.length > 0) groups.push({ notebook, notes: others });
    }
    return groups;
  },

  async changeSelection(
    userId: string, ids: string[], action: "restore" | "archive" | "delete", options?: ServiceOptions,
  ): Promise<string[]> {
    if (!ids.length) return [];
    const table = (options?.supabase ?? createClient()).from("notes");
    const write = action === "delete" ? table.delete() : table.update({ is_archived: action === "archive" });
    const { data, error } = await write.eq("user_id", userId).in("id", ids).select("id");
    if (error) throw new DatabaseError(error.message);
    return (data ?? []).map((row) => row.id);
  },

  async bulkArchive(userId: string, noteIds: string[], options?: ServiceOptions): Promise<void> {
    if (noteIds.length === 0) return;
    const { error } = await (options?.supabase ?? createClient())
      .from("notes")
      .update({ is_archived: true })
      .eq("user_id", userId)
      .in("id", noteIds);

    if (error) {
      throw new DatabaseError(error.message);
    }
  },

  async bulkUpdateStatus(userId: string, noteIds: string[], status: NoteStatus, options?: ServiceOptions): Promise<void> {
    if (noteIds.length === 0) return;
    const { error } = await (options?.supabase ?? createClient())
      .from("notes")
      .update({ status })
      .eq("user_id", userId)
      .in("id", noteIds);

    if (error) {
      throw new DatabaseError(error.message);
    }
  },


  async bulkDelete(userId: string, noteIds: string[], options?: ServiceOptions): Promise<void> {
    if (noteIds.length === 0) return;
    const { error } = await (options?.supabase ?? createClient())
      .from("notes")
      .delete()
      .eq("user_id", userId)
      .in("id", noteIds);

    if (error) {
      throw new DatabaseError(error.message);
    }
  },

  async restore(userId: string, id: string, options?: ServiceOptions): Promise<Note> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("notes")
      .update({ is_archived: false })
      .eq("user_id", userId)
      .eq("id", id)
      .select(NOTE_SELECT)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        throw new NotFoundError("Note", id);
      }
      throw new DatabaseError(error.message);
    }

    return hydrateSingleNoteRelations(data, options);
  },

  /** Reconcile inbox routing after a mutation without downloading note bodies. */
  async backfillStaleStatuses(userId: string, options?: ServiceOptions): Promise<number> {
    const db = options?.supabase ?? createClient();
    const fields = "id,status,area_id,project_id,topic_id";
    const candidates = <T extends string>(select: T) => db.from("notes")
      .select(select)
      .eq("user_id", userId)
      .eq("is_archived", false)
      .in("status", [NOTE_STATUS.INBOX, NOTE_STATUS.TO_REVIEW]);

    // Only existence matters. Bound each embed per parent, so a high-fanout
    // note cannot consume a shared junction row cap and hide another's links.
    const { data, error } = await candidates(
      `${fields},goal_notes(goal_id),task_notes(task_id),note_areas(area_id),note_projects(project_id)`,
    )
      .limit(1, { referencedTable: "goal_notes" })
      .limit(1, { referencedTable: "task_notes" })
      .limit(1, { referencedTable: "note_areas" })
      .limit(1, { referencedTable: "note_projects" });

    type Candidate = Pick<Note, "id" | "status" | "area_id" | "project_id" | "topic_id">;
    const changes = new Map<NoteStatus, string[]>();
    function collect(note: Candidate, links: Parameters<typeof deriveNoteStatus>[0]) {
      const status = deriveNoteStatus({ ...note, ...links });
      if (status === note.status) return;
      const ids = changes.get(status) ?? [];
      ids.push(note.id);
      changes.set(status, ids);
    }

    if (error) {
      // Older schemas may lack a junction or its FK. Preserve the individual
      // relation reader's compatibility rules rather than assuming no links.
      if (error.code !== "PGRST200" && error.code !== "42P01") throw new DatabaseError(error.message);
      const fallback = await candidates(fields);
      if (fallback.error) throw new DatabaseError(fallback.error.message);
      for (const note of fallback.data ?? []) {
        collect(note, await this.getWithRelations(note.id, { supabase: db }));
      }
    } else {
      for (const note of data ?? []) {
        collect(note, {
          goal_ids: note.goal_notes.map(r => r.goal_id),
          task_ids: note.task_notes.map(r => r.task_id),
          area_ids: note.note_areas.map(r => r.area_id),
          project_ids: note.note_projects.map(r => r.project_id),
        });
      }
    }

    // Keep encoded UUID lists below 4 KiB. Recheck ownership, archiving
    // and source status so a concurrent manual status change wins.
    const batchSize = 90;
    let fixed = 0;
    for (const [status, ids] of changes) {
      const previous = status === NOTE_STATUS.INBOX ? NOTE_STATUS.TO_REVIEW : NOTE_STATUS.INBOX;
      for (let i = 0; i < ids.length; i += batchSize) {
        const { count, error } = await db.from("notes")
          .update({ status }, { count: "exact" })
          .eq("user_id", userId)
          .eq("is_archived", false)
          .eq("status", previous)
          .in("id", ids.slice(i, i + batchSize));
        if (error) throw new DatabaseError(error.message);
        fixed += count ?? 0;
      }
    }
    return fixed;
  },

  async listTypes(userId: string, options?: ServiceOptions): Promise<{ id: string; name: string; slug: string }[]> {
    const { data, error } = await (options?.supabase ?? createClient())
      .from("note_types")
      .select("id, name, slug")
      .eq("user_id", userId)
      .order("name", { ascending: true });

    if (error) {
      if (isMissingNoteAreasTableError(error)) {
        return [];
      }
      throw new DatabaseError(error.message);
    }

    return data || [];
  },

  async getNoteGoalIds(userId: string, noteIds: string[], options?: ServiceOptions): Promise<Map<string, string[]>> {
    if (noteIds.length === 0) return new Map();
    const { data, error } = await (options?.supabase ?? createClient())
      .from("goal_notes")
      .select("goal_id, note_id")
      .in("note_id", noteIds);

    if (error) {
      throw new DatabaseError(error.message);
    }

    const result = new Map<string, string[]>();
    for (const row of data ?? []) {
      const arr = result.get(row.note_id) ?? [];
      arr.push(row.goal_id);
      result.set(row.note_id, arr);
    }
    return result;
  },

  async getNoteAreaIds(userId: string, noteIds: string[], options?: ServiceOptions): Promise<Map<string, string[]>> {
    if (noteIds.length === 0) return new Map();
    try {
      const { data, error } = await (options?.supabase ?? createClient())
        .from("note_areas")
        .select("area_id, note_id")
        .in("note_id", noteIds);

      if (error) {
        if (isMissingNoteAreasTableError(error)) {
          return new Map();
        }
        throw new DatabaseError(error.message);
      }

      const result = new Map<string, string[]>();
      for (const row of data ?? []) {
        const arr = result.get(row.note_id) ?? [];
        arr.push(row.area_id);
        result.set(row.note_id, arr);
      }
      return result;
    } catch (error) {
      if (isMissingNoteAreasTableError(error)) {
        return new Map();
      }
      throw error;
    }
  },

  async getNoteTaskIds(userId: string, noteIds: string[], options?: ServiceOptions): Promise<Map<string, string[]>> {
    if (noteIds.length === 0) return new Map();
    try {
      const { data, error } = await (options?.supabase ?? createClient())
        .from("task_notes")
        .select("task_id, note_id")
        .in("note_id", noteIds);

      if (error) {
        if (isMissingTaskNotesTableError(error)) {
          return new Map();
        }
        throw new DatabaseError(error.message);
      }

      const result = new Map<string, string[]>();
      for (const row of data ?? []) {
        const arr = result.get(row.note_id) ?? [];
        arr.push(row.task_id);
        result.set(row.note_id, arr);
      }
      return result;
    } catch (error) {
      if (isMissingTaskNotesTableError(error)) {
        return new Map();
      }
      throw error;
    }
  },

  async getNoteRelatedCounts(_userId: string, noteIds: string[], options?: ServiceOptions): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    for (const id of noteIds) result.set(id, 0);
    if (noteIds.length === 0) return result;

    // Which notebooks do the requested notes belong to?
    const { data: own, error: ownErr } = await (options?.supabase ?? createClient())
      .from("note_notebooks")
      .select("note_id, notebook")
      .in("note_id", noteIds);
    if (ownErr) {
      if (ownErr.code === "42P01") return result;
      throw new DatabaseError(ownErr.message);
    }

    const notebooksByNote = new Map<string, string[]>();
    const allNotebooks = new Set<string>();
    for (const row of own ?? []) {
      notebooksByNote.set(row.note_id, [...(notebooksByNote.get(row.note_id) ?? []), row.notebook]);
      allNotebooks.add(row.notebook);
    }
    if (allNotebooks.size === 0) return result;

    // All members of those notebooks.
    const { data: members, error: memErr } = await (options?.supabase ?? createClient())
      .from("note_notebooks")
      .select("note_id, notebook")
      .in("notebook", Array.from(allNotebooks));
    if (memErr) {
      if (memErr.code === "42P01") return result;
      throw new DatabaseError(memErr.message);
    }

    const membersByNotebook = new Map<string, Set<string>>();
    for (const row of members ?? []) {
      const set = membersByNotebook.get(row.notebook) ?? new Set<string>();
      set.add(row.note_id);
      membersByNotebook.set(row.notebook, set);
    }

    for (const id of noteIds) {
      const related = new Set<string>();
      for (const nb of notebooksByNote.get(id) ?? []) {
        for (const member of membersByNotebook.get(nb) ?? []) {
          if (member !== id) related.add(member);
        }
      }
      result.set(id, related.size);
    }
    return result;
  },
};
