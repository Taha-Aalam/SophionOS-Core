import type { NextRequest } from "next/server";
import { z } from "zod";
import { authorizeApiRequest } from "@/lib/api/api-auth";
import { withApiLogging } from "@/lib/api/api-log";
import { success, error } from "@/lib/api/api-response";
import { validateBody, validateQuery } from "@/lib/api/api-validator";
import { AppError, mapDatabaseError, ValidationError } from "@/lib/api/error-handler";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createAdminClient } from "@/lib/supabase/admin";
import { createDataClient } from "@/lib/supabase/server";
import { readWorkspace } from "@/lib/services/workspace.service";
import * as fields from "../../../../../../packages/mcp-server/src/workspace";

const query = z.discriminatedUnion("view", [
  z.strictObject({ view: z.literal("resume"), ...fields.resume }),
  z.strictObject({ view: z.literal("project"), ...fields.project }),
  z.strictObject({ view: z.literal("pending"), ...fields.pending }),
  z.strictObject({ view: z.literal("preferences"), ...fields.preferences }),
  z.strictObject({ view: z.literal("changes"), ...fields.changes }),
]);

const body = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("handoff"), ...fields.handoff }),
  z.strictObject({ kind: z.literal("decision"), ...fields.decision }),
  z.strictObject(fields.workNote),
]);

function renderNote(input: z.infer<typeof body>) {
  const { kind, task_id, project_id } = input;
  if (kind === "project_memory" && (!project_id || task_id)) throw new ValidationError("Specify only project_id for project memory");
  if ((kind === "task_brief" || kind === "checkpoint") && !task_id) throw new ValidationError("Specify task_id");
  if (!task_id && !project_id && !["preferences", "playbook", "progress_report"].includes(kind)) {
    throw new ValidationError("Specify task_id or project_id");
  }
  if (kind !== "decision" && kind !== "handoff") {
    if (input.area_id && (task_id || project_id || kind !== "preferences")) throw new ValidationError("Area preferences need only area_id");
    if (input.recording_mode && kind !== "preferences") throw new ValidationError("Only preferences have a recording mode");
    if (input.expected_updated_at && !["task_brief", "checkpoint", "project_memory", "preferences"].includes(kind)) {
      throw new ValidationError("This kind creates new notes only");
    }
    if ((kind === "resolution" && !input.resolves_id) || (input.resolves_id && !["resolution", "review"].includes(kind))) {
      throw new ValidationError("Use resolves_id with resolution or review");
    }
    if (kind === "delegation" && !input.assigned_to) throw new ValidationError("Specify assigned_to");
  }
  // An interrupted client may have just one call left. Mark gaps without guessing.
  const fields = kind === "handoff" && input.trigger
    ? { in_progress: "Unknown", decisions: "Unknown", failed_attempts: "Unknown", ...input }
    : input;
  // The Notes editor accepts HTML. Treat all user-provided values as text.
  return Object.entries(fields)
    .filter(([key]) => !["kind", "title", "task_id", "project_id", "area_id", "idempotency_key", "expected_updated_at"].includes(key))
    .map(([key, value]) => {
      if (key === "trigger" && input.kind === "handoff" && input.trigger) {
        const reason = { context_limit: "context limit", compaction: "a compaction warning", credit_exhaustion: "a credit exhaustion warning" };
        return "<p>Auto-saved due to " + reason[input.trigger] + ". Work may have stopped mid-step.</p>";
      }
      const label = key.replaceAll("_", " ");
      const text = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\n", "<br>");
      return (key === "content" ? "" : "<h3>" + label[0].toUpperCase() + label.slice(1) + "</h3>") + "<p>" + text + "</p>";
    }).join("");
}

async function handle(request: NextRequest) {
  try {
    const auth = await authorizeApiRequest(request);
    const { userId } = auth;
    if (!(await rateLimit(request, userId)).success) throw new AppError("Too many requests", 429, "RATE_LIMITED");
    if (request.method === "GET") {
      return success(await readWorkspace(await createDataClient(auth), userId, validateQuery(request, query)));
    }
    if (!request.headers.get("content-type")?.includes("application/json")) {
      throw new AppError("Unsupported Media Type", 415, "UNSUPPORTED_MEDIA_TYPE");
    }
    const input = await validateBody(request, body);
    const { data, error: failure } = await createAdminClient().rpc("save_workspace_note", {
      p_user: userId, p_actor: auth.keyId ?? null, p_input: input, p_content: renderNote(input),
    });
    if (failure?.code === "PT404") throw new AppError(failure.message, 404, "NOT_FOUND");
    if (failure?.code === "PT409" || failure?.code === "23505") {
      throw new AppError(failure.code === "PT409" ? failure.message : "Already saved or replaced. Read current context.", 409, "WORK_CONFLICT");
    }
    if (failure) throw mapDatabaseError(failure);
    return success(data);
  } catch (err) {
    return error(err);
  }
}

export const GET = withApiLogging("/api/v1/notes/workspace", handle);
export const POST = withApiLogging("/api/v1/notes/workspace", handle);
