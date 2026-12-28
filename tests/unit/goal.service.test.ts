import { beforeEach, describe, expect, it, vi } from "vitest";

import { goalService } from "../../src/lib/services/goal.service";
import { createClient } from "../../src/lib/supabase/client";
import { GOAL_TERM } from "../../src/lib/utils/constants";

vi.mock("../../src/lib/supabase/client", () => {
  return {
    createClient: vi.fn(),
  };
});

describe("goalService", () => {
  const userId = "user-123";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("filters active goals by incomplete and unarchived status", async () => {
    const mockClient = {
      from: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    await goalService.list(userId, {
      status: "active",
      term: GOAL_TERM.SHORT,
    });

    expect(mockClient.eq).toHaveBeenCalledWith("user_id", userId);
    expect(mockClient.eq).toHaveBeenCalledWith("term", GOAL_TERM.SHORT);
    expect(mockClient.eq).toHaveBeenCalledWith("is_completed", false);
    expect(mockClient.eq).toHaveBeenCalledWith("is_archived", false);
  });

  it("filters completed goals without including archived goals", async () => {
    const mockClient = {
      from: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    await goalService.list(userId, { status: "completed" });

    expect(mockClient.eq).toHaveBeenCalledWith("is_completed", true);
    expect(mockClient.eq).toHaveBeenCalledWith("is_archived", false);
  });

  it("queries non-completed, non-archived goals for inactive view; auto-inactive filter applied client-side", async () => {
    const mockClient = {
      from: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    await goalService.list(userId, { status: "inactive" });

    expect(mockClient.eq).toHaveBeenCalledWith("is_archived", false);
    expect(mockClient.eq).toHaveBeenCalledWith("is_completed", false);
  });

  it("restores archived goals by clearing is_archived", async () => {
    const mockGoal = {
      area_id: null,
      created_at: "2026-04-28T10:00:00.000Z",
      description: null,
      id: "goal-1",
      is_archived: false,
      is_completed: false,
      name: "Goal 1",
      priority: "medium",
      progress: 0,
      slug: "goal-1",
      target_date: null,
      term: GOAL_TERM.SHORT,
      updated_at: "2026-04-28T10:00:00.000Z",
      user_id: userId,
    };
    const goalsTable = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: mockGoal, error: null }),
    };
    const goalProjectsTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const goalTasksTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const emptyTable = {
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const mockClient = {
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      from: vi.fn((table: string) => {
        if (table === "goals") return goalsTable;
        if (table === "goal_projects") return goalProjectsTable;
        if (table === "goal_tasks") return goalTasksTable;
        if (table === "goal_notes") return emptyTable;
        if (table === "goal_resources") return emptyTable;
        if (table === "resource_projects") return emptyTable;
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    const result = await goalService.restore(userId, "goal-1");

    expect(result).toMatchObject({
      ...mockGoal,
      linkedAreaIds: [],
    });
    expect(goalsTable.update).toHaveBeenCalledWith({ is_archived: false });
  });

  it("recomputes progress when a completed goal is reopened without an explicit progress value", async () => {
    let updatedPayload: Record<string, unknown> | undefined;
    let goalSingleCount = 0;
    const currentGoal = {
      area_id: null,
      created_at: "2026-04-28T10:00:00.000Z",
      description: null,
      id: "goal-1",
      is_archived: false,
      is_completed: true,
      name: "Goal 1",
      priority: "medium",
      progress: 100,
      slug: "goal-1",
      target_date: null,
      term: GOAL_TERM.SHORT,
      updated_at: "2026-04-28T10:00:00.000Z",
      user_id: userId,
    };
    const updatedGoal = {
      ...currentGoal,
      is_completed: false,
      progress: 50,
    };
    const goalsTable = {
      from: vi.fn(),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      update: vi.fn().mockImplementation((payload) => {
        updatedPayload = payload;
        return goalsTable;
      }),
      single: vi.fn().mockImplementation(async () => {
        goalSingleCount += 1;
        return {
          data: goalSingleCount === 1 ? currentGoal : updatedGoal,
          error: null,
        };
      }),
    };
    const goalProjectsTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [
          { goal_id: "goal-1", project: { id: "proj-1", is_archived: false, status: "active", progress: 0 } },
          { goal_id: "goal-1", project: { id: "proj-2", is_archived: false, status: "completed", progress: 100 } },
        ],
        error: null,
      }),
    };
    const goalTasksTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const emptyTable = {
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const mockClient = {
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      from: vi.fn((table: string) => {
        if (table === "goals") return goalsTable;
        if (table === "goal_projects") return goalProjectsTable;
        if (table === "goal_tasks") return goalTasksTable;
        if (table === "goal_notes") return emptyTable;
        if (table === "goal_resources") return emptyTable;
        if (table === "tasks" || table === "task_projects") return emptyTable;
        if (table === "notes") return emptyTable;
        if (table === "note_projects") return emptyTable;
        if (table === "resources") return emptyTable;
        if (table === "resource_projects") return emptyTable;
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    const result = await goalService.update(userId, "goal-1", { is_completed: false });

    expect(updatedPayload).toEqual({ is_completed: false, progress: 50 });
    expect(result.progress).toBe(50);
    expect(result.is_completed).toBe(false);
  });

  it("handles relation payloads when Supabase returns nested project and task rows as arrays", async () => {
    const goal = {
      area_id: null,
      created_at: "2026-04-28T10:00:00.000Z",
      description: null,
      id: "goal-array-shape",
      is_archived: false,
      is_completed: false,
      name: "Goal Array Shape",
      priority: "medium",
      progress: 0,
      slug: "goal-array-shape",
      target_date: null,
      term: GOAL_TERM.SHORT,
      updated_at: "2026-04-28T10:00:00.000Z",
      user_id: userId,
    };
    const goalsTable = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [goal], error: null }),
    };
    const goalProjectsTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [
          {
            goal_id: goal.id,
            project: [{ id: "proj-1", is_archived: false, status: "completed", progress: 100 }],
          },
        ],
        error: null,
      }),
    };
    const goalTasksTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [
          {
            goal_id: goal.id,
            task: [{ is_archived: false, is_completed: true }],
          },
        ],
        error: null,
      }),
    };
    const emptyTable = {
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const mockClient = {
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      from: vi.fn((table: string) => {
        if (table === "goals") return goalsTable;
        if (table === "goal_projects") return goalProjectsTable;
        if (table === "goal_tasks") return goalTasksTable;
        if (table === "goal_areas") return emptyTable;
        if (table === "goal_notes") return emptyTable;
        if (table === "goal_resources") return emptyTable;
        if (table === "tasks" || table === "task_projects") return emptyTable;
        if (table === "notes") return emptyTable;
        if (table === "note_projects") return emptyTable;
        if (table === "resources") return emptyTable;
        if (table === "resource_projects") return emptyTable;
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    const result = await goalService.list(userId, { status: "active" });

    expect(result).toHaveLength(1);
    expect(result[0]?.progress).toBe(100);
  });

  it("falls back to the legacy single-area model when goal_areas is unavailable", async () => {
    const goal = {
      area_id: "123e4567-e89b-42d3-a456-426614174000",
      created_at: "2026-04-28T10:00:00.000Z",
      description: null,
      id: "goal-legacy-area",
      is_archived: false,
      is_completed: false,
      name: "Legacy Goal",
      priority: "medium",
      progress: 0,
      slug: "legacy-goal",
      target_date: null,
      term: GOAL_TERM.SHORT,
      updated_at: "2026-04-28T10:00:00.000Z",
      user_id: userId,
    };
    const goalsTable = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [goal], error: null }),
    };
    const goalAreasTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: null,
        error: {
          code: "42P01",
          message: 'relation "goal_areas" does not exist',
        },
      }),
    };
    const goalProjectsTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const goalTasksTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const emptyTable = {
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const mockClient = {
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      from: vi.fn((table: string) => {
        if (table === "goals") return goalsTable;
        if (table === "goal_areas") return goalAreasTable;
        if (table === "goal_projects") return goalProjectsTable;
        if (table === "goal_tasks") return goalTasksTable;
        if (table === "goal_notes") return emptyTable;
        if (table === "goal_resources") return emptyTable;
        if (table === "resource_projects") return emptyTable;
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    const result = await goalService.list(userId, { status: "active" });

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      area_id: goal.area_id,
      id: goal.id,
      linkedAreaIds: [goal.area_id],
      name: goal.name,
    });
  });

  it("resets reopened goals to 0 progress when no linked projects or tasks exist", async () => {
    let updatedPayload: Record<string, unknown> | undefined;
    let goalSingleCount = 0;
    const currentGoal = {
      area_id: null,
      created_at: "2026-04-28T10:00:00.000Z",
      description: null,
      id: "goal-2",
      is_archived: false,
      is_completed: true,
      name: "Goal 2",
      priority: "medium",
      progress: 100,
      slug: "goal-2",
      target_date: null,
      term: GOAL_TERM.SHORT,
      updated_at: "2026-04-28T10:00:00.000Z",
      user_id: userId,
    };
    const updatedGoal = {
      ...currentGoal,
      is_completed: false,
      progress: 0,
    };
    const goalsTable = {
      from: vi.fn(),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      update: vi.fn().mockImplementation((payload) => {
        updatedPayload = payload;
        return goalsTable;
      }),
      single: vi.fn().mockImplementation(async () => {
        goalSingleCount += 1;
        return {
          data: goalSingleCount === 1 ? currentGoal : updatedGoal,
          error: null,
        };
      }),
    };
    const goalProjectsTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const goalTasksTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const emptyTable = {
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const mockClient = {
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      from: vi.fn((table: string) => {
        if (table === "goals") return goalsTable;
        if (table === "goal_projects") return goalProjectsTable;
        if (table === "goal_tasks") return goalTasksTable;
        if (table === "goal_notes") return emptyTable;
        if (table === "goal_resources") return emptyTable;
        if (table === "resource_projects") return emptyTable;
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    const result = await goalService.update(userId, "goal-2", { is_completed: false });

    expect(updatedPayload).toEqual({ is_completed: false, progress: 0 });
    expect(result.progress).toBe(0);
    expect(result.is_completed).toBe(false);
  });

  it("hydrates projectCount/taskCount/noteCount/resourceCount on getById so the goal detail page header matches goal cards everywhere", async () => {
    const goalRow = {
      area_id: null,
      created_at: "2026-04-28T10:00:00.000Z",
      description: null,
      id: "goal-detail-rollups",
      is_archived: false,
      is_completed: false,
      name: "Goal Detail Rollups",
      priority: "medium",
      progress: 0,
      slug: "goal-detail-rollups",
      target_date: null,
      term: GOAL_TERM.SHORT,
      updated_at: "2026-04-28T10:00:00.000Z",
      user_id: userId,
    };

    const goalsTable = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: goalRow, error: null }),
    };
    const goalProjectsTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [
          { goal_id: goalRow.id, project: { id: "p-active", is_archived: false, status: "active", progress: 0 } },
          { goal_id: goalRow.id, project: { id: "p-done", is_archived: false, status: "completed", progress: 100 } },
          { goal_id: goalRow.id, project: { id: "p-arch", is_archived: true, status: "active", progress: 0 } },
        ],
        error: null,
      }),
    };
    const goalTasksTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [
          { goal_id: goalRow.id, task: { is_archived: false, is_completed: false } },
          { goal_id: goalRow.id, task: { is_archived: false, is_completed: false } },
          { goal_id: goalRow.id, task: { is_archived: false, is_completed: true } },
          { goal_id: goalRow.id, task: { is_archived: true, is_completed: false } },
        ],
        error: null,
      }),
    };
    const goalNotesTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [
          { goal_id: goalRow.id, note: { id: "n1", is_archived: false, status: "inbox" } },
          { goal_id: goalRow.id, note: { id: "n2", is_archived: false, status: "completed" } },
          { goal_id: goalRow.id, note: { id: "n3", is_archived: false, status: "archive" } },
        ],
        error: null,
      }),
    };
    const goalResourcesTable = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [
          { goal_id: goalRow.id, resource: { is_archived: false, status: "active" } },
          { goal_id: goalRow.id, resource: { is_archived: false, status: "completed" } },
        ],
        error: null,
      }),
    };
    const emptyTable = {
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    const mockClient = {
      rpc: vi.fn().mockResolvedValue({
        data: [
          {
            goal_id: goalRow.id,
            active_project_count: 1,
            active_task_count: 2,
            active_note_count: 1,
            active_resource_count: 1,
          },
        ],
        error: null,
      }),
      from: vi.fn((table: string) => {
        if (table === "goals") return goalsTable;
        if (table === "goal_projects") return goalProjectsTable;
        if (table === "goal_tasks") return goalTasksTable;
        if (table === "goal_notes") return goalNotesTable;
        if (table === "goal_resources") return goalResourcesTable;
        if (table === "goal_areas") return emptyTable;
        if (table === "tasks" || table === "task_projects") return emptyTable;
        if (table === "notes") return emptyTable;
        if (table === "note_projects") return emptyTable;
        if (table === "resources") return emptyTable;
        if (table === "resource_projects") return emptyTable;
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    const result = await goalService.getById(userId, goalRow.id);

    // Active project: !archived && status !== "completed" → only p-active counts.
    expect(result.projectCount).toBe(1);
    // Active task: !archived && !is_completed → 2 tasks.
    expect(result.taskCount).toBe(2);
    // Active note: !archived && status not in {archive, completed} → only n1.
    expect(result.noteCount).toBe(1);
    // Active resource: !archived && status !== "completed" → only the "active" one.
    expect(result.resourceCount).toBe(1);
  });

  it("links the area when create is called with a singular area_id", async () => {
    const areaId = "67b129e6-a6db-42f7-b6de-c40a68da918c";
    const goalId = "4f60aec1-4be6-4ebe-ba8d-77ce5b462a70";
    const createdGoal = {
      area_id: null,
      created_at: "2026-08-02T10:00:00.000Z",
      description: null,
      id: goalId,
      is_archived: false,
      is_completed: false,
      is_inactive: false,
      name: "Test Goal",
      priority: "low",
      progress: 0,
      slug: "test-goal",
      target_date: "2026-09-02",
      term: GOAL_TERM.SHORT,
      updated_at: "2026-08-02T10:00:00.000Z",
      user_id: userId,
    };

    // Spy on the goal_areas insert — this is the assertion target.
    const goalAreasInsert = vi.fn().mockResolvedValue({ error: null });

    const goalsTable = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockImplementation((field: string) => {
        // The second eq("id", goalId) in replaceAreaLinks is terminal.
        if (field === "id") return Promise.resolve({ error: null });
        return goalsTable;
      }),
      ilike: vi.fn().mockResolvedValue({ data: [], error: null }),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: createdGoal, error: null }),
    };

    const goalAreasTable = {
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ error: null }),
      insert: goalAreasInsert,
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({
        data: [{ goal_id: goalId, area_id: areaId }],
        error: null,
      }),
    };

    // assertOwnedIds (added with the junction IDOR guards) verifies the linked
    // area is owned by the caller before the goal_areas insert.
    const areasTable = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockResolvedValue({ data: [{ id: areaId }], error: null }),
    };

    const mockClient = {
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      from: vi.fn((table: string) => {
        if (table === "goals") return goalsTable;
        if (table === "goal_areas") return goalAreasTable;
        if (table === "areas") return areasTable;
        throw new Error(`Unexpected table: ${table}`);
      }),
    };

    vi.mocked(createClient).mockImplementation(() => mockClient as never);

    const result = await goalService.create(userId, {
      name: "Test Goal",
      term: GOAL_TERM.SHORT,
      priority: "low",
      target_date: "2099-09-02",
      area_id: areaId,
    });

    // The singular area_id should have been inserted into goal_areas.
    expect(goalAreasInsert).toHaveBeenCalledWith([
      { area_id: areaId, goal_id: goalId },
    ]);
    // The returned goal should have the area linked.
    expect(result.linkedAreaIds).toContain(areaId);
  });
});
