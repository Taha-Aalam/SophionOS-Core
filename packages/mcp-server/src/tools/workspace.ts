import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SophionOSClient } from "../client.js";
import { jsonResult, runTool } from "../utils.js";
import * as fields from "../workspace.js";

export function registerWorkspaceTools(server: McpServer, client: SophionOSClient) {
  const read = (query: Parameters<typeof client.workspace.read>[0]) =>
    runTool(async () => jsonResult(await client.workspace.read(query)));
  const save = (body: Record<string, unknown>) =>
    runTool(async () => jsonResult(await client.workspace.save(body)));

  server.registerTool("resume_task", {
    description: "Resume from the latest handoff, progress checkpoint and current task context. Follow verify_first before acting.",
    inputSchema: fields.resume,
  }, args => read({ ...args, view: "resume" }));
  server.registerTool("get_project_context", {
    description: "Read project memory, tasks, decisions, open items, playbooks and progress notes.",
    inputSchema: fields.project,
  }, args => read({ ...args, view: "project" }));
  server.registerTool("get_pending_decisions", {
    description: "Find unresolved choices, blockers, review requests and delegations. Optionally limit to a project or task.",
    inputSchema: fields.pending,
  }, args => read({ ...args, view: "pending" }));
  server.registerTool("get_changes_since", {
    description: "Read task changes and notes since an ISO timestamp or a handoff. Optional exclusive until for reports.",
    inputSchema: fields.changes,
  }, args => read({ ...args, view: "changes" }));
  server.registerTool("get_working_preferences", {
    description: "Read applicable personal, area, project and task preferences and the effective recording mode.",
    inputSchema: fields.preferences,
  }, args => read({ ...args, view: "preferences" }));

  if (!client.scopes.has("notes:write")) return;
  server.registerTool("create_handoff", {
    description: "Save a new session checkpoint as a linked note. Select project_id if the task has several projects.",
    inputSchema: fields.handoff,
  }, args => save({ ...args, kind: "handoff" }));
  server.registerTool("record_decision", {
    description: "Save a project or task decision and why. Use supersedes_id to answer or replace an earlier decision.",
    inputSchema: fields.decision,
  }, args => save({ ...args, kind: "decision" }));
  server.registerTool("save_work_note", {
    description: "Save a linked work note. Use resolves_id for a resolution or review. Preferences may be personal or scoped. Assignments only record work.",
    inputSchema: fields.workNote,
  }, save);
}
