import { NextRequest } from "next/server";
import { projectService } from "@/lib/services/project.service";
import { taskService } from "@/lib/services/task.service";
import { noteService } from "@/lib/services/note.service";
import { resourceService } from "@/lib/services/resource.service";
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

    const supabase = await createDataClient(authResult);

    const [projects, tasks, notes, resources] = await Promise.all([
      projectService.list(userId, { status: "inbox" }, { supabase, userId }),
      taskService.getByStatus(userId, "inbox", { supabase }),
      noteService.list(userId, { status: "inbox" }, { supabase }),
      resourceService.list(userId, { status: "inbox" }, { supabase }),
    ]);

    return success({
      tasks,
      projects,
      notes,
      resources,
      counts: {
        tasks: tasks.length,
        projects: projects.length,
        notes: notes.length,
        resources: resources.length,
        total: projects.length + tasks.length + notes.length + resources.length,
      },
    });
  } catch (err) {
    return error(err);
  }
}

export const GET = withApiLogging("/api/v1/inbox", handleGet);
