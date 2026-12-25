import type { NextRequest } from "next/server";
import { z } from "zod";
import { authorizeApiRequest } from "@/lib/api/api-auth";
import { withApiLogging } from "@/lib/api/api-log";
import { success, error } from "@/lib/api/api-response";
import { scopesForAccessMode } from "@/lib/api/api-scopes";
import { validateBody, validateParams } from "@/lib/api/api-validator";
import { AppError, mapDatabaseError, ValidationError } from "@/lib/api/error-handler";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createAdminClient } from "@/lib/supabase/admin";

const base = {
  idempotency_key: z.uuid(),
  body: z.string().min(1).max(16000).regex(/\S/),
};
const message = {
  ...base,
  contact_id: z.uuid(),
  recipient: z.string().min(1).max(320).regex(/\S/),
};
const decision = { ...message, work_id: z.uuid(), expected_revision: z.int().positive() };
const schema = z.discriminatedUnion("action", [
  z.strictObject({ ...base, action: z.literal("result"), expected_revision: z.literal(0) }),
  z.strictObject({ ...message, action: z.literal("draft"), work_id: z.uuid().optional(), expected_revision: z.int().nonnegative() }),
  z.strictObject({ ...decision, action: z.literal("approve"), approved: z.literal(true) }),
  z.strictObject({ ...decision, action: z.literal("reject") }),
  z.strictObject({ ...decision, action: z.literal("sent"), receipt: z.string().trim().min(1).max(255) }),
]);

async function handlePost(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await authorizeApiRequest(request);
    const { userId } = auth;
    const rl = await rateLimit(request, userId);
    if (!rl.success) throw new AppError("Too many requests", 429, "RATE_LIMITED");
    if (!request.headers.get("content-type")?.includes("application/json")) {
      throw new AppError("Unsupported Media Type", 415, "UNSUPPORTED_MEDIA_TYPE");
    }
    const { id } = validateParams(await params, z.object({ id: z.uuid() }));
    const input = await validateBody(request, schema);
    if (input.action === "draft" && Boolean(input.work_id) !== (input.expected_revision > 0)) {
      throw new ValidationError("Provide work_id and its latest revision only when editing a draft");
    }
    const required = input.action === "result" ? "notes:write" : "contacts:write";
    if (auth.type === "api_key" && !scopesForAccessMode(auth.accessMode).includes(required)) {
      throw new AppError(`This action requires ${required}`, 403, "SCOPE_DENIED");
    }
    // Service-only RPC locks the owned task and validates the linked contact
    // in the same transaction that records the revision and its effects.
    const { data, error: dbError } = await createAdminClient().rpc("record_task_work", {
      p_user: userId, p_task: id, p_actor: auth.keyId ?? null, p_input: input,
    });
    if (dbError?.code === "PT404") throw new AppError(dbError.message, 404, "NOT_FOUND");
    if (dbError?.code === "PT409" || dbError?.code === "23505") {
      throw new AppError("Work changed or request key reused. Read the current task context.", 409, "WORK_CONFLICT");
    }
    if (dbError) throw mapDatabaseError(dbError);
    return success(data);
  } catch (err) {
    return error(err);
  }
}

export const POST = withApiLogging("/api/v1/tasks/:id/work", handlePost);
