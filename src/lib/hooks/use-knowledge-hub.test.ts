import { expect, it } from "vitest";
import { localMatches } from "./use-knowledge-hub";

it("drops old and archived matches and caps title previews at the service limit", () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({
    name: "Field notes " + i,
    is_archived: i === 0,
  }));
  expect(localMatches(rows, " FIELD ")).toEqual(rows.slice(1, 21));
  expect(localMatches(rows, "f")).toEqual([]);
  expect(localMatches(rows, "other")).toEqual([]);
});
