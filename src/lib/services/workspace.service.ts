import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError, NotFoundError, ValidationError } from "../api/error-handler";
import { projectService } from "./project.service";
import { taskService } from "./task.service";
import { taskContext } from "./task-context";

type Query = {
  view: "resume" | "project" | "pending" | "preferences" | "changes";
  task_id?: string; project_id?: string; area_id?: string;
  handoff_id?: string; since?: string; until?: string;
};

type WorkNote = {
  id: string; name: string; content: string; updated_at: string; created_at: string;
  kind: string; trigger?: string; previous?: string; state?: string; actor: string; api_key_id?: string;
  task_id?: string; project_id?: string; area_id?: string; assigned_to?: string; recording_mode?: string;
};

type WorkspaceFields = Omit<WorkNote, "id" | "name" | "content" | "updated_at" | "created_at">;

function workspaceFields(value: unknown): WorkspaceFields | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const fields = value as Record<string, unknown>;
  if (typeof fields.kind !== "string" || typeof fields.actor !== "string") return;
  return fields as WorkspaceFields;
}

// Read stable ordered pages so an API row cap cannot hide an earlier answer.
async function rows<T>(query: {
  range(start: number, end: number): PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
}) {
  const result: T[] = [];
  for (;;) {
    const { data, error } = await query.range(result.length, result.length + 99);
    if (error) throw new DatabaseError(error.message);
    if (data) result.push(...data);
    if (!data || data.length < 100) return result;
  }
}

export async function readWorkspace(db: SupabaseClient, userId: string, input: Query) {
  const { view, area_id, handoff_id, until } = input;
  let { task_id, project_id, since } = input;
  if (view === "changes") {
    if (!!since === !!handoff_id) throw new ValidationError("Specify since or handoff_id");
    if (handoff_id) {
      const { data, error } = await db.from("notes").select("workspace:metadata->workspace,created_at,task_notes(task_id),note_projects(project_id)")
        .eq("user_id", userId).eq("id", handoff_id).eq("is_archived", false).maybeSingle();
      if (error) throw new DatabaseError(error.message);
      const ref = workspaceFields(data?.workspace);
      if (ref?.kind !== "handoff" || !data?.task_notes.some(t => t.task_id === ref.task_id)
        || (ref.project_id && !data.note_projects.some(p => p.project_id === ref.project_id))
        || (task_id && task_id !== ref.task_id) || (project_id && project_id !== ref.project_id)) {
        throw new NotFoundError("Handoff", handoff_id);
      }
      task_id = ref.task_id;
      project_id = ref.project_id;
      since = data.created_at;
    }
    if (until && Date.parse(until) <= Date.parse(since!)) throw new ValidationError("until must follow since");
  }

  const task = task_id ? await taskService.getById(userId, task_id, { supabase: db }) : undefined;
  const projects = task?.linkedProjectIds ?? [];
  if (task && project_id && !projects.includes(project_id)) throw new ValidationError("Project is not linked to task");
  if (task && !project_id && projects.length > 1) throw new ValidationError("Multiple projects. Specify project_id");
  if (task && !project_id && projects.length === 1) project_id = projects[0];
  const project = project_id ? await projectService.getById(userId, project_id, { supabase: db, userId }) : undefined;
  const areas = new Set([...(task?.linkedAreaIds ?? []), ...(project?.linkedAreaIds ?? []), ...(area_id ? [area_id] : [])]);
  const filters = [];
  if (task_id) filters.push("metadata->workspace->>task_id.eq." + task_id);
  if (project_id) filters.push("metadata->workspace->>project_id.eq." + project_id);
  const notes = db.from("notes")
    .select("id,name,content,workspace:metadata->workspace,created_at,updated_at,task_notes(task_id),note_projects(project_id),note_areas(area_id)")
    .eq("user_id", userId).eq("is_archived", false).not("metadata->workspace", "is", null)
    .order("created_at", { ascending: false }).order("id");
  if (view === "preferences") notes.eq("metadata->workspace->>kind", "preferences");
  if (view === "pending") notes.in("metadata->workspace->>kind", ["decision", "blocker", "review_request", "delegation", "resolution", "review"]);
  if (filters.length) notes.or([...filters, "metadata->workspace->>kind.eq.preferences"].join(","));
  if (since) notes.gte("updated_at", since);
  if (until) notes.lt("updated_at", until);
  const records: WorkNote[] = [];
  for (const { workspace, task_notes, note_projects, note_areas, ...note } of await rows(notes)) {
    const w = workspaceFields(workspace);
    if (!w) continue;
    // A removed link must stop contributing context, even if the original scope remains in metadata.
    if ((w.task_id && !task_notes.some(t => t.task_id === w.task_id))
      || (w.project_id && !note_projects.some(p => p.project_id === w.project_id))
      || (w.area_id && !note_areas.some(a => a.area_id === w.area_id))) continue;
    if (w.task_id && task_id && w.task_id !== task_id) continue;
    if (w.project_id && project_id && w.project_id !== project_id) continue;
    if (w.project_id && task && !projects.includes(w.project_id)) continue;
    if (w.kind === "preferences" && ((w.task_id && w.task_id !== task_id)
      || (w.project_id && w.project_id !== project_id) || (w.area_id && !areas.has(w.area_id)))) continue;
    const { kind, previous, state, actor, api_key_id, assigned_to, recording_mode } = w;
    records.push({ ...note, kind, trigger: w.trigger, previous, state, actor, api_key_id, assigned_to, recording_mode,
      task_id: w.task_id, project_id: w.project_id, area_id: w.area_id });
  }
  if (view === "changes") {
    const activity = await changedTasks(db, userId, since, until, task_id, project_id);
    return { since, until, ...activity, notes: records.filter(n => n.id !== handoff_id && n.kind !== "preferences") };
  }
  const rank = (n: WorkNote) => n.task_id ? 3 : n.project_id ? 2 : n.area_id ? 1 : 0;
  const preferences = records.filter(n => n.kind === "preferences").sort((a, b) => rank(b) - rank(a));
  const first = preferences.find(n => n.recording_mode);
  const conflict = first && preferences.some(n => n.recording_mode && rank(n) === rank(first) && n.recording_mode !== first.recording_mode);
  const recording_mode = conflict ? "manual" : first?.recording_mode ?? "assisted";
  if (view === "preferences") return { preferences, recording_mode };

  const replaced = new Set(records.map(n => n.previous));
  const current = records.filter(n => !replaced.has(n.id));
  const decisions = current.filter(n => n.kind === "decision");
  const open = current.filter(n => ["blocker", "review_request", "delegation"].includes(n.kind));
  if (view === "pending") return { decisions: decisions.filter(n => n.state === "pending"), open };

  const handoff = records.find(n => n.kind === "handoff" && n.task_id === task_id);
  const summary = {
    project, preferences, recording_mode, decisions, open,
    memory: current.find(n => n.kind === "project_memory"),
    brief: current.find(n => n.kind === "task_brief" && n.task_id === task_id),
    playbooks: current.filter(n => n.kind === "playbook"),
    recent: records.filter(n => !["preferences", "decision", "task_brief", "project_memory", "playbook", "handoff", "checkpoint"].includes(n.kind)).slice(0, 15),
  };
  if (view === "resume" && task) {
    // A full handoff supersedes older progress. Keep the version for the next update.
    const progress = current.find(n => n.kind === "checkpoint" && n.task_id === task_id);
    const checkpoint = progress && (!handoff || Date.parse(progress.updated_at) > Date.parse(handoff.created_at))
      ? progress : undefined;
    const since = handoff?.created_at ?? checkpoint?.updated_at;
    const [context, activity] = await Promise.all([
      taskContext(db, userId, task, { projectId: project_id }),
      since && changedTasks(db, userId, since, undefined, task_id, project_id),
    ]);
    const changed = since && records.filter(n => n.id !== handoff?.id && n.kind !== "preferences"
      && n.kind !== "checkpoint" && Date.parse(n.updated_at) >= Date.parse(since));
    const verify_first = handoff?.trigger || checkpoint
      ? "Verify actual files and task state against the checkpoint before acting. The session may have stopped mid-step and the last minutes may be missing."
      : undefined;
    return { verify_first, handoff, checkpoint, checkpoint_updated_at: progress?.updated_at,
      ...summary, task, context, changes: activity && { ...activity, notes: changed } };
  }
  return { ...summary, ...await changedTasks(db, userId, undefined, undefined, undefined, project_id) };
}

