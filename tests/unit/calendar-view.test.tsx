// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CalendarView } from "@/components/views/calendar-view";
import type { Task } from "@/lib/types/domain.types";

afterEach(() => vi.useRealTimers());

it("orders a busy day once by priority then name and skips completed tasks", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 31));
  const priority = vi.fn(() => 1);
  const tasks = Array.from({ length: 100 }, (_, i) => ({
    id: String(i), name: String(100 - i).padStart(3, "0"), due_date: "2026-12-31T10:00:00Z",
    get smart_priority() { return priority(); },
  })) as Task[];
  const { container } = render(<CalendarView tasks={[
    ...tasks,
    { ...tasks[0], id: "early", name: "Urgent", smart_priority: 2 },
    { ...tasks[0], id: "done", is_completed: true },
  ]} />);
  const pills = container.querySelectorAll("button[draggable]");
  expect(pills).toHaveLength(101);
  expect(pills[0]).toHaveTextContent("Urgent");
  expect(pills[1]).toHaveTextContent("001");
  // Re-sorting after every insertion reads priority about 10,000 times.
  expect(priority.mock.calls.length).toBeLessThan(2000);
});

it("compounds drag ticks across New Year and drops on the displayed date", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 31));
  const reschedule = vi.fn();
  const task = { id: "a", name: "Work", due_date: "2026-12-31" } as Task;
  render(<CalendarView tasks={[task]} onTaskReschedule={reschedule} />);
  const dataTransfer = { setData: vi.fn(), getData: () => task.id };
  fireEvent.dragStart(screen.getByText("Work"), { dataTransfer });
  const grid = screen.getByText("Sun").parentElement!;
  vi.spyOn(grid, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 400));
  fireEvent(grid, Object.assign(new Event("dragover", { bubbles: true }), { clientX: 590 }));
  act(() => vi.advanceTimersByTime(1300));
  expect(screen.getByText("February 2027")).toBeInTheDocument();
  fireEvent.drop(screen.getByText("8"), { dataTransfer });
  expect(reschedule).toHaveBeenCalledWith("a", "2027-02-08");
  act(() => vi.advanceTimersByTime(800));
  expect(screen.getByText("February 2027")).toBeInTheDocument();
});
