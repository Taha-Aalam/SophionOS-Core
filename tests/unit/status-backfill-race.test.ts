import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { taskService } from "@/lib/services/task.service";
import { projectService } from "@/lib/services/project.service";
import { resourceService } from "@/lib/services/resource.service";

it.each([
  ["tasks", "inbox", taskService],
  ["projects", "inbox", projectService],
  ["projects", "planning", projectService],
  ["resources", "inbox", resourceService],
  ["resources", "to_review", resourceService],
] as const)("preserves a concurrent completion during %s backfill from %s", async (table, status, service) => {
  const row = {
    id: "a", status, area_id: status === "inbox" ? "linked" : null,
    start_date: "2026-01-01", due_date: "2026-01-02",
  };
  const writes: URLSearchParams[] = [];
  const supabase = createClient("http://localhost", "test", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === "PATCH") {
        expect(url.pathname).toBe("/rest/v1/" + table);
        expect(url.searchParams.get("id")).toBe("in.(a)");
        const target = table === "tasks" ? "todo" : table === "projects" ? "planning" : "to_review";
        expect(JSON.parse(String(init.body))).toEqual({ status: status === "inbox" ? target : "inbox" });
        writes.push(url.searchParams);
        // The current row is now completed. A conditional update matches zero rows.
        return new Response(null, { status: 204, headers: { "Content-Range": "*/0" } });
      }
      return Response.json(url.pathname.endsWith("/" + table) ? [row] : []);
    } },
  });
  const changed = await service.backfillStaleStatuses("actor", { supabase });
  expect(writes).toHaveLength(1);
  expect(writes[0].get("status")).toBe("eq." + status);
  expect(writes[0].get("is_archived")).toBe("eq.false");
  expect(writes[0].get("user_id")).toBe("eq.actor");
  expect(changed).toBe(0);
});

it("routes legacy tasks only while the original status is still null", async () => {
  let filter: string | null = null;
  const supabase = createClient("http://localhost", "test", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      if (init?.method === "PATCH") {
        filter = url.searchParams.get("status");
        return new Response(null, { status: 204 });
      }
      return Response.json(url.pathname.endsWith("/tasks") ? [{ id: "a", status: null }] : []);
    } },
  });
  await taskService.syncTaskStatusFromContext("actor", "a", { supabase });
  expect(filter).toBe("is.null");
});
