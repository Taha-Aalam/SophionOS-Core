import { expect, it, vi } from "vitest";
import { readWorkspace } from "./workspace.service";

it("uses projected workspace data and still rejects removed task links", async () => {
  const select = vi.fn(() => query);
  const link = { kind: "decision", state: "pending", task_id: "t", actor: "user" };
  const base = { workspace: link, note_projects: [], note_areas: [] };
  const query = {
    eq: () => query, not: () => query, order: () => query, in: () => query,
    range: async () => ({ error: null, data: [
      { ...base, id: "keep", task_notes: [{ task_id: "t" }] },
      { ...base, id: "removed", task_notes: [] },
    ] }),
  };
  const result = await readWorkspace({ from: () => ({ select }) } as never, "u", { view: "pending" });
  expect(select).toHaveBeenCalledWith(expect.stringContaining("workspace:metadata->workspace"));
  expect(result).toMatchObject({ decisions: [{ id: "keep", task_id: "t" }], open: [] });
});
