import { expect, it, vi } from "vitest";
import { assertOwnedRow } from "./ownership";
import { DatabaseError, NotFoundError } from "./error-handler";

it.each(["notes", "projects", "resources", "contacts", "goals", "tasks"] as const)(
  "checks only id under both ownership predicates on %s", async table => {
    const single = vi.fn()
      .mockResolvedValueOnce({ data: { id: "row" }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST116" } })
      .mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    const eq = vi.fn().mockReturnThis();
    const select = vi.fn().mockReturnThis();
    const from = vi.fn(() => ({ select, eq, single }));
    const client = { from } as never;
    await assertOwnedRow(client, table, "tenant", "row");
    expect(from).toHaveBeenCalledWith(table);
    expect(select).toHaveBeenCalledWith("id");
    expect(eq.mock.calls).toEqual([["user_id", "tenant"], ["id", "row"]]);
    await expect(assertOwnedRow(client, table, "other", "row")).rejects.toBeInstanceOf(NotFoundError);
    await expect(assertOwnedRow(client, table, "tenant", "row")).rejects.toBeInstanceOf(DatabaseError);
  },
);
