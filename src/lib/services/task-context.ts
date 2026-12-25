import type { SupabaseClient } from "@supabase/supabase-js";
import type { Task } from "../types/domain.types";
import { DatabaseError } from "../api/error-handler";

export async function taskContext(supabase: SupabaseClient, userId: string, task: Task, workspace?: { projectId?: string }) {
  const { id } = task;
  const linked = supabase.from("notes").select("id,name,type,status,content,project_id,task_notes!inner(task_id),note_projects(project_id)")
    .eq("user_id", userId).eq("task_notes.task_id", id).eq("is_archived", false);
  // Resume already returns scoped work notes, including the current decisions.
  if (workspace) linked.is("metadata->workspace", null);
  const [notes, resources, contacts, history, work, projects, goals, areas] = await Promise.all([
    linked,
    supabase.from("resources").select("id,name,url,reason,task_resources!inner(task_id)")
      .eq("user_id", userId).eq("task_resources.task_id", id).eq("is_archived", false),
    supabase.from("contacts").select("id,name,organization,role,contact_tasks!inner(task_id,role_in_task)")
      .eq("user_id", userId).eq("contact_tasks.task_id", id).eq("archive", false),
    supabase.from("task_revisions").select("before,after,changed_at,api_key_id,actor")
      .eq("user_id", userId).eq("task_id", id).order("id", { ascending: false }).limit(20),
    supabase.from("current_task_work").select("work_id,revision,action,payload,note_id,created_at,api_key_id")
      .eq("user_id", userId).eq("task_id", id).order("created_at", { ascending: false }),
    supabase.from("projects").select("id,name").eq("user_id", userId).in("id", task.linkedProjectIds ?? []),
    supabase.from("goals").select("id,name").eq("user_id", userId).in("id", task.linkedGoalIds ?? []),
    supabase.from("areas").select("id,name").eq("user_id", userId).in("id", task.linkedAreaIds ?? []),
  ]);
  for (const result of [notes, resources, contacts, history, work, projects, goals, areas]) {
    if (result.error) throw new DatabaseError(result.error.message);
  }
  const items = (work.data ?? []).map(({ payload, ...item }) => ({
    ...item, ...(item.action === "result" ? {} : {
      contact_id: payload.contact_id, recipient: payload.recipient, body: payload.body,
    }),
  }));
  return {
    notes: notes.data?.filter(n => !workspace?.projectId || (!n.project_id && !n.note_projects.length)
      || n.project_id === workspace.projectId || n.note_projects.some(p => p.project_id === workspace.projectId)).map(({ id, name, type, status, content }) =>
      ({ id, name, type, status, excerpt: content?.slice(0, 240) })),
    resources: resources.data, contacts: contacts.data, history: history.data,
    projects: projects.data, goals: goals.data, areas: areas.data, work: items,
    pendingDecisions: items.filter(item => item.action === "draft").map(item => item.work_id),
  };
}
