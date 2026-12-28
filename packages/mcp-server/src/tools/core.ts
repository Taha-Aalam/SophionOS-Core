/**
 * Core PARA MCP tools — Areas, Goals, Projects, Tasks.
 *
 * Tool descriptions are written for model consumption: they state when to use
 * the tool and how verbs map onto the shipped REST endpoints (which lack some
 * of the convenience routes the roadmap originally imagined).
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import type { SophionOSClient } from "../client.js";
import {
  bulkIdsField,
  entityIdField,
  jsonResult,
  runTool,
  type ToolTextResult,
} from "../utils.js";

export function registerCoreTools(
  server: McpServer,
  client: SophionOSClient,
): void {
  // ---- AREAS --------------------------------------------------------------

  server.registerTool(
    "list_areas",
    {
      title: "List Areas",
      description:
        "List the user's PARA Areas (life/work domains such as Health, Work, Finances). Use ?grouped to group by type, or filter by inactive/archived state. Returns a paginated list.",
      inputSchema: {
        grouped: z.boolean().optional().describe("Group areas by their type."),
        inactive: z
          .boolean()
          .optional()
          .describe("Include only areas with no active linked items."),
        archive: z
          .boolean()
          .optional()
          .describe("Return archived areas instead of active ones."),
        type: z.string().optional().describe("Filter by area type name."),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.areas.list(args))),
  );

  if (client.scopes.has("areas:write")) server.registerTool(
    "create_area",
    {
      title: "Create Area",
      description:
        "Create a new PARA Area. An area is a broad ongoing life or work domain (not a one-off task). Provide a name and always populate icon, color, type, and description with values derived from the name: icon is a single emoji that fits the domain (e.g. Health -> \u{1F3C3}, Finances -> \u{1F4B0}, Test Area -> \u{1F9EA}), color is a hex color matching the domain's theme, type is a meaningful classification (e.g. \"Personal\", \"Business\"), and description is a brief one-liner of what the area covers.",
      inputSchema: {
        name: z.string().min(1).max(100).describe("Area name."),
        icon: z
          .string()
          .optional()
          .describe(
            'Single emoji representing the domain, derived from the area name (e.g. "Health" -> \u{1F3C3}, "Finances" -> \u{1F4B0}). Always pick one for the area name.',
          ),
        color: z
          .string()
          .optional()
          .describe(
            'Hex color matching the area\'s theme, derived from the area name (e.g. "#22c55e" for Health, "#f59e0b" for Finances). Always pick one for the area name.',
          ),
        type: z
          .string()
          .optional()
          .describe(
            'Meaningful area type derived from the name/context, e.g. "Personal", "Business" (e.g. "Health" -> "Personal", "Test Area" -> "Business"). Defaults to Personal only when the name gives no signal.',
          ),
        description: z
          .string()
          .optional()
          .describe(
            "Brief one-liner of what the area covers, derived from the area name (e.g. \"Test Area\" -> \"Area for validating the system.\"). Always write one for the area name.",
          ),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.areas.create(args))),
  );

  if (client.scopes.has("archive:write")) server.registerTool(
    "archive_area",
    {
      title: "Archive Area",
      description:
        "Archive an area (user-initiated, moves it to long-term storage). Distinct from auto-inactive, which is computed from linked items.",
      inputSchema: { id: entityIdField.describe("Area id or slug.") },
      annotations: { idempotentHint: true },
    },
    async ({ id }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.areas.archive(id))),
  );

  if (client.scopes.has("archive:write")) server.registerTool(
    "restore_area",
    {
      title: "Restore Area",
      description:
        "Restore an archived area. Its active/inactive state is then recomputed from its linked items.",
      inputSchema: { id: entityIdField.describe("Area id or slug.") },
      annotations: { idempotentHint: true },
    },
    async ({ id }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.areas.restore(id))),
  );

  // ---- GOALS --------------------------------------------------------------

  server.registerTool(
    "list_goals",
    {
      title: "List Goals",
      description:
        "List the user's Goals. Filter by term (short/mid/long), status, area, or priority. Returns a paginated list.",
      inputSchema: {
        term: z
          .enum(["short", "mid", "long"])
          .optional()
          .describe("Goal time horizon."),
        status: z.string().optional(),
        area_id: entityIdField.optional(),
        priority: z.string().optional(),
        completed: z.boolean().optional(),
        archive: z.boolean().optional(),
        inactive: z.boolean().optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.goals.list(args))),
  );

  server.registerTool(
    "get_goal_detail",
    {
      title: "Get Goal Detail",
      description:
        "Get a single goal with its hydrated progress and rollup counts (its 'command center' view). Accepts a goal id or slug.",
      inputSchema: { id: entityIdField.describe("Goal id or slug.") },
    },
    async ({ id }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.goals.get(id))),
  );

  if (client.scopes.has("goals:write")) server.registerTool(
    "create_goal",
    {
      title: "Create Goal",
      description:
        "Create an outcome with a name and a short, mid or long term. Ask for the term if unclear. Write a brief description from context and do not ask the user for it. Use known links and omit unknown optional fields.\n" +
        "Only for user-requested guided setup, you MUST ask ONE QUESTION AT A TIME and never bundle them into a single prompt. Cover term, priority, areas from list_areas and target date. Do not invoke create_goal until you have asked all four questions in this guided flow. Count supplied or declined answers as resolved.",
      inputSchema: {
        name: z
          .string()
          .min(1)
          .max(100)
          .describe("Goal name."),
        term: z
          .enum(["short", "mid", "long"])
          .describe("Ask if the time horizon is unclear and never auto-select a term."),
        priority: z
          .string()
          .optional()
          .describe("Optional low, medium or high. Omit when unknown and never auto-select a priority."),
        area_id: z.string().optional(),
        area_ids: z.array(z.string()).optional(),
        description: z
          .string()
          .optional()
          .describe("Short description based on supplied context."),
        target_date: z
          .string()
          .optional()
          .describe("Target date (YYYY-MM-DD), today or later."),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.goals.create(args))),
  );

  if (client.scopes.has("goals:write")) server.registerTool(
    "update_goal",
    {
      title: "Update Goal",
      description:
        "Update fields on an existing goal (name, description, priority, term, target_date, progress, completion/archive flags).",
      inputSchema: {
        id: entityIdField,
        name: z.string().min(1).max(100).optional(),
        description: z.string().optional(),
        priority: z.string().optional(),
        term: z.enum(["short", "mid", "long"]).optional(),
        target_date: z.string().nullable().optional(),
        progress: z.number().optional(),
        is_completed: z.boolean().optional(),
        is_archived: z.boolean().optional(),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.goals.update(id, body))),
  );

  // ---- PROJECTS -----------------------------------------------------------

  server.registerTool(
    "list_projects",
    {
      title: "List Projects",
      description:
        "List the user's Projects. Filter by status (including 'inbox'), area, goal, or linked contact. Use group_by to group by area or status. Returns a paginated list.",
      inputSchema: {
        status: z.string().optional(),
        area_id: entityIdField.optional(),
        goal_id: entityIdField.optional(),
        contact_id: entityIdField.optional(),
        archive: z.boolean().optional(),
        group_by: z.enum(["area", "status"]).optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.projects.list(args))),
  );

  server.registerTool(
    "get_project",
    {
      title: "Get Project",
      description:
        "Read a project and its progress. Supply proposed dates to preview conflicting open tasks without moving anything.",
      inputSchema: {
        id: entityIdField,
        preview_start_date: z.iso.date().optional(),
        preview_due_date: z.iso.date().optional(),
      },
    },
    async ({ id, ...preview }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.projects.get(id, preview))),
  );

  if (client.scopes.has("projects:write")) server.registerTool(
    "create_project",
    {
      title: "Create Project",
      description:
        "Capture a multi-step effort. For quick capture, save the name immediately with any known details. Planning requires start_date, due_date and an area or goal. Otherwise it stays in Inbox. Write a brief description from context and do not ask the user for it.\n" +
        "Only for user-requested guided setup, you MUST ask ONE QUESTION AT A TIME and never bundle them into a single prompt. Cover priority, areas from list_areas, goals from list_goals, start date and due date. Do not invoke create_project until you have asked all five questions in this guided flow. Count supplied or declined answers as resolved.",
      inputSchema: {
        name: z.string().min(1).max(100).describe("Project name."),
        priority: z
          .string()
          .optional()
          .describe("Optional low, medium or high. Omit when unknown and never auto-select a priority."),
        area_id: z.string().optional(),
        area_ids: z.array(z.string()).optional(),
        goal_ids: z.array(z.string()).optional(),
        description: z
          .string()
          .optional()
          .describe("Short description based on supplied context."),
        status: z.string().optional().describe("Project status."),
        start_date: z
          .string()
          .optional()
          .describe("Start date (YYYY-MM-DD)."),
        due_date: z
          .string()
          .optional()
          .describe("Due date (YYYY-MM-DD), today or later."),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.projects.create(args))),
  );

  if (client.scopes.has("projects:write")) server.registerTool(
    "update_project",
    {
      title: "Update Project",
      description:
        "Change a project's name, description, status, priority, dates or progress. Pass null to explicitly clear a date. Dates do not move tasks. Preview conflicts with get_project and verify the resulting status.",
      inputSchema: {
        id: entityIdField,
        name: z.string().min(1).max(100).optional(),
        description: z.string().optional(),
        status: z.string().optional(),
        priority: z.string().optional(),
        start_date: z.string().nullable().optional(),
        due_date: z.string().nullable().optional(),
        progress: z.number().min(0).max(100).optional(),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.projects.update(id, body))),
  );

  // ---- TASKS --------------------------------------------------------------

  server.registerTool(
    "list_tasks",
    {
      title: "List Tasks",
      description:
        "List the user's Tasks. Rich filtering: status, priority, area/project/goal/contact, focused, overdue, upcoming, due-date range. Pass sort='smart-priority' to order by the smart-priority score (most important first).",
      inputSchema: {
        status: z.string().optional(),
        priority: z.string().optional(),
        area_id: entityIdField.optional(),
        project_id: entityIdField.optional(),
        goal_id: entityIdField.optional(),
        contact_id: entityIdField.optional(),
        name: z.string().trim().min(1).optional().describe("Partial task name, case insensitive."),
        focused: z.boolean().optional(),
        overdue: z.boolean().optional(),
        upcoming: z.boolean().optional(),
        due_date_from: z.string().optional(),
        due_date_to: z.string().optional(),
        sort: z
          .string()
          .optional()
          .describe("Use 'smart-priority' to sort by importance."),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.tasks.list(args))),
  );

  if (client.scopes.has("tasks:write")) server.registerTool(
    "create_task",
    {
      title: "Create Task",
      description:
        "Capture an action or promise. For quick capture, save the name immediately with any known details. Omit status so the server routes it to Inbox until it has a due date and an area, goal or project. Write a brief description from context and do not ask the user for it. A recurring task requires due_date, repeat_every and repeat_cycle. The server computes the next occurrence.\n" +
        "Only for user-requested guided setup, you MUST ask ONE QUESTION AT A TIME and never bundle them into a single prompt. Cover priority, areas from list_areas, goals from list_goals, projects from list_projects, due date, focus/important/urgent as a SINGLE multiple-select question, then recurrence. Do not invoke create_task until you have asked all seven questions in this guided flow. Count supplied or declined answers as resolved.",
      inputSchema: {
        name: z.string().min(1).max(255).describe("Task name."),
        priority: z
          .string()
          .optional()
          .describe("Optional low, medium or high. Omit when unknown and never auto-select a priority."),
        area_id: z.string().optional(),
        area_ids: z.array(z.string()).optional(),
        project_id: z.string().optional(),
        project_ids: z.array(z.string()).optional(),
        goal_ids: z.array(z.string()).optional(),
        description: z
          .string()
          .optional()
          .describe("Short description based on supplied context."),
        status: z.string().optional().describe("Task status."),
        due_date: z
          .string()
          .optional()
          .describe("Due date (YYYY-MM-DD), today or later. Required for recurrence."),
        is_focused: z.boolean().optional(),
        is_important: z.boolean().optional(),
        is_urgent: z.boolean().optional(),
        is_recurring: z
          .boolean()
          .optional()
          .describe("If true, supply due_date, repeat_every and repeat_cycle."),
        repeat_every: z
          .number()
          .int()
          .optional()
          .describe("Positive number of units per recurrence."),
        repeat_cycle: z
          .string()
          .optional()
          .describe("One of days, weeks, months, years, months_first_weekday, months_last_weekday, months_second_saturday, months_last_day."),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.tasks.create(args))),
  );

  if (client.scopes.has("tasks:write")) server.registerTool(
    "update_task",
    {
      title: "Update Task",
      description:
        "Update one task by id. Send only the changed fields. Use null to explicitly clear a due date. Use is_completed=true to finish one task or is_focused=true to prioritize it. Complete or reopen recurring tasks separately from other edits. Check the returned status after changing the due date.",
      inputSchema: {
        id: entityIdField,
        name: z.string().min(1).max(255).optional(),
        description: z.string().optional(),
        status: z.string().optional(),
        priority: z.string().optional(),
        due_date: z.string().nullable().optional(),
        is_focused: z.boolean().optional(),
        is_important: z.boolean().optional(),
        is_urgent: z.boolean().optional(),
        is_completed: z.boolean().optional(),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.tasks.update(id, body))),
  );

  if (client.scopes.has("tasks:write") && client.scopes.has("notes:write")) server.registerTool(
    "record_task_work",
    {
      title: "Record Task Work",
      description: "Save a task result as a linked note or track an exact message through draft, approval and confirmed delivery. This tool never sends. Reuse the same request key only for an identical retry. A revised draft needs fresh approval.",
      inputSchema: {
        id: z.uuid().describe("Task ID."),
        action: client.scopes.has("contacts:write")
          ? z.enum(["result", "draft", "approve", "reject", "sent"]) : z.literal("result"),
        body: z.string().min(1).max(16000).describe("Result or exact message text."),
        idempotency_key: z.uuid().describe("Fresh UUID per operation. Keep it on retries."),
        expected_revision: z.int().nonnegative().describe("Zero for new work, otherwise the latest revision."),
        work_id: z.uuid().optional().describe("Required for edits, decisions and delivery."),
        contact_id: z.uuid().optional().describe("Linked contact for every message action."),
        recipient: z.string().min(1).max(320).optional().describe("Exact destination for every message action."),
        approved: z.literal(true).optional().describe("Only for approve, after explicit user approval of recipient and text."),
        receipt: z.string().trim().min(1).max(255).optional().describe("Only for sent, use the external delivery confirmation ID."),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.tasks.work(id, body))),
  );

  if (client.scopes.has("tasks:write")) server.registerTool(
    "complete_task",
    {
      title: "Complete Task",
      description:
        "Complete one task by ID. Multiple IDs require bulk write access. Check succeeded and failed separately.",
      inputSchema: {
        ids: client.scopes.has("bulk:write") ? bulkIdsField : z.array(entityIdField).length(1),
      },
      annotations: { idempotentHint: true },
    },
    async ({ ids }): Promise<ToolTextResult> =>
      runTool(async () => {
        if (ids.length > 1) return jsonResult(await client.tasks.bulkComplete(ids));
        await client.tasks.update(ids[0], { is_completed: true });
        return jsonResult({ succeeded: ids, failed: [], total: 1 });
      }),
  );
}
