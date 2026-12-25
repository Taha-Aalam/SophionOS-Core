/**
 * Knowledge, Contacts, and System MCP tools.
 *
 * Notes/Resources/Topics + Knowledge-Hub search, Contacts (with role linking
 * and interaction logging), and the Dashboard/My-Day/Inbox aggregates.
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

export function registerKnowledgeTools(
  server: McpServer,
  client: SophionOSClient,
): void {
  // ---- NOTES --------------------------------------------------------------

  server.registerTool(
    "list_notes",
    {
      title: "List Notes",
      description:
        "List the user's Notes. Filter by notebook, topic, project, area, status, type, favorite, or pinned. Use group_by=notebook|status|type to group. A note can belong to multiple notebooks.",
      inputSchema: {
        notebook: z.string().optional(),
        topic_id: entityIdField.optional(),
        project_id: entityIdField.optional(),
        area_id: entityIdField.optional(),
        goal_id: entityIdField.optional(),
        status: z.string().optional(),
        type: z.string().optional(),
        favorite: z.boolean().optional(),
        pinned: z.boolean().optional(),
        group_by: z.enum(["notebook", "status", "type"]).optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.notes.list(args))),
  );

  server.registerTool(
    "get_note",
    {
      title: "Get Note",
      description: "Get a single note with its full content. Accepts id or slug.",
      inputSchema: { id: entityIdField },
    },
    async ({ id }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.notes.get(id))),
  );

  if (client.scopes.has("notes:write")) server.registerTool(
    "create_note",
    {
      title: "Create Note",
      description:
        "Record a thought, decision or question. Use record_task_work for delegated results and message approvals when available. For quick capture, save the supplied content and known links without optional questions. Use the thought itself as the body, but if the user gave only a title, ask what to record. Derive the type from the content and do not ask the user for it.\n" +
        "Only for user-requested guided setup, you MUST ask ONE QUESTION AT A TIME and never bundle them into a single prompt. Offer existing topics, areas, goals, projects, tasks and notebooks using the list tools, then favorite/pin as a SINGLE multiple-select question. Do not invoke create_note until you have captured the content and asked all seven enrichment questions in this guided flow. Count supplied or declined answers as resolved.",
      inputSchema: {
        name: z
          .string()
          .min(1)
          .max(255)
          .describe("Note title."),
        content: z
          .string()
          .optional()
          .describe("The thought, decision, question or result to preserve."),
        type: z
          .string()
          .optional()
          .describe("Use list_note_types if needed and derive the type from the content."),
        topic_id: z.string().optional(),
        area_id: entityIdField.optional(),
        area_ids: z.array(z.string()).optional(),
        goal_ids: z.array(z.string()).optional(),
        project_id: entityIdField.optional(),
        project_ids: z.array(z.string()).optional(),
        task_ids: z.array(z.string()).optional(),
        notebooks: z
          .array(z.string())
          .optional()
          .describe("Existing notebook names from list_notebooks. Shared notebooks connect related notes."),
        favorite: z.boolean().optional(),
        pin: z.boolean().optional(),
        status: z.string().optional().describe("Note status."),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.notes.create(args))),
  );

  if (client.scopes.has("notes:write")) server.registerTool(
    "update_note",
    {
      title: "Update Note",
      description:
        "Update a note's name, content, type, status, topic, or favorite/pin flags.",
      inputSchema: {
        id: entityIdField,
        name: z.string().min(1).max(255).optional(),
        content: z.string().optional(),
        type: z.string().optional(),
        status: z.string().optional(),
        topic_id: entityIdField.nullable().optional(),
        favorite: z.boolean().optional(),
        pin: z.boolean().optional(),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.notes.update(id, body))),
  );

  // ---- RESOURCES ----------------------------------------------------------

  if (client.scopes.has("resources:write")) server.registerTool(
    "save_resource",
    {
      title: "Save Resource",
      description:
        "Save a reference. For quick capture, use the supplied URL and known links immediately. If the URL is inferred, present the found link and ask for confirmation or a replacement. If absent, ask for the URL. Derive the type from the reference and do not ask the user for it.\n" +
        "Only for user-requested guided setup, you MUST ask ONE QUESTION AT A TIME and never bundle them into a single prompt. Offer existing topics, areas, goals, projects and tasks using the list tools, then ask about favorite. Do not invoke save_resource until you have resolved the URL and asked all six enrichment questions in this guided flow. Count supplied or declined answers as resolved.",
      inputSchema: {
        name: z.string().min(1).max(255).describe("Resource name."),
        reason: z.string().max(1000).optional().describe("Why this reference matters to the user."),
        url: z
          .string()
          .optional()
          .describe("Supplied or confirmed HTTP(S) URL."),
        type: z
          .string()
          .optional()
          .describe("From the URL and context derive website, article, video, document, podcast, social_media or tool."),
        topic_id: z.string().optional(),
        area_id: entityIdField.optional(),
        area_ids: z.array(z.string()).optional(),
        goal_ids: z.array(z.string()).optional(),
        project_id: entityIdField.optional(),
        project_ids: z.array(z.string()).optional(),
        task_ids: z.array(z.string()).optional(),
        favorite: z.boolean().optional(),
        status: z.string().optional().describe("Resource status."),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.resources.create(args))),
  );

  server.registerTool(
    "list_resources",
    {
      title: "List Resources",
      description:
        "List the user's Resources. Filter by status, type, area, topic, project, or favorite. Use group_by to group results.",
      inputSchema: {
        status: z.string().optional(),
        type: z.string().optional(),
        favorite: z.boolean().optional(),
        area_id: entityIdField.optional(),
        topic_id: entityIdField.optional(),
        project_id: entityIdField.optional(),
        goal_id: entityIdField.optional(),
        group_by: z.string().optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.resources.list(args))),
  );

  // ---- TOPICS -------------------------------------------------------------

  server.registerTool(
    "list_topics",
    {
      title: "List Topics",
      description:
        "List the user's Topics (knowledge tags grouping notes and resources). Use grouped=true to group by area, or filter by archived/favorite/inactive.",
      inputSchema: {
        grouped: z.boolean().optional(),
        archive: z.boolean().optional(),
        favorite: z.boolean().optional(),
        inactive: z.boolean().optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.topics.list(args))),
  );

  if (client.scopes.has("topics:write")) server.registerTool(
    "create_topic",
    {
      title: "Create Topic",
      description:
        "Save a topic by name alone. Only for requested guided setup, offer areas, existing notes and resources, then favorite. Ask one question at a time.",
      inputSchema: {
        name: z.string().trim().min(1).max(255),
        area_ids: z.array(z.string()).optional(),
        note_ids: z.array(z.string()).optional(),
        resource_ids: z.array(z.string()).optional(),
        favorite: z.boolean().optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.topics.create(args))),
  );

  // ---- CONTACTS -----------------------------------------------------------

  server.registerTool(
    "list_contacts",
    {
      title: "List Contacts",
      description:
        "List the user's Contacts. Filter by group, favorite, archived, or follow_up=true to surface contacts overdue for follow-up.",
      inputSchema: {
        group: z.string().optional(),
        name: z.string().trim().min(1).optional().describe("Partial contact name, case insensitive."),
        follow_up: z
          .boolean()
          .optional()
          .describe("Only contacts overdue for follow-up."),
        favorite: z.boolean().optional(),
        archive: z.boolean().optional(),
        page: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.contacts.list(args))),
  );

  if (client.scopes.has("contacts:write")) server.registerTool(
    "create_contact",
    {
      title: "Create Contact",
      description:
        "Save a contact by name alone. Use only known details. For requested guided setup, offer contact details, group, follow-up interval and links one question at a time.",
      inputSchema: {
        name: z.string().trim().min(1).max(255),
        email: z.email().optional(),
        phone: z.string().optional(),
        notes: z.string().optional(),
        role: z.string().optional(),
        organization: z.string().optional(),
        group: z.string().optional(),
        linkedin: z.string().optional(),
        website: z.string().optional(),
        follow_up_interval_days: z.number().int().min(0).max(365).optional(),
        area_ids: z.array(z.string()).optional(),
        goal_ids: z.array(z.string()).optional(),
        project_ids: z.array(z.string()).optional(),
        task_ids: z.array(z.string()).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.contacts.create(args))),
  );

  if (client.scopes.has("contacts:write")) server.registerTool(
    "log_interaction",
    {
      title: "Log Contact Interaction",
      description:
        "Log an interaction with a contact. With a message it records a log entry and bumps last_interaction_at; without a message it just bumps the timestamp.",
      inputSchema: {
        id: entityIdField.describe("Contact id."),
        message: z.string().min(1).max(4096).optional(),
      },
    },
    async ({ id, message }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.contacts.log(id, message))),
  );

  if (client.scopes.has("contacts:write")) server.registerTool(
    "link_contact_to_project",
    {
      title: "Link Contact to Project",
      description:
        "Link a contact to a project, optionally with a role (e.g. 'Client', 'Reviewer').",
      inputSchema: {
        id: entityIdField.describe("Contact id."),
        project_id: entityIdField,
        role_in_project: z.string().optional(),
      },
    },
    async ({ id, project_id, role_in_project }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(
          await client.contacts.linkProject(id, project_id, role_in_project),
        ),
      ),
  );

  // ---- SEARCH -------------------------------------------------------------

  server.registerTool(
    "search",
    {
      title: "Search",
      description:
        "Search names, note bodies, resource URLs and saved reasons. Same matches as knowledge_search, nested under results. Use the corresponding list tools for people, tasks, projects, goals or areas.",
      inputSchema: { q: z.string().min(1).describe("Search query.") },
    },
    async ({ q }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.search(q))),
  );

  server.registerTool(
    "knowledge_search",
    {
      title: "Knowledge Hub Search",
      description:
        "Search names, note bodies, resource URLs and saved reasons with note excerpts, up to 20 per type. Use get_note for the full body and list_notes or list_resources by topic or project to expand.",
      inputSchema: { q: z.string().min(1).describe("Search query.") },
    },
    async ({ q }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.knowledgeSearch(q))),
  );

  // ---- SYSTEM AGGREGATES --------------------------------------------------

  server.registerTool(
    "get_dashboard",
    {
      title: "Get Dashboard (Today)",
      description:
        "Get the full dashboard payload in one call. Top-level sections: greeting, tasksTodayCount, todayTasks (due-today + focused pending tasks, each with isOverdue), activeGoals, stats (completedThisWeek, activeGoalsCount, overdueCount), recentActivity — and analytics, the same KPIs and graphs as the dashboard page: analytics.kpis (focusTasks, overdueTasks, completedThisWeek, activeGoals), analytics.executionLoad (today, overdue, focus, inProgress, completedThisWeek), analytics.workHealth (overdueByArea, overdueByProject, stalledProjects, lowProgressNearDueGoals, unassignedTasks), analytics.knowledgePipeline (capturedToday, waitingReview, saved, archived, backlog, mostActiveTopics), analytics.goalMomentum (movingGoals, stalledGoals, buckets.stuck/moving/almostDone), analytics.relationshipRisk (followUpsDue, tiedToActiveProjects, contacts with daysOverdue and activeProjectCount), analytics.heatmap (year-long activity graph: days with completed/captured/total counts), analytics.contextNetwork (areaNodes, goalNodes, projectNodes, taskNodes, densityScore). Use this to answer questions about KPIs, trends, workload, goal progress, knowledge intake, or network health.",
      inputSchema: {},
    },
    async (): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.dashboard.today())),
  );

  server.registerTool(
    "get_my_day",
    {
      title: "Get My Day",
      description:
        "Use brief=true for a compact daily plan with local date, timezone, due, focused, overdue, goals, follow-ups and Inbox counts. Otherwise returns full dueToday and focused tasks.",
      inputSchema: { brief: z.boolean().optional() },
    },
    async ({ brief }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.myDay(brief))),
  );

  server.registerTool(
    "get_inbox",
    {
      title: "Get Inbox",
      description:
        "Get all Inbox tasks, projects, notes and resources with individual counts and a combined total.",
      inputSchema: {},
    },
    async (): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.inbox())),
  );

  // ---- NOTE COLLECTION + BULK ---------------------------------------------

  server.registerTool(
    "list_notebooks",
    {
      title: "List Notebooks",
      description:
        "List all distinct notebook names across the user's notes (for choosing where to file a note).",
      inputSchema: {},
    },
    async (): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.notes.allNotebooks())),
  );

  server.registerTool(
    "list_note_types",
    {
      title: "List Note Types",
      description:
        "List the user's available note types (the type catalog used to categorize notes).",
      inputSchema: {},
    },
    async (): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.notes.types())),
  );

  if (client.scopes.has("bulk:write")) server.registerTool(
    "bulk_archive_notes",
    {
      title: "Bulk Archive Notes",
      description: "Archive up to 100 notes. Requires bulk:write, unavailable to standard Core API keys.",
      inputSchema: {
        ids: bulkIdsField,
      },
      annotations: { idempotentHint: true },
    },
    async ({ ids }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.notes.bulkArchive(ids))),
  );

  if (client.scopes.has("bulk:write")) server.registerTool(
    "bulk_update_note_status",
    {
      title: "Bulk Update Note Status",
      description:
        "Change the status of up to 100 notes. Requires bulk:write, unavailable to standard Core API keys.",
      inputSchema: {
        ids: bulkIdsField,
        status: z.string().describe("Target status for all the notes."),
      },
    },
    async ({ ids, status }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await client.notes.bulkUpdateStatus(ids, status)),
      ),
  );

  // ---- CONTACT LOG HISTORY ------------------------------------------------

  server.registerTool(
    "get_contact_log_history",
    {
      title: "Get Contact Log History",
      description:
        "Get the interaction log history for a contact (most recent first).",
      inputSchema: { contact_id: entityIdField },
    },
    async ({ contact_id }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.contacts.logHistory(contact_id))),
  );

  // ---- CONTACT GROUPINGS + ACTIVITY ---------------------------------------

  server.registerTool(
    "get_contact_groups",
    {
      title: "Get Contact Groups",
      description:
        "List the user's contacts grouped by their group field (e.g. Clients, Team, Vendors).",
      inputSchema: {},
    },
    async (): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.contacts.groups())),
  );

  server.registerTool(
    "get_contacts_grouped_by_area",
    {
      title: "Get Contacts Grouped by Area",
      description: "List the user's contacts grouped by their linked areas.",
      inputSchema: {},
    },
    async (): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.contacts.groupedByArea())),
  );

  server.registerTool(
    "get_contacts_grouped_by_goal",
    {
      title: "Get Contacts Grouped by Goal",
      description: "List the user's contacts grouped by their linked goals.",
      inputSchema: {},
    },
    async (): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.contacts.groupedByGoal())),
  );

  server.registerTool(
    "get_dashboard_activity",
    {
      title: "Get Dashboard Activity",
      description:
        "Use confirmed=true for successful API-key writes with agent IDs. Filter by agent (me or key ID) or time window [since, until). With no filters returns the dashboard sample.",
      inputSchema: {
        confirmed: z.boolean().optional(),
        agent: z.union([z.uuid(), z.literal("me")]).optional(),
        since: z.iso.datetime({ offset: true }).optional(),
        until: z.iso.datetime({ offset: true }).optional(),
        page: z.int().positive().optional(),
        pageSize: z.int().min(1).max(100).optional(),
      },
    },
    async (args): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.dashboard.activity(args))),
  );
}
