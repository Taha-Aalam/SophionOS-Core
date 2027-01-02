import { z } from "zod/v4";

export const DIMENSIONS = [
  "identity_values", "current_projects", "skills_capabilities", "time_energy_budget",
  "blockers_friction", "relationships_support", "assets_resources", "past_patterns",
] as const;
const dimension = z.enum(DIMENSIONS);
const text = (limit: number) => z.string().trim().min(1).max(limit);
const findings = z.array(text(500)).max(12);
const position = { expected_turn_count: z.int().min(0).max(64) };

export const startSchema = z.strictObject({ kind: z.enum(["interview", "consultation"]) });
export const turnSchema = z.strictObject({
  ...position, dimension, q: text(500), a: text(2000).nullable().describe("Use null only for an explicit topic skip."),
});
export const selfCheckSchema = z.strictObject({
  dimensions_covered: z.array(dimension).min(1).max(DIMENSIONS.length),
  dimensions_skipped: z.array(dimension).max(DIMENSIONS.length - 1),
  key_contradictions_probed: z.int().nonnegative(),
  user_hesitations_explored: z.int().nonnegative(),
  open_risks: findings,
  recommended_focus_areas: findings,
}).refine(check => {
  const topics = [...check.dimensions_covered, ...check.dimensions_skipped];
  return topics.length === DIMENSIONS.length && new Set(topics).size === DIMENSIONS.length;
}, "Account for every topic exactly once.");
export const finalizeSchema = z.strictObject({
  ...position, final_report: text(12000), self_check: selfCheckSchema,
});
export const abandonSchema = z.strictObject({ ...position, confirmed: z.literal(true) });

export type StartInput = z.infer<typeof startSchema>;
export type TurnInput = z.infer<typeof turnSchema>;
export type FinalizeInput = z.infer<typeof finalizeSchema>;
export type AbandonInput = z.infer<typeof abandonSchema>;
export type Report = Omit<FinalizeInput, "expected_turn_count"> & { completed_at: string };
export type SessionStart = StartInput & {
  id: string;
  resumed: boolean;
  updated_at: string;
  turn_count: number;
  turns: Array<Omit<TurnInput, "expected_turn_count"> & { at: string }>;
  interview_context?: Report;
};
