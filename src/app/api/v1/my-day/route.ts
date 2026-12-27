import { NextRequest } from "next/server";
import { contactService } from "@/lib/services/contact.service";
import { goalService } from "@/lib/services/goal.service";
import { taskService } from "@/lib/services/task.service";
import { userSettingsService } from "@/lib/services/user-settings.service";
import { authorizeApiRequest } from "@/lib/api/api-auth";
import { success, error } from "@/lib/api/api-response";
import { rateLimit } from "@/lib/api/rate-limiter";
import { createDataClient } from "@/lib/supabase/server";
import { getLocalDateKey } from "@/lib/utils/dates";
import { AppError, DatabaseError } from "@/lib/api/error-handler";
import { withApiLogging } from "@/lib/api/api-log";

async function handleGet(request: NextRequest) {
  try {
    const authResult = await authorizeApiRequest(request);
    const { userId } = authResult;
    const rl = await rateLimit(request, userId);
    if (!rl.success) return error(new AppError("Too many requests", 429, "RATE_LIMITED"));

    const supabase = await createDataClient(authResult);

    // Resolve "today" in the user's timezone so dueToday matches their local
    // calendar date regardless of where the server runs. due_date is a DATE
    // column (YYYY-MM-DD), so compare date keys — never full ISO timestamps
    // ("2026-08-03" < "2026-08-03T00:00:00.000Z" lexicographically, which
    // would wrongly exclude every task due today).
    const prefs = await userSettingsService.getPreferences(userId, { supabase });
    const tz = prefs?.timezone;
    const todayKey = getLocalDateKey(tz);
    if (request.nextUrl.searchParams.get("brief") === "true") {
      const [tasks, goals, contacts, ...counts] = await Promise.all([
        taskService.listForBrief(userId, todayKey, { supabase }),
        goalService.list(userId, { status: "active" }, { supabase }),
        contactService.getBriefFollowUps(userId, { supabase }),
        ...["tasks", "projects", "notes", "resources"].map(table =>
          supabase.from(table).select("id", { count: "exact", head: true })
            .eq("user_id", userId).eq("is_archived", false).eq("status", "inbox")),
      ]);
      for (const result of counts) if (result.error) throw new DatabaseError(result.error.message);
      const [taskCount, projects, notes, resources] = counts.map(r => r.count ?? 0);
      const compact = ({ id, name, due_date, priority, is_focused, status, linkedProjectIds }: typeof tasks[number]) =>
        ({ id, name, due_date, priority, is_focused, status, linkedProjectIds });
      return success({
        date: todayKey,
        timezone: tz || Intl.DateTimeFormat().resolvedOptions().timeZone,
        dueToday: tasks.filter(t => t.due_date === todayKey).map(compact),
        focused: tasks.filter(t => t.is_focused && (!t.due_date || t.due_date > todayKey)).map(compact),
        overdue: tasks.filter(t => t.due_date && t.due_date < todayKey).map(compact),
        goals: goals.map(({ id, name, progress, target_date }) => ({ id, name, progress, target_date })),
        followUps: contacts.map(({ id, name, last_interaction_at }) => ({ id, name, last_interaction_at })),
        inbox: { tasks: taskCount, projects, notes, resources, total: taskCount + projects + notes + resources },
      });
    }

    const tasks = await taskService.list(userId, { supabase });
    const activeTasks = tasks.filter((t) => !t.is_completed);
    const dueToday = activeTasks.filter((t) => t.due_date === todayKey);
    const focused = activeTasks.filter((t) => t.is_focused && t.due_date !== todayKey);
    return success({
      // New shape: two sections, each with its own count.
      dueToday,
      dueTodayCount: dueToday.length,
      focused,
      focusedCount: focused.length,
      // Backwards-compatible aliases (focused list).
      tasks: focused,
      count: focused.length,
    });
  } catch (err) {
    return error(err);
  }
}

export const GET = withApiLogging("/api/v1/my-day", handleGet);
