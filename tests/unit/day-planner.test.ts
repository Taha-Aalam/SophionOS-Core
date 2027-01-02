import { expect, it } from "vitest";
import { partitionMyDay } from "@/lib/hooks/use-my-day";
import { undoTaskEdit } from "@/lib/hooks/use-tasks";
import type { Task } from "@/lib/types/domain.types";

it("puts due tasks before focus without offering duplicates or closed work", () => {
  const rows = [
    { id: "due", due_date: "2026-09-01", is_focused: true },
    { id: "focus", is_focused: true },
    { id: "available" },
    { id: "done", is_completed: true },
    { id: "old", is_archived: true },
  ] as Task[];
  expect(partitionMyDay(rows, "2026-09-01")).toEqual({
    dueToday: [rows[0]], focused: [rows[1]], available: [rows[2]],
  });
});

it("undoes one failed drop while preserving a later rename and other rows", () => {
  const old = [{ id: "1", name: "A", due_date: null }] as Task[];
  const current = [{ id: "1", name: "B", due_date: "2026-09-01" }, { id: "2" }] as Task[];
  expect(undoTaskEdit(current, old, "1", { due_date: "2026-09-01" }))
    .toEqual([{ ...current[0], due_date: null }, current[1]]);
});
