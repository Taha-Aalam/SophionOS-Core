// The server and Core validate the same fields at their respective boundaries.
import * as z from "zod/v4";

const id = z.uuid();
const timestamp = z.iso.datetime({ offset: true });
const text = z.string().trim().min(1).max(4000);
const title = text.max(180);
const optional = text.optional();
const scope = { task_id: id.optional(), project_id: id.optional() };
const write = { ...scope, idempotency_key: id.describe("Fresh UUID per operation. Reuse on identical retries.") };
export const resume = { task_id: id, project_id: id.optional() };
export const project = { project_id: id };
export const pending = scope;
export const preferences = { ...scope, area_id: id.optional() };
export const changes = {
  ...scope, since: timestamp.optional(), handoff_id: id.optional(), until: timestamp.optional(),
};
export const handoff = {
  ...write, task_id: id, objective: optional, completed: text, in_progress: optional,
  decisions: optional, files: optional, verification: optional, failed_attempts: optional,
  blockers: optional, remaining: optional, next_step: text,
  trigger: z.enum(["context_limit", "compaction", "credit_exhaustion"]).optional()
    .describe("Only for an automatic interruption handoff. Include in_progress, decisions and failed_attempts."),
};
export const decision = {
  ...write, title, decision: text, rationale: text, state: z.enum(["pending", "accepted", "rejected"]),
  alternatives: optional, tradeoffs: optional, impact: optional, revisit: optional, supersedes_id: id.optional(),
};
export const workNote = {
  ...write, title, content: text.max(16000), area_id: id.optional(),
  kind: z.enum(["project_memory", "task_brief", "checkpoint", "journal", "experiment", "lesson", "blocker",
    "review_request", "review", "delegation", "resolution", "playbook", "preferences", "progress_report"]),
  assigned_to: title.optional(), resolves_id: id.optional(),
  recording_mode: z.enum(["manual", "assisted", "automatic"]).optional(),
  expected_updated_at: timestamp.optional().describe("Required to replace an existing checkpoint, memory, brief or preferences."),
};
