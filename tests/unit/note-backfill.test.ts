import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { noteService } from "../../src/lib/services/note.service";

function backfill(reply: (url: URL, request?: RequestInit) => Response) {
  const supabase = createClient("http://localhost", "test", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: async (url, init) => reply(new URL(String(url)), init) },
  });
  return noteService.backfillStaleStatuses("actor", { supabase });
}

const note = {
  id: "n1", status: "inbox", area_id: null, project_id: null, topic_id: null,
  goal_notes: [], task_notes: [], note_areas: [], note_projects: [],
};

function updated(n: number) {
  return new Response(null, { status: 204, headers: { "Content-Range": "*/" + n } });
}

describe("note status backfill", () => {
  it("checks all candidates in one bounded read without bodies or per-note requests", async () => {
    const requests: URL[] = [];
    const count = await backfill(url => {
      requests.push(url);
      return Response.json(Array.from({ length: 250 }, (_, i) => ({ ...note, id: String(i) })));
    });
    expect(count).toBe(0);
    expect(requests).toHaveLength(1);
    const query = requests[0].searchParams;
    expect(query.get("user_id")).toBe("eq.actor");
    expect(query.get("is_archived")).toBe("eq.false");
    expect(query.get("status")).toBe("in.(inbox,to_review)");
    expect(query.get("select")).not.toMatch(/content|metadata/);
    for (const table of ["goal_notes", "task_notes", "note_areas", "note_projects"]) {
      expect(query.get(table + ".limit")).toBe("1");
    }
  });

  it("guards both directions and counts only actual changes when a concurrent edit wins", async () => {
    const rows = [
      { ...note, id: "goal", goal_notes: [{ goal_id: "g" }] },
      { ...note, id: "task", task_notes: [{ task_id: "t" }] },
      { ...note, id: "area", note_areas: [{ area_id: "a" }] },
      { ...note, id: "project", note_projects: [{ project_id: "p" }] },
      { ...note, id: "direct", area_id: "a" },
      { ...note, id: "primary", project_id: "p" },
      { ...note, id: "topic", topic_id: "t" },
      { ...note, id: "clear", status: "to_review" },
      { ...note, id: "ok" },
    ];
    const writes: unknown[] = [];
    const count = await backfill((url, request) => {
      if (request?.method === "GET") return Response.json(rows);
      const query = url.searchParams;
      writes.push({
        status: JSON.parse(String(request?.body)).status,
        before: query.get("status"),
        user: query.get("user_id"),
        archived: query.get("is_archived"),
        ids: query.get("id"),
      });
      return updated(writes.length === 1 ? 6 : 1);
    });
    expect(count).toBe(7);
    expect(writes).toEqual([
      { status: "to_review", before: "eq.inbox", user: "eq.actor", archived: "eq.false",
        ids: "in.(goal,task,area,project,direct,primary,topic)" },
      { status: "inbox", before: "eq.to_review", user: "eq.actor", archived: "eq.false", ids: "in.(clear)" },
    ]);
  });

  it("keeps large PATCH URLs bounded and writes each stale note once", async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      ...note, id: "00000000-0000-4000-8000-" + String(i).padStart(12, "0"), topic_id: "t",
    }));
    const urls: URL[] = [];
    const written: string[] = [];
    const count = await backfill((url, request) => {
      if (request?.method === "GET") return Response.json(rows);
      urls.push(url);
      const ids = url.searchParams.get("id")!.slice(4, -1).split(",");
      written.push(...ids);
      return updated(ids.length);
    });
    expect(count).toBe(rows.length);
    expect(written).toEqual(rows.map(row => row.id));
    expect(urls.length).toBeLessThanOrEqual(12);
    expect(urls.every(url => url.href.length < 4096)).toBe(true);
  });

  it("preserves legacy missing-junction handling and still checks remaining links", async () => {
    const paths: string[] = [];
    const count = await backfill((url, request) => {
      if (request?.method === "PATCH") return updated(1);
      if (url.searchParams.has("task_notes.limit")) {
        return Response.json({ code: "PGRST200", message: "Missing relation" }, { status: 400 });
      }
      if (url.pathname.endsWith("/notes")) return Response.json([note]);
      paths.push(url.pathname);
      expect(url.searchParams.get("note_id")).toBe("eq.n1");
      if (url.pathname.endsWith("/task_notes")) {
        return Response.json({ code: "42P01", message: "Missing table" }, { status: 404 });
      }
      if (url.pathname.endsWith("/goal_notes")) return Response.json([{ goal_id: "g" }]);
      return Response.json([]);
    });
    expect(paths.sort()).toEqual([
      "/rest/v1/goal_notes", "/rest/v1/note_areas", "/rest/v1/note_projects", "/rest/v1/task_notes",
    ]);
    expect(count).toBe(1);
  });

  it.each(["GET", "PATCH"])("surfaces %s failures", async method => {
    await expect(backfill((_url, request) => request?.method === method
      ? Response.json({ code: "42501", message: "Denied" }, { status: 403 })
      : Response.json([{ ...note, area_id: "a" }]),
    )).rejects.toThrow("Denied");
  });
});
