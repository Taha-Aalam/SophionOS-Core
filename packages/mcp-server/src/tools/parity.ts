/**
 * Parity tools — close the remaining REST→MCP gaps so every REST capability is
 * reachable by an AI agent: single-entity getters, the goal/project
 * cross-link verbs, contact unlinks, and area updates.
 *
 * Entity-typed where the underlying client methods are uniform, to keep the
 * tool count (and the model's selection burden) low.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import type { SophionOSClient } from "../client.js";
import { entityIdField, jsonResult, runTool, type ToolTextResult } from "../utils.js";

type Gettable = { get: (id: string, context?: boolean) => Promise<unknown> };
type GoalLinkable = {
  linkGoal: (id: string, goal_id: string) => Promise<unknown>;
  unlinkGoal: (id: string, goal_id: string) => Promise<unknown>;
};
type ProjectLinkable = {
  linkProject: (id: string, project_id: string) => Promise<unknown>;
  unlinkProject: (id: string, project_id: string) => Promise<unknown>;
};
type TaskLinkable = {
  linkTask: (id: string, task_id: string) => Promise<unknown>;
  unlinkTask: (id: string, task_id: string) => Promise<unknown>;
};

export function registerParityTools(
  server: McpServer,
  client: SophionOSClient,
): void {
  // Getters for the entities that lack a dedicated get tool. (goal, project,
  // and note already have get_goal_detail / get_project / get_note.)
  const getters: Record<string, Gettable> = {
    area: client.areas,
    task: client.tasks,
    resource: client.resources,
    topic: client.topics,
    contact: client.contacts,
  };

  // Entities that link to a goal.
  const goalLinkers: Record<string, GoalLinkable> = {
    project: client.projects,
    task: client.tasks,
    contact: client.contacts,
    note: client.notes,
    resource: client.resources,
  };

  // Entities that link to a project (post-hoc; create tools also accept
  // project_ids at creation time).
  const projectLinkers: Record<string, ProjectLinkable> = {
    task: client.tasks,
    note: client.notes,
    resource: client.resources,
  };

  // Entities that link to a task.
  const taskLinkers: Record<string, TaskLinkable> = {
    note: client.notes,
    resource: client.resources,
  };

  const getEntity = z.enum(["area", "task", "resource", "topic", "contact"]);
  const goalLinkEntity = z.enum(Object.keys(goalLinkers).filter(entity => client.scopes.has(`${entity}s:write`)));
  const projectLinkEntity = z.enum(Object.keys(projectLinkers).filter(entity => client.scopes.has(`${entity}s:write`)));
  const taskLinkEntity = z.enum(Object.keys(taskLinkers).filter(entity => client.scopes.has(`${entity}s:write`)));

  // ---- GETTERS ------------------------------------------------------------

  server.registerTool(
    "get_entity",
    {
      title: "Get Entity",
      description:
        "Fetch a single area, task, resource, topic, or contact by id with relations. Set context=true for task attachments, decisions and history or for open commitments and recent contact logs. For goals use get_goal_detail, for projects use get_project, for notes use get_note.",
      inputSchema: {
        entity: getEntity.describe("The kind of entity to fetch."),
        id: entityIdField,
        context: z.boolean().optional(),
      },
    },
    async ({ entity, id, context }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await getters[entity].get(id, context))),
  );

  // ---- GOAL CROSS-LINKS ---------------------------------------------------

  if (client.scopes.has("tasks:write")) server.registerTool(
    "link_goal",
    {
      title: "Link Entity to Goal",
      description:
        "Link an existing project, task, contact, note, or resource to a goal. Use this to attach a goal after creation.",
      inputSchema: {
        entity: goalLinkEntity.describe(
          "project, task, contact, note, or resource.",
        ),
        id: entityIdField.describe("The entity's id."),
        goal_id: entityIdField,
      },
    },
    async ({ entity, id, goal_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await goalLinkers[entity].linkGoal(id, goal_id)),
      ),
  );

  if (client.scopes.has("tasks:write") && client.canUnlink) server.registerTool(
    "unlink_goal",
    {
      title: "Unlink Entity from Goal",
      description:
        "Remove the link between an existing project, task, contact, note, or resource and a goal.",
      inputSchema: {
        entity: goalLinkEntity.describe(
          "project, task, contact, note, or resource.",
        ),
        id: entityIdField.describe("The entity's id."),
        goal_id: entityIdField,
      },
    },
    async ({ entity, id, goal_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await goalLinkers[entity].unlinkGoal(id, goal_id)),
      ),
  );

  // ---- PROJECT CROSS-LINKS ------------------------------------------------

  if (client.scopes.has("tasks:write")) server.registerTool(
    "link_project",
    {
      title: "Link Entity to Project",
      description:
        "Link an existing task, note, or resource to a project. Use this to attach a project after creation.",
      inputSchema: {
        entity: projectLinkEntity.describe("task, note, or resource."),
        id: entityIdField.describe("The entity's id."),
        project_id: entityIdField,
      },
    },
    async ({ entity, id, project_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await projectLinkers[entity].linkProject(id, project_id)),
      ),
  );

  if (client.scopes.has("tasks:write") && client.canUnlink) server.registerTool(
    "unlink_project",
    {
      title: "Unlink Entity from Project",
      description:
        "Remove the link between an existing task, note, or resource and a project.",
      inputSchema: {
        entity: projectLinkEntity.describe("task, note, or resource."),
        id: entityIdField.describe("The entity's id."),
        project_id: entityIdField,
      },
    },
    async ({ entity, id, project_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await projectLinkers[entity].unlinkProject(id, project_id)),
      ),
  );

  // ---- TASK CROSS-LINKS ---------------------------------------------------

  if (client.scopes.has("notes:write")) server.registerTool(
    "link_task",
    {
      title: "Link Entity to Task",
      description:
        "Link an existing note or resource to a task. Use this to attach a task after creation.",
      inputSchema: {
        entity: taskLinkEntity.describe("note or resource."),
        id: entityIdField.describe("The entity's id."),
        task_id: entityIdField,
      },
    },
    async ({ entity, id, task_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await taskLinkers[entity].linkTask(id, task_id)),
      ),
  );

  if (client.scopes.has("notes:write") && client.canUnlink) server.registerTool(
    "unlink_task",
    {
      title: "Unlink Entity from Task",
      description:
        "Remove the link between an existing note or resource and a task.",
      inputSchema: {
        entity: taskLinkEntity.describe("note or resource."),
        id: entityIdField.describe("The entity's id."),
        task_id: entityIdField,
      },
    },
    async ({ entity, id, task_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await taskLinkers[entity].unlinkTask(id, task_id)),
      ),
  );

  // ---- CONTACT UNLINKS ----------------------------------------------------

  if (client.scopes.has("contacts:write") && client.canUnlink) server.registerTool(
    "unlink_contact_from_project",
    {
      title: "Unlink Contact from Project",
      description: "Remove the link between a contact and a project.",
      inputSchema: { contact_id: entityIdField, project_id: entityIdField },
    },
    async ({ contact_id, project_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await client.contacts.unlinkProject(contact_id, project_id)),
      ),
  );

  if (client.scopes.has("contacts:write") && client.canUnlink) server.registerTool(
    "unlink_contact_from_task",
    {
      title: "Unlink Contact from Task",
      description: "Remove the link between a contact and a task.",
      inputSchema: { contact_id: entityIdField, task_id: entityIdField },
    },
    async ({ contact_id, task_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await client.contacts.unlinkTask(contact_id, task_id)),
      ),
  );

  // ---- AREA UPDATE --------------------------------------------------------

  if (client.scopes.has("areas:write")) server.registerTool(
    "update_area",
    {
      title: "Update Area",
      description:
        "Update fields on an existing area (name, type, description, icon, color).",
      inputSchema: {
        id: entityIdField,
        name: z.string().min(1).max(100).optional(),
        type: z.string().optional(),
        description: z.string().optional(),
        icon: z.string().optional(),
        color: z.string().optional(),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.areas.update(id, body))),
  );
}
