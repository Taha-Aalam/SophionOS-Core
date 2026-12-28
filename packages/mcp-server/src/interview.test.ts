import { expect, it } from "vitest";
import { DIMENSIONS, selfCheckSchema, turnSchema } from "./interview.js";

it("requires eight distinct answers or explicit skips, without inventing concerns", () => {
  const one = {
    dimensions_covered: [DIMENSIONS[0]], dimensions_skipped: DIMENSIONS.slice(1),
    key_contradictions_probed: 0, user_hesitations_explored: 0,
    open_risks: [], recommended_focus_areas: [],
  };
  expect(DIMENSIONS).toHaveLength(8);
  expect(selfCheckSchema.parse(one)).toEqual(one);
  expect(selfCheckSchema.safeParse({ ...one, dimensions_covered: DIMENSIONS, dimensions_skipped: [] }).success).toBe(true);
  for (const bad of [
    { dimensions_covered: [], dimensions_skipped: DIMENSIONS },
    { dimensions_skipped: DIMENSIONS.slice(2) },
    { dimensions_skipped: [DIMENSIONS[0], ...DIMENSIONS.slice(2)] },
    { dimensions_skipped: [DIMENSIONS[2], ...DIMENSIONS.slice(2)] },
    { dimensions_covered: ["unknown"] }, { key_contradictions_probed: -1 },
    { user_hesitations_explored: 0.5 }, { open_risks: [" "] },
  ]) expect(selfCheckSchema.safeParse({ ...one, ...bad }).success).toBe(false);
});

it("requires explicit null to skip and rejects hidden fields", () => {
  const turn = { expected_turn_count: 0, q: "When?", dimension: "past_patterns" };
  expect(turnSchema.parse({ ...turn, a: null }).a).toBeNull();
  expect(turnSchema.parse({ ...turn, a: " Today " }).a).toBe("Today");
  for (const bad of [{}, { a: " " }, { a: "a".repeat(2001) }, { a: "x", user_id: "other" }])
    expect(turnSchema.safeParse({ ...turn, ...bad }).success).toBe(false);
});
