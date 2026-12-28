// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { TaskDialog } from "@/components/entities/task-dialog";
import { TASK_REPEAT_CYCLE } from "@/lib/utils/constants";

vi.mock("@/lib/hooks/use-areas", () => ({
  useAreas: () => ({ data: [], isLoading: false }),
  useAreasByIds: () => ({ data: [], isLoading: false }),
}));

vi.mock("@/lib/hooks/use-goals", () => ({
  useGoals: () => ({ data: [], isLoading: false }),
}));

vi.mock("@/lib/hooks/use-projects", () => ({
  useProjects: () => ({ data: [], isLoading: false }),
}));

const create = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const relations = vi.hoisted(() => vi.fn());

vi.mock("@/lib/hooks/use-tasks", () => ({
  useCreateTask: () => ({ mutateAsync: create, isPending: false }),
  useUpdateTask: () => ({ mutateAsync: update, isPending: false }),
  useTaskWithRelations: () => ({ data: relations() }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: () => ({
      select: async () => ({ data: [] }),
    }),
  }),
}));

function renderDialog(task?: Parameters<typeof TaskDialog>[0]["task"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TaskDialog open onOpenChange={() => {}} task={task ?? null} />
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, "ResizeObserver", {
    writable: true,
    configurable: true,
    value: ResizeObserverMock,
  });
  Object.defineProperty(window.HTMLElement.prototype, "getAnimations", {
    writable: true,
    configurable: true,
    value: () => [],
  });
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  create.mockReset();
  update.mockReset();
  relations.mockReset();
});

function futureDate(daysAhead: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  return d.toISOString().split("T")[0];
}

