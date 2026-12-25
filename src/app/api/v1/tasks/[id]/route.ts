import { NextRequest } from "next/server";
import { taskService } from "@/lib/services/task.service";
import { authorizeApiRequest } from "@/lib/api/api-auth";
import { assertApiKeyArchiveFieldAllowed } from "@/lib/api/authorize-scope";
import { success, error } from "@/lib/api/api-response";
import { validateBody } from "@/lib/api/api-validator";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createDataClient } from "@/lib/supabase/server";
import { AppError, DatabaseError } from "@/lib/api/error-handler";
import { updateTaskSchema } from "@/lib/validators/task.schema";
import { withApiLogging } from "@/lib/api/api-log";

async function handleGet(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authResult = await authorizeApiRequest(request);
    const { userId } = authResult;
    const rl = await rateLimit(request, userId);
    if (!rl.success) return error(new AppError("Too many requests", 429, "RATE_LIMITED"));

    const { id } = await params;
    const supabase = await createDataClient(authResult);
    const task = await taskService.getById(userId, id, { supabase });
    if (request.nextUrl.searchParams.get("context") !== "true") return success(task);

    const [notes, resources, contacts, history, work, projects, goals, areas] = await Promise.all([
      supabase.from("notes").select("id,name,type,status,content,task_notes!inner(task_id)")
        .eq("user_id", userId).eq("task_notes.task_id", id).eq("is_archived", false),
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
    return success({ ...task, context: {
      notes: notes.data?.map(({ id, name, type, status, content }) =>
        ({ id, name, type, status, excerpt: content?.slice(0, 240) })),
      resources: resources.data, contacts: contacts.data, history: history.data,
      projects: projects.data, goals: goals.data, areas: areas.data, work: items,
      pendingDecisions: items.filter(item => item.action === "draft").map(item => item.work_id),
    } });
  } catch (err) {
    return error(err);
  }
}

async function handlePatch(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authResult = await authorizeApiRequest(request);
    const { userId } = authResult;
    const rl = await rateLimit(request, userId);
    if (!rl.success) return error(new AppError("Too many requests", 429, "RATE_LIMITED"));

    if (!request.headers.get("content-type")?.includes("application/json")) {
      return error(new AppError("Unsupported Media Type", 415, "UNSUPPORTED_MEDIA_TYPE"));
    }

    const { id } = await params;
    const body = await validateBody(request, updateTaskSchema);
    // Audit F7: archive state must not be mutated through the generic update
    // surface by keys the dedicated archive/restore routes would deny.
    assertApiKeyArchiveFieldAllowed(authResult, body);
    const supabase = await createDataClient(authResult);
    const task = await taskService.update(userId, id, body, { supabase });
    return success(task);
  } catch (err) {
    return error(err);
  }
}

async function handleDelete(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authResult = await authorizeApiRequest(request);
    const { userId } = authResult;
    const rl = await rateLimit(request, userId);
    if (!rl.success) return error(new AppError("Too many requests", 429, "RATE_LIMITED"));

    const { id } = await params;
    const supabase = await createDataClient(authResult);
    await taskService.permanentDelete(userId, id, { supabase });
    return success({ id, deleted: true });
  } catch (err) {
    return error(err);
  }
}

export const GET = withApiLogging("/api/v1/tasks/:id", handleGet);
export const PATCH = withApiLogging("/api/v1/tasks/:id", handlePatch);
export const DELETE = withApiLogging("/api/v1/tasks/:id", handleDelete);
