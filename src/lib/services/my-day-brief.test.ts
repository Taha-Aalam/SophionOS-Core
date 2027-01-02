import { expect, it, vi } from "vitest";
import { contactService } from "./contact.service";
import { taskService } from "./task.service";

it("reads only the brief projections and preserves primary and secondary projects", async () => {
  const select = vi.fn();
  const or = vi.fn();
  const rows: Record<string, unknown[]> = {
    tasks: [{ id: "t", project_id: "p" }],
    task_projects: [{ task_id: "t", project_id: "p" }, { task_id: "t", project_id: "other" }],
    contacts: [{ id: "a", follow_up_interval_days: 7 }, { id: "b", follow_up_interval_days: null }],
  };
  const from = vi.fn((table: string) => {
    const chain = {
      select: (fields: string) => { select(fields); return chain; },
      or: (filter: string) => { or(filter); return chain; },
      eq: () => chain, order: () => chain, in: () => chain, limit: () => chain,
      data: rows[table],
    };
    return chain;
  });
  const options = { supabase: { from } as never };
  const tasks = await taskService.listForBrief("u", "2026-12-27", options);
  expect(tasks[0].linkedProjectIds).toEqual(["p", "other"]);
  expect(or).toHaveBeenCalledWith("due_date.lte.2026-12-27,is_focused.eq.true");
  const contacts = await contactService.getBriefFollowUps("u", options);
  expect(contacts.map(c => c.id)).toEqual(["a"]);
  expect(from.mock.calls.flat()).toEqual(["tasks", "task_projects", "contacts"]);
  expect(select.mock.calls.flat().join(",")).not.toMatch(/metadata|description|image_url/);
});
