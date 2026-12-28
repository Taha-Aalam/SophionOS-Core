import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod/v4";
import { abandonSchema, finalizeSchema, startSchema, turnSchema } from "../../../packages/mcp-server/src/interview";
import type { AuthResult } from "@/lib/api/api-auth";
import { AppError, DatabaseError, NotFoundError } from "@/lib/api/error-handler";
import { createAdminClient } from "@/lib/supabase/admin";

export const inputs = { start: startSchema, turn: turnSchema, finalize: finalizeSchema, abandon: abandonSchema };
export const listQuery = z.strictObject({
  kind: startSchema.shape.kind.optional(),
  status: z.enum(["active", "abandoned", "complete"]).optional(),
  page: z.coerce.number().int().positive().max(1000000).default(1),
});
const summary = "id,kind,status,created_at,updated_at,completed_at";

export async function list(db: SupabaseClient, userId: string, filters: z.infer<typeof listQuery>) {
  let query = db.from("interview_sessions").select(summary).eq("user_id", userId);
  if (filters.kind) query = query.eq("kind", filters.kind);
  if (filters.status) query = query.eq("status", filters.status);
  const offset = (filters.page - 1) * 20;
  const { data, error } = await query.order("created_at", { ascending: false })
    .order("id", { ascending: false }).range(offset, offset + 19);
  if (error) throw new DatabaseError("Could not list interviews");
  return data;
}

export async function get(db: SupabaseClient, userId: string, id: string) {
  const { data, error } = await db.from("interview_sessions")
    .select(`${summary},final_report,self_check`).eq("user_id", userId).eq("id", id)
    .eq("status", "complete").maybeSingle();
  if (error) throw new DatabaseError("Could not read interview report");
  if (!data) throw new NotFoundError("Report", id);
  return data;
}

const failures = new Map<string, [number, string]>([
  ["TIER_REQUIRED", [403, "An active subscription is required."]],
  ["ACCOUNT_DELETION_SCHEDULED", [403, "Interviews are unavailable during account deletion."]],
  ["NOT_FOUND", [404, "Session not found."]],
  ["INTERVIEW_REQUIRED", [409, "Complete an interview before starting a consultation."]],
  ["INTERVIEW_ALREADY_COMPLETED", [409, "Your interview is complete. View it at /interviews."]],
  ["SESSION_CHANGED", [409, "Resume the session to review newer answers."]],
  ["SESSION_NOT_ACTIVE", [409, "This session has ended."]],
  ["TURN_LIMIT", [409, "Only unresolved topics can use the remaining turns. Review your answers."]],
  ["COVERAGE_MISMATCH", [400, "The checklist must match saved answers and explicit skips."]],
  ["VALIDATION_ERROR", [400, "Invalid session change."]],
]);

export async function mutate(auth: AuthResult, action: keyof typeof inputs, id: string | null,
  input: z.infer<(typeof inputs)[keyof typeof inputs]>) {
  const { data, error } = await createAdminClient(auth.keyId).rpc("mutate_interview_session", {
    p_user: auth.userId, p_action: action, p_id: id, p_input: input,
  });
  // Postgres error details can contain the entire failing row.
  if (error || !data) throw new DatabaseError("Could not update interview session");
  if (!data.error) return data;
  const { code, next_available_at } = data.error;
  if (code === "CONSULT_RATE_LIMITED" && Number.isFinite(Date.parse(next_available_at))) {
    throw Object.assign(new AppError("Consultations are available every 90 days.", 409, code), {
      nextAvailableAt: new Date(next_available_at).toISOString(),
    });
  }
  const failure = failures.get(code);
  if (!failure) throw new DatabaseError("Unknown interview failure");
  throw new AppError(failure[1], failure[0], code);
}
