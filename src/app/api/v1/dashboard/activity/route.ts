import { NextRequest } from "next/server";
import { z } from "zod";
import { validateQuery } from "@/lib/api/api-validator";
import { getPaginationParams } from "@/lib/api/pagination";
import { listAuditEventsForUser } from "@/lib/audit/audit-service";
import { dashboardService } from "@/lib/services/dashboard.service";
import { authorizeApiRequest } from "@/lib/api/api-auth";
import { success, error } from "@/lib/api/api-response";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createDataClient } from "@/lib/supabase/server";
import { AppError } from "@/lib/api/error-handler";
import { withApiLogging } from "@/lib/api/api-log";

async function handleGet(request: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(request);
    const { userId } = authResult;
    const rl = await rateLimit(request, userId);
    if (!rl.success) return error(new AppError("Too many requests", 429, "RATE_LIMITED"));

    const query = validateQuery(request, z.object({
      confirmed: z.enum(["true", "false"]).optional(),
      since: z.iso.datetime({ offset: true }).optional(),
      until: z.iso.datetime({ offset: true }).optional(),
      agent: z.union([z.uuid(), z.literal("me")]).optional(),
    }));
    if (query.confirmed === "true" || query.agent || query.since || query.until) {
      const keyId = query.agent === "me" ? authResult.keyId : query.agent;
      if (query.agent && !keyId) throw new AppError("Agent key required", 400, "INVALID_AGENT");
      const { page, pageSize } = getPaginationParams(request.nextUrl.searchParams);
      const result = await listAuditEventsForUser(userId, {
        page, pageSize, eventType: "mcp_api_write", confirmed: true,
        since: query.since, until: query.until, keyId,
      });
      return success({ ...result, events: result.events.map(event => ({
        occurred_at: event.occurred_at, agent: event.api_key_id, client: event.client_name,
        action: event.action, entity_type: event.entity_type, entity_id: event.entity_id,
        method: event.metadata.method, route: event.metadata.route,
      })) });
    }

    const supabase = await createDataClient(authResult);
    // dashboardService.getToday computes recentActivity internally; surface only
    // that slice for the dedicated activity feed endpoint.
    const today = await dashboardService.getToday(userId, { supabase });
    return success(today.recentActivity);
  } catch (err) {
    return error(err);
  }
}

export const GET = withApiLogging("/api/v1/dashboard/activity", handleGet);
