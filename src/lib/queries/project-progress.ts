import type { Goal, Note, Project, Resource, Task } from "../types/domain.types";
import { calculateGoalProgress } from "../utils/goals";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError } from "../api/error-handler";

interface ProjectItems {
  taskIds: Set<string>;
  noteIds: Set<string>;
  resourceIds: Set<string>;
  completed: number;
  total: number;
  taskCount: number;
  noteCount: number;
  resourceCount: number;
}

type TaskRow = { id: string; is_archived: boolean; is_completed: boolean };
type KnowledgeRow = { status: string; is_archived: boolean };
type NoteRow = KnowledgeRow & { id: string };
const active = new Set(["inbox", "to_review", "active"]);

// Keep pages below PostgREST's configured 1,000-row cap. Every caller
// orders by a unique key so a page boundary cannot split tied rows.
async function projectRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{
    data: T[] | null;
    error: { message: string; code: string } | null;
  }>,
  optionalJunction = false,
) {
  const rows: T[] = [];
  const pageSize = 500;
  for (;;) {
    const { data, error } = await fetchPage(rows.length, rows.length + pageSize - 1);
    if (error) {
      if (optionalJunction && error.code === "42P01" && !rows.length) return [];
      throw new DatabaseError(error.message);
    }
    if (!data) return rows;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

export async function activeProjectGoalIds(sb: SupabaseClient, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const goals = await projectRows((from, to) =>
    sb.from("goals").select("id, is_completed, is_archived")
      .order("id").range(from, to).in("id", ids));
  return new Set(goals.filter(g => !g.is_archived && !g.is_completed).map(g => g.id));
}

// A primary FK and a junction can describe the same membership. Count each
// item once per project, even when fetching several projects in one batch.
export async function loadProjectItems(sb: SupabaseClient, projectIds: string[]) {
  const byProject = new Map<string, ProjectItems>();
  for (const id of projectIds) {
    byProject.set(id, {
      taskIds: new Set(), noteIds: new Set(), resourceIds: new Set(), completed: 0, total: 0,
      taskCount: 0, noteCount: 0, resourceCount: 0,
    });
  }
  if (!byProject.size) return byProject;

  const [tasks, taskLinks, notes, noteLinks, resources] = await Promise.all([
    projectRows((from, to) =>
      sb.from("tasks").select("id, project_id, is_completed, is_archived")
        .order("id").range(from, to).in("project_id", projectIds)),
    projectRows((from, to) =>
      sb.from("task_projects").select("project_id, task:tasks(id, is_completed, is_archived)")
        .order("project_id").order("task_id").range(from, to).in("project_id", projectIds), true),
    projectRows((from, to) =>
      sb.from("notes").select("id, project_id, status, is_archived")
        .order("id").range(from, to).in("project_id", projectIds)),
    projectRows((from, to) =>
      sb.from("note_projects").select("project_id, note_id, note:notes(id, status, is_archived)")
        .order("project_id").order("note_id").range(from, to).in("project_id", projectIds), true),
    projectRows((from, to) =>
      sb.from("resource_projects").select("project_id, resource_id, resource:resources(status, is_archived)")
        .order("project_id").order("resource_id").range(from, to).in("project_id", projectIds)),
  ]);

  function task(id: string, row: TaskRow | null) {
    const items = byProject.get(id);
    if (!items || !row || row.is_archived || items.taskIds.has(row.id)) return;
    items.taskIds.add(row.id);
    items.total++;
    if (row.is_completed) items.completed++;
    else items.taskCount++;
  }

  function note(id: string, row: NoteRow | null) {
    const items = byProject.get(id);
    if (!items || !row || row.is_archived || row.status === "archive" || items.noteIds.has(row.id)) return;
    items.noteIds.add(row.id);
    items.total++;
    if (row.status === "completed") items.completed++;
    if (active.has(row.status)) items.noteCount++;
  }

  for (const row of tasks) task(row.project_id, row);
  for (const link of taskLinks) {
    task(link.project_id, Array.isArray(link.task) ? link.task[0] : link.task);
  }
  for (const row of notes) note(row.project_id, row);
  for (const link of noteLinks) {
    note(link.project_id, Array.isArray(link.note) ? link.note[0] : link.note);
    if (link.note_id) byProject.get(link.project_id)?.noteIds.add(link.note_id);
  }
  for (const link of resources) {
    const items = byProject.get(link.project_id);
    const row = Array.isArray(link.resource) ? link.resource[0] : link.resource;
    if (!items || !row || row.is_archived || items.resourceIds.has(link.resource_id)) continue;
    items.resourceIds.add(link.resource_id);
    items.total++;
    if (row.status === "completed") items.completed++;
    if (active.has(row.status)) items.resourceCount++;
  }
  return byProject;
}

export function projectProgress(
  project: { status?: string; progress?: number | null },
  items?: ProjectItems,
) {
  if (project.status === "completed") return 100;
  return items?.total ? Math.round(100 * items.completed / items.total) : project.progress ?? 0;
}

/** A project contributes one fraction. Only items outside those projects
 * contribute directly, even if they also have a direct link to the goal. */
export function goalProgress(
  goal: Pick<Goal, "is_completed" | "progress">,
  items: Map<string, ProjectItems>,
  projects: Pick<Project, "id" | "status" | "progress" | "is_archived">[],
  tasks: Pick<Task, "id" | "project_id" | "is_completed" | "is_archived">[],
  notes: Pick<Note, "id" | "project_id" | "status" | "is_archived">[],
  resources: Pick<Resource, "id" | "status" | "is_archived">[],
) {
  const included = projects.filter(p => !p.is_archived);
  const ids = new Set(included.map(p => p.id));
  const tasksInProjects = new Set<string>();
  const notesInProjects = new Set<string>();
  const resourcesInProjects = new Set<string>();
  for (const id of ids) {
    const children = items.get(id);
    if (!children) continue;
    for (const key of children.taskIds) tasksInProjects.add(key);
    for (const key of children.noteIds) notesInProjects.add(key);
    for (const key of children.resourceIds) resourcesInProjects.add(key);
  }
  return calculateGoalProgress(
    goal,
    included.map(p => ({ ...p, progress: projectProgress(p, items.get(p.id)) })),
    tasks.filter(t => !(t.project_id && ids.has(t.project_id)) && !tasksInProjects.has(t.id)),
    notes.filter(n => !(n.project_id && ids.has(n.project_id)) && !notesInProjects.has(n.id)),
    resources.filter(r => !resourcesInProjects.has(r.id)),
  );
}
