import { z } from "zod/v4";
import { requireClerkSession } from "@/lib/api/api-auth";
import { withApiLogging } from "@/lib/api/api-log";
import { error, success } from "@/lib/api/api-response";
import { validateBody, validateParams } from "@/lib/api/api-validator";
import { AppError, DatabaseError, NotFoundError } from "@/lib/api/error-handler";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createDataClient } from "@/lib/supabase/server";

type Context = { params: Promise<{ id: string }> };
const params = z.strictObject({ id: z.uuid() });
const body = z.strictObject({ action: z.enum(["read", "dismiss"]) });

export const PATCH = withApiLogging<Context>("/api/v1/user/notifications/:id", async (request, context) => {
  try {
    const auth = await requireClerkSession(request);
    if (!(await rateLimit(request, auth.userId)).success) {
      throw new AppError("Too many requests", 429, "RATE_LIMITED");
    }
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new AppError("Unsupported Media Type", 415, "UNSUPPORTED_MEDIA_TYPE");
    }
    const { id } = validateParams(await context.params, params);
    const { action } = await validateBody(request, body);
    const db = await createDataClient(auth);
    // The database stamps the first change and preserves it on concurrent retries.
    const column = action === "read" ? "read_at" : "dismissed_at";
    const { data, error: failure } = await db.from("notifications")
      .update({ [column]: new Date().toISOString() }).eq("user_id", auth.userId).eq("id", id)
      .select("id").maybeSingle();
    if (failure) throw new DatabaseError("Could not update notification");
    if (!data) throw new NotFoundError("Notification", id);
    return success(data);
  } catch (err) {
    return error(err);
  }
});
