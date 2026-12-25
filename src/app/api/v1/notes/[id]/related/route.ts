import { NextRequest } from "next/server";
import { noteService } from "@/lib/services/note.service";
import { authorizeApiRequest } from "@/lib/api/api-auth";
import { success, error } from "@/lib/api/api-response";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createDataClient } from "@/lib/supabase/server";
import { AppError } from "@/lib/api/error-handler";
import { withApiLogging } from "@/lib/api/api-log";

async function handleGet(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authResult = await authorizeApiRequest(request);
    const { userId } = authResult;
    const rl = await rateLimit(request, userId);
    if (!rl.success) return error(new AppError("Too many requests", 429, "RATE_LIMITED"));

    const { id } = await params;
    const supabase = await createDataClient(authResult);
    // Ownership gate: getRelatedByNotebook reads notebook labels by bare
    // note_id, so without this check an API-key caller could probe another
    // user's note's notebook memberships.
    const note = await noteService.getById(userId, id, { supabase });
    const groups = await noteService.getRelatedByNotebook(userId, id, { supabase });
    if (request.nextUrl.searchParams.get("expand") !== "true") return success(groups);

    const matches = await Promise.all([
      ...(note.topic_id ? [noteService.listByTopic(userId, note.topic_id, { supabase })] : []),
      ...(note.linkedProjectIds ?? []).map(projectId =>
        noteService.listByProject(userId, projectId, { supabase })),
    ]);
    const seen = new Set([id, ...groups.flatMap(group => group.notes.map(n => n.id))]);
    const related = matches.flat().filter(n => {
      if (n.is_archived || seen.has(n.id)) return false;
      seen.add(n.id);
      return true;
    }).map(({ id, name, topic_id, linkedProjectIds }) => ({ id, name, topic_id, linkedProjectIds }));
    return success({ notebooks: groups, related });
  } catch (err) {
    return error(err);
  }
}

export const GET = withApiLogging("/api/v1/notes/:id/related", handleGet);
