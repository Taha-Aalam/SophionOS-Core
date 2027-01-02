import { describe, expect, it, vi } from "vitest";

import { projectService } from "@/lib/services/project.service";
import { goalService } from "@/lib/services/goal.service";
import { serverFetchGoals } from "@/lib/queries/goals.queries";
import { serverFetchNotes } from "@/lib/queries/notes.queries";
import { serverFetchProjects } from "@/lib/queries/projects.queries";
import { serverFetchResources } from "@/lib/queries/resources.queries";
import { serverFetchTopics } from "@/lib/queries/topics.queries";
import { serverFetchTasks } from "@/lib/queries/tasks.queries";

type QueryRow = Record<string, unknown>;

class MockSupabaseQuery {
  private start = 0;
  private end = 1000;

  range(from: number, to: number) {
    this.start = from;
    this.end = to + 1;
    return this;
  }

  private readonly filters: Array<(row: QueryRow) => boolean> = [];

  constructor(
    private readonly rows: QueryRow[],
  ) {}

  select(_selection: string) {
    return this;
  }

  eq(field: string, value: unknown) {
    this.filters.push((row) => row[field] === value);
    return this;
  }

  in(field: string, values: unknown[]) {
    const allowed = new Set(values);
    this.filters.push((row) => allowed.has(row[field]));
    return this;
  }

  order(_field: string, _options?: { ascending?: boolean }) {
    return this;
  }

  limit(_n: number) {
    return this;
  }

  async maybeSingle() {
    return { data: this.applyFilters()[0] ?? null };
  }

