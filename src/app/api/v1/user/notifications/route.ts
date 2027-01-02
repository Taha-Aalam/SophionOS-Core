import { z } from "zod/v4";
import { requireClerkSession } from "@/lib/api/api-auth";
import { withApiLogging } from "@/lib/api/api-log";
import { error, success } from "@/lib/api/api-response";
import { validateQuery } from "@/lib/api/api-validator";
import { AppError, DatabaseError } from "@/lib/api/error-handler";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createDataClient } from "@/lib/supabase/server";

const filters = z.strictObject({ page: z.coerce.number().int().positive().max(1000000).default(1) });

export const GET = withApiLogging("/api/v1/user/notifications", async request => {
  try {
    const auth = await requireClerkSession(request);
    if (!(await rateLimit(request, auth.userId)).success) {
      throw new AppError("Too many requests", 429, "RATE_LIMITED");
    }
    const { page } = validateQuery(request, filters);
    const offset = (page - 1) * 20;
    const db = await createDataClient(auth);
    const { data, error: failure } = await db.from("visible_notifications")
      .select("id,kind,session_kind,created_at,read_at").eq("user_id", auth.userId)
      .order("unread", { ascending: false }).order("created_at", { ascending: false })
      .order("id", { ascending: false }).range(offset, offset + 19);
    if (failure) throw new DatabaseError("Could not load notifications");
    const response = success(data);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (err) {
    return error(err);
  }
});