describe("TaskDialog recurring-task UI", () => {
  it.each(["completed", "in_progress", "todo"] as const)(
    "sends only the rename after late relation hydration (%s)",
    async (status) => {
      const user = userEvent.setup();
      const task = {
        id: "t-1", name: "Standup", status, priority: "medium",
        linkedProjectIds: ["48049a9d-0724-4b97-8be1-a4b1b78367c3"],
        is_completed: status === "completed", due_date: futureDate(1),
        is_recurring: true, repeat_every: 1, repeat_cycle: TASK_REPEAT_CYCLE.DAYS,
        is_focused: false, is_urgent: false, is_important: false, is_archived: false,
      } as NonNullable<Parameters<typeof TaskDialog>[0]["task"]>;
      renderDialog(task);
      const name = screen.getByDisplayValue("Standup");
      relations.mockReturnValue({
        goal_ids: [], area_ids: [], project_ids: ["48049a9d-0724-4b97-8be1-a4b1b78367c3"],
      });
      await user.type(name, " tomorrow");
      await user.click(screen.getByRole("button", { name: /update task/i }));
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
      expect(update.mock.calls[0][0]).toEqual({
        id: task.id, input: { name: "Standup tomorrow" },
      });
    },
  );

  it("accepts empty goal links from the server without submitting a removal", async () => {
    relations.mockReturnValue({ goal_ids: [], area_ids: [], project_ids: [] });
    const user = userEvent.setup();
    renderDialog({
      id: "t-1", name: "Standup", status: "todo", priority: "medium",
      linkedGoalIds: ["48049a9d-0724-4b97-8be1-a4b1b78367c3"],
    } as NonNullable<Parameters<typeof TaskDialog>[0]["task"]>);
    expect(screen.queryByText("1 selected")).toBeNull();
    await user.type(screen.getByDisplayValue("Standup"), " meeting");
    await user.click(screen.getByRole("button", { name: /update task/i }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({
      id: "t-1", input: { name: "Standup meeting" },
    }));
  });

  it("requires an effective due date even when editing only the name", async () => {
    const user = userEvent.setup();
    renderDialog({
      id: "t-1", name: "Standup", status: "todo", priority: "medium",
      due_date: null, is_recurring: true, repeat_every: 1,
      repeat_cycle: TASK_REPEAT_CYCLE.DAYS,
    } as NonNullable<Parameters<typeof TaskDialog>[0]["task"]>);
    await user.type(screen.getByDisplayValue("Standup"), " meeting");
    await user.click(screen.getByRole("button", { name: /update task/i }));
    expect(await screen.findByText("Recurring tasks require a due date.")).toBeDefined();
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps invalid schedule edits in the dialog", async () => {
    const user = userEvent.setup();
    renderDialog({
      id: "t-1", name: "Standup", status: "todo", priority: "medium",
      due_date: futureDate(1), is_recurring: true, repeat_every: 1,
      repeat_cycle: TASK_REPEAT_CYCLE.DAYS,
    } as NonNullable<Parameters<typeof TaskDialog>[0]["task"]>);
    await user.clear(screen.getByTestId("task-dialog-repeat-every-input"));
    await user.click(screen.getByRole("button", { name: /update task/i }));
    expect(await screen.findByText("Repeat every is required.")).toBeDefined();
    expect(update).not.toHaveBeenCalled();
  });

  it("saves a name-only capture to Inbox without opening more options", async () => {
    const user = userEvent.setup();
    renderDialog();
    expect(screen.getByText("More options").closest("details")?.open).toBe(false);
    await user.type(screen.getByRole("textbox", { name: "Task Name" }), "Book physio");
    await user.click(screen.getByRole("button", { name: "Create Task" }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      name: "Book physio", status: "inbox", priority: "medium",
    }));
  });

  it("reveals hidden recurrence errors on submission", async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.type(screen.getByRole("textbox", { name: "Task Name" }), "Run");
    const summary = screen.getByText("More options");
    await user.click(summary);
    await user.click(screen.getByRole("checkbox", { name: "Make this task recurring" }));
    await user.click(summary);
    await user.click(screen.getByRole("button", { name: "Create Task" }));
    await waitFor(() => expect(summary.closest("details")?.open).toBe(true));
    expect(screen.getByRole("spinbutton", { name: /repeat every/i })).toBeDefined();
    expect(screen.getByRole("combobox", { name: "Repeat cycle" })).toBeDefined();
    expect(create).not.toHaveBeenCalled();
  });

  it("renders the recurring checkbox under the Focus / Important / Urgent row", () => {
    renderDialog();

    expect(screen.getByText("Focus")).toBeDefined();
    expect(screen.getByText("Important")).toBeDefined();
    expect(screen.getByText("Urgent")).toBeDefined();

    const label = screen.getByText("Make this task recurring");
    expect(label).toBeDefined();
  });

  it("hides the recurrence panel by default", () => {
    renderDialog();
    expect(screen.queryByTestId("task-dialog-recurrence-panel")).toBeNull();
  });

  it("reveals the recurrence panel when the checkbox is toggled on", async () => {
    const user = userEvent.setup();
    renderDialog();

    // The Checkbox component renders as role="checkbox"; the 4th one is the
    // recurring checkbox (Focus, Important, Urgent, Recurring).
    await user.click(screen.getByText("More options"));
    const checkboxes = screen.getAllByRole("checkbox");
    const recurringCheckbox = checkboxes[3];
    expect(recurringCheckbox).toBeDefined();
    await user.click(recurringCheckbox);

    expect(await screen.findByTestId("task-dialog-recurrence-panel")).toBeDefined();
  });

  it("hides the recurrence panel when the checkbox is toggled off again", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByText("More options"));
    const checkboxes = screen.getAllByRole("checkbox");
    const recurringCheckbox = checkboxes[3];
    expect(recurringCheckbox).toBeDefined();
    await user.click(recurringCheckbox);
    expect(await screen.findByTestId("task-dialog-recurrence-panel")).toBeDefined();
    await user.click(recurringCheckbox);
    await waitFor(() => {
      expect(screen.queryByTestId("task-dialog-recurrence-panel")).toBeNull();
    });
  });

  it("shows a placeholder next-due-date message when the panel opens with no inputs", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByText("More options"));
    const checkboxes = screen.getAllByRole("checkbox");
    const recurringCheckbox = checkboxes[3];
    expect(recurringCheckbox).toBeDefined();
    await user.click(recurringCheckbox);

    const preview = await screen.findByTestId("task-dialog-next-due-date-preview");
    expect(preview.textContent).toMatch(/set due date/i);
  });

  it("renders without crashing when the task has all recurrence fields set", () => {
    renderDialog({
      id: "t-1",
      user_id: "u-1",
      name: "Daily standup",
      description: null,
      status: "todo",
      priority: "medium",
      due_date: futureDate(1),
      is_completed: false,
      is_focused: false,
      is_important: false,
      is_urgent: false,
      completed_at: null,
      previous_status: null,
      smart_priority: 1,
      is_archived: false,
      is_recurring: true,
      repeat_every: 1,
      repeat_cycle: TASK_REPEAT_CYCLE.DAYS,
      recurrence_source_task_id: null,
      area_id: null,
      project_id: null,
      created_at: "2026-06-05T00:00:00Z",
      updated_at: "2026-06-05T00:00:00Z",
    } as never);

    const label = screen.getByText("Make this task recurring");
    expect(label).toBeDefined();
  });

  it("renders the panel immediately for an existing recurring task", () => {
    renderDialog({
      id: "t-1",
      user_id: "u-1",
      name: "Daily standup",
      description: null,
      status: "todo",
      priority: "medium",
      due_date: futureDate(1),
      is_completed: false,
      is_focused: false,
      is_important: false,
      is_urgent: false,
      completed_at: null,
      previous_status: null,
      smart_priority: 1,
      is_archived: false,
      is_recurring: true,
      repeat_every: 1,
      repeat_cycle: TASK_REPEAT_CYCLE.DAYS,
      recurrence_source_task_id: null,
      area_id: null,
      project_id: null,
      created_at: "2026-06-05T00:00:00Z",
      updated_at: "2026-06-05T00:00:00Z",
    } as never);

    // The recurrence panel should be visible because is_recurring is true.
    const panel = screen.getByTestId("task-dialog-recurrence-panel");
    expect(panel).toBeDefined();
  });
});
