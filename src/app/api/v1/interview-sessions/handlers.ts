import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod/v4";
import { authorizeApiRequest, requireClerkSession } from "@/lib/api/api-auth";
import { created, error, success } from "@/lib/api/api-response";
import { validateBody, validateParams, validateQuery } from "@/lib/api/api-validator";
import { AppError } from "@/lib/api/error-handler";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createDataClient } from "@/lib/supabase/server";
import { get, inputs, list, listQuery, mutate } from "@/lib/services/interview-session.service";

type Context = { params: Promise<{ id: string }> };
const params = z.strictObject({ id: z.uuid() });

function privateResponse(response: NextResponse) {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

async function authorize(request: NextRequest) {
  const auth = await (request.method === "POST" ? authorizeApiRequest : requireClerkSession)(request);
  if (!(await rateLimit(request, auth.userId)).success) {
    throw new AppError("Too many requests", 429, "RATE_LIMITED");
  }
  return auth;
}

export async function read(request: NextRequest, context?: Context) {
  try {
    const auth = await authorize(request);
    const db = await createDataClient(auth);
    const data = context
      ? await get(db, auth.userId, validateParams(await context.params, params).id)
      : await list(db, auth.userId, validateQuery(request, listQuery));
    return privateResponse(success(data));
  } catch (err) {
    return privateResponse(error(err));
  }
}

export function write(action: keyof typeof inputs) {
  return async (request: NextRequest, context?: Context) => {
    try {
      const auth = await authorize(request);
      if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
        throw new AppError("Unsupported Media Type", 415, "UNSUPPORTED_MEDIA_TYPE");
      }
      const id = action === "start" ? null : validateParams(await context!.params, params).id;
      const input = await validateBody<z.infer<(typeof inputs)[typeof action]>>(request, inputs[action]);
      const data = await mutate(auth, action, id, input);
      return privateResponse(action === "start" && !data.resumed ? created(data) : success(data));
    } catch (err) {
      return privateResponse(error(err));
    }
  };
}