async function changedTasks(db: SupabaseClient, userId: string, since?: string, until?: string, task?: string, project?: string) {
  const tasks = db.from("tasks").select("id,name,status,due_date,completed_at,created_at,updated_at,project_id,task_projects(project_id)")
    .eq("user_id", userId).eq("is_archived", false).order("updated_at", { ascending: false }).order("id");
  if (task) tasks.eq("id", task);
  if (project) tasks.or("project_id.eq." + project + ",task_projects.not.is.null").eq("task_projects.project_id", project);
  const data = await rows(tasks);
  if (!since) return { tasks: data };
  const history = db.from("task_revisions").select("task_id,before,after,changed_at,actor,api_key_id")
    .eq("user_id", userId).gte("changed_at", since).order("changed_at", { ascending: false }).order("id");
  const work = db.from("task_work").select("task_id,work_id,revision,action,api_key_id,note_id,created_at")
    .eq("user_id", userId).gte("created_at", since).order("created_at", { ascending: false }).order("idempotency_key");
  const notes = db.from("notes").select("id,name,type,updated_at,project_id,task_notes(task_id),note_projects(project_id)")
    .eq("user_id", userId).eq("is_archived", false).is("metadata->workspace", null)
    .gte("updated_at", since).order("updated_at", { ascending: false }).order("id");
  if (task) {
    history.eq("task_id", task);
    work.eq("task_id", task);
    notes.eq("task_notes.task_id", task).not("task_notes", "is", null);
  }
  if (until) {
    history.lt("changed_at", until);
    work.lt("created_at", until);
    notes.lt("updated_at", until);
  }
  const [revisions, events, linked] = await Promise.all([rows(history), rows(work), rows(notes)]);
  const ids = new Set(data.map(t => t.id));
  const inRange = (time: string) => Date.parse(time) >= Date.parse(since) && (!until || Date.parse(time) < Date.parse(until));
  return {
    revisions: revisions.filter(r => ids.has(r.task_id)),
    work: events.filter(w => ids.has(w.task_id)),
    linked_notes: linked.filter(n => !project || n.project_id === project
      || n.note_projects.some(p => p.project_id === project)
      || (!n.project_id && !n.note_projects.length && n.task_notes.some(t => ids.has(t.task_id)))),
    tasks: data.filter(t => [t.created_at, t.updated_at, t.completed_at].some(inRange)),
  };
}