  then<TResult1 = { data: QueryRow[] }, TResult2 = never>(
    onfulfilled?: ((value: { data: QueryRow[] }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return Promise.resolve({ data: this.applyFilters() }).then(onfulfilled, onrejected);
  }

  private applyFilters(): QueryRow[] {
    return this.rows.filter((row) => this.filters.every((filter) => filter(row))).slice(this.start, this.end);
  }
}

function createMockSupabase(fixtures: Record<string, QueryRow[]>) {
  return {
    from(table: string) {
      return new MockSupabaseQuery(fixtures[table] ?? []);
    },
  };
}

describe("server query hydration", () => {
  it("hydrates topic links and counts before the network view mounts", async () => {
    const supabase = createMockSupabase({
      topics: [{ id: "t", user_id: "user-1", is_archived: false }],
      topic_areas: [{ topic_id: "t", area_id: "one" }, { topic_id: "t", area_id: "two" }],
      notes: [{ topic_id: "t", is_archived: false }],
      resources: [
        { topic_id: "t", is_archived: false },
        { topic_id: "t", is_archived: true },
        { topic_id: "another", is_archived: false },
      ],
    });
    const [topic] = await serverFetchTopics(supabase as never, "user-1");
    expect(topic).toMatchObject({ linkedAreaIds: ["one", "two"], notesCount: 1, resourcesCount: 1 });
  });

  it("reads each goal relation once for progress and open counts", async () => {
    const client = createMockSupabase({
      goals: [{ id: "g", user_id: "u" }, { id: "empty", user_id: "u" }],
      goal_projects: [{ goal_id: "g", project: [{ id: "p", status: "active" }] }],
      goal_tasks: [{ goal_id: "g", task: { id: "t", project_id: "p" } }],
      goal_notes: [
        { goal_id: "g", note: { id: "n", status: "active" } },
        { goal_id: "g", note: { id: "a", status: "archive" } },
        { goal_id: "g", note: null },
      ],
      goal_resources: [
        { goal_id: "g", resource: { id: "r", status: "completed" } },
        { goal_id: "g", resource: { id: "s", is_archived: true } },
      ],
    });
    const reads = vi.spyOn(client, "from");
    const [goal, empty] = await serverFetchGoals(client as never, "u");
    expect(goal).toMatchObject({ projectCount: 1, taskCount: 1, noteCount: 1, resourceCount: 0 });
    expect(empty).toMatchObject({ projectCount: 0, taskCount: 0, noteCount: 0, resourceCount: 0 });
    expect(reads.mock.calls.flat().filter(table => table.startsWith("goal_")).sort()).toEqual([
      "goal_areas", "goal_notes", "goal_projects", "goal_resources", "goal_tasks",
    ]);
  });

  it("hydrates goals with linked area ids and recomputed progress", async () => {
    const supabase = createMockSupabase({
      goals: [
        {
          id: "goal-1",
          user_id: "user-1",
          area_id: "area-1",
          name: "Goal",
          description: null,
          term: "mid",
          priority: "medium",
          target_date: null,
          progress: 7,
          is_completed: false,
          is_archived: false,
          slug: "goal",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      goal_areas: [{ goal_id: "goal-1", area_id: "area-2" }],
      goal_projects: [],
      goal_tasks: [
        { goal_id: "goal-1", task: { is_completed: true, is_archived: false, project_id: null } },
        { goal_id: "goal-1", task: { is_completed: false, is_archived: false, project_id: null } },
      ],
      goal_notes: [],
      goal_resources: [],
      note_projects: [],
      tasks: [],
      notes: [],
      resources: [],
    });

    const [goal] = await serverFetchGoals(supabase as never, "user-1", { status: "all" });

    expect(goal?.linkedAreaIds).toEqual(["area-1", "area-2"]);
    expect(goal?.progress).toBe(50);
    expect(goal?.taskCount).toBe(1);
  });

  it("matches client progress math for goal-linked notes already covered by linked projects", async () => {
    const supabase = createMockSupabase({
      goals: [
        {
          id: "goal-1",
          user_id: "user-1",
          area_id: "area-1",
          name: "Goal",
          description: null,
          term: "mid",
          priority: "medium",
          target_date: null,
          progress: 0,
          is_completed: false,
          is_archived: false,
          slug: "goal",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      goal_areas: [],
      goal_projects: [
        {
          goal_id: "goal-1",
          project: { id: "project-1", status: "active", is_archived: false, progress: 0 },
        },
      ],
      goal_tasks: [],
      goal_notes: [
        {
          goal_id: "goal-1",
          note: { id: "note-1", status: "completed", is_archived: false, project_id: null },
        },
      ],
      goal_resources: [],
      note_projects: [{ note_id: "note-1", project_id: "project-1" }],
      tasks: [],
      notes: [],
      resources: [],
    });

    const [goal] = await serverFetchGoals(supabase as never, "user-1", { status: "all" });

    expect(goal?.progress).toBe(0);
  });

  it("surfaces a failed goal lookup instead of reporting zero linked goals", async () => {
    const client = createMockSupabase({
      projects: [{ id: "b", user_id: "user-1", is_archived: false }],
      goal_projects: [{ project_id: "b", goal_id: "g" }],
    });
    const failed = {
      from(table: string) {
        if (table !== "goals") return client.from(table);
        return {
          select() { return this; }, order() { return this; }, range() { return this; },
          in: async () => ({ data: null, error: { code: "XX000", message: "Goal lookup failed" } }),
        };
      },
    };
    await expect(serverFetchProjects(failed as never, "user-1")).rejects.toThrow("Goal lookup failed");
  });

  it("includes secondary tasks beyond the database row cap", async () => {
    const client = createMockSupabase({
      projects: [{ id: "b", user_id: "user-1", is_archived: false }],
      task_projects: Array.from({ length: 1010 }, (_, i) => ({
        project_id: "b",
        task: { id: String(i), is_archived: false, is_completed: i < 1000 },
      })),
    });
    const [project] = await serverFetchProjects(client as never, "user-1");
    expect(project).toMatchObject({ progress: 99, taskCount: 10 });
  });

  it.each([false, true])("uses the same task membership for projects and goals (done=%s)", async done => {
    const project = { id: "b", user_id: "user-1", name: "B", slug: "b", status: "active", is_archived: false, progress: 7 };
    const direct = { id: "1", project_id: "b", is_completed: true, is_archived: false };
    const shared = { id: "2", project_id: "a", is_completed: done, is_archived: false };
    const supabase = {
      ...createMockSupabase({
        projects: [project],
        goals: [{ ...project, id: "goal", is_completed: false }],
        goal_projects: [{ goal_id: "goal", project_id: "b", project }],
        goal_tasks: [
          { goal_id: "goal", task: shared },
          { goal_id: "goal", task: { id: "3", is_completed: false, is_archived: false } },
        ],
        tasks: [direct, shared],
        task_projects: [
          { project_id: "b", task: direct },
          { project_id: "b", task: [shared] },
          { project_id: "b", task: { id: "4", is_completed: false, is_archived: true } },
          { project_id: "b", task: null },
        ],
      }),
      rpc: async () => ({ data: [], error: null }),
    } as never;

    const [card] = await serverFetchProjects(supabase, "user-1");
    const [refetched] = await projectService.list("user-1", {}, { supabase });
    expect(card.taskCount).toBe(done ? 0 : 1);
    expect(card.progress).toBe(done ? 100 : 50);
    expect(refetched.progress).toBe(card.progress);

    // One weighted project and one standalone task. The shared task also
    // has a direct goal link, which must not give it a second vote.
    const [goal] = await serverFetchGoals(supabase, "user-1");
    const [refetchedGoal] = await goalService.list("user-1", {}, { supabase });
    expect(goal.progress).toBe(done ? 50 : 25);
    expect(refetchedGoal.progress).toBe(goal.progress);
  });

  it("hydrates projects with linked area ids", async () => {
    const supabase = createMockSupabase({
      projects: [
        {
          id: "project-1",
          user_id: "user-1",
          area_id: "area-1",
          name: "Project",
          description: null,
          status: "active",
          priority: "medium",
          start_date: null,
          due_date: null,
          progress: 0,
          is_archived: false,
          slug: "project",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      project_areas: [{ project_id: "project-1", area_id: "area-2" }],
      goal_projects: [{ project_id: "project-1", goal_id: "goal-1" }],
    });

    const [project] = await serverFetchProjects(supabase as never, "user-1", { status: "all" });

    expect(project?.linkedAreaIds).toEqual(["area-1", "area-2"]);
    expect(project?.linkedGoalIds).toEqual(["goal-1"]);
  });

  it("hydrates tasks with linked areas, goals, and projects", async () => {
    const supabase = createMockSupabase({
      tasks: [
        {
          id: "task-1",
          user_id: "user-1",
          area_id: "area-1",
          project_id: null,
          name: "Task",
          description: null,
          status: "inbox",
          priority: "medium",
          due_date: null,
          is_completed: false,
          is_focused: false,
          is_important: false,
          is_urgent: false,
          completed_at: null,
          smart_priority: null,
          is_archived: false,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      task_areas: [{ task_id: "task-1", area_id: "area-2" }],
      goal_tasks: [{ task_id: "task-1", goal_id: "goal-1" }],
      task_projects: [{ task_id: "task-1", project_id: "project-1" }],
    });

    const [task] = await serverFetchTasks(supabase as never, "user-1");

    expect(task?.linkedAreaIds).toEqual(["area-1", "area-2"]);
    expect(task?.linkedGoalIds).toEqual(["goal-1"]);
    expect(task?.linkedProjectIds).toEqual(["project-1"]);
  });

  it("hydrates notes with linked areas and projects", async () => {
    const supabase = createMockSupabase({
      notes: [
        {
          id: "note-1",
          user_id: "user-1",
          area_id: "area-1",
          project_id: null,
          topic_id: null,
          name: "Note",
          slug: "note",
          content: null,
          type: "text",
          status: "active",
          favorite: false,
          pin: false,
          is_archived: false,
          metadata: null,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      note_areas: [{ note_id: "note-1", area_id: "area-2" }],
      note_projects: [{ note_id: "note-1", project_id: "project-1" }],
      note_notebooks: [
        { note_id: "note-1", notebook: "Ideas" },
        { note_id: "note-1", notebook: "Work" },
      ],
    });

    const [note] = await serverFetchNotes(supabase as never, "user-1", { includeArchived: true });

    expect(note?.linkedAreaIds).toEqual(["area-1", "area-2"]);
    expect(note?.linkedProjectIds).toEqual(["project-1"]);
    expect(note?.notebooks).toEqual(["Ideas", "Work"]);
  });

  it("hydrates resources with linked area ids", async () => {
    const supabase = createMockSupabase({
      resources: [
        {
          id: "resource-1",
          user_id: "user-1",
          area_id: "area-1",
          project_id: null,
          topic_id: null,
          name: "Resource",
          url: null,
          type: "link",
          status: "active",
          favorite: false,
          is_archived: false,
          metadata: null,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
        },
      ],
      resource_areas: [{ resource_id: "resource-1", area_id: "area-2" }],
    });

    const [resource] = await serverFetchResources(supabase as never, "user-1");

    expect(resource?.linkedAreaIds).toEqual(["area-1", "area-2"]);
  });
});
