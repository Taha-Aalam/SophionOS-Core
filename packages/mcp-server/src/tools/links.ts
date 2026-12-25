/**
 * Deviation-coverage MCP tools — the as-built capabilities that the curated
 * Step 30/31 tool set didn't surface: notebook membership (multi-value
 * junction), derived related-notes, post-hoc junction linking, per-entity
 * archive/restore, and the remaining update verbs.
 *
 * Several tools are "entity-typed": one tool dispatches across entity kinds via
 * a lookup table, instead of N near-identical tools. This keeps the tool count
 * (and the model's tool-selection burden) low while covering every junction.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import type { SophionOSClient } from "../client.js";
import { entityIdField, jsonResult, runTool, type ToolTextResult } from "../utils.js";

type AreaLinkable = {
  linkArea: (id: string, area_id: string) => Promise<unknown>;
  unlinkArea: (id: string, area_id: string) => Promise<unknown>;
};
type ArchiveRestorable = {
  archive: (id: string) => Promise<unknown>;
  restore: (id: string) => Promise<unknown>;
};

export function registerLinkTools(
  server: McpServer,
  client: SophionOSClient,
): void {
  // Entities that support area junctions.
  const areaLinkers: Record<string, AreaLinkable> = {
    task: client.tasks,
    goal: client.goals,
    project: client.projects,
    note: client.notes,
    resource: client.resources,
    contact: client.contacts,
  };

  // Entities with archive/restore actions (areas have their own dedicated
  // archive_area/restore_area tools, so they're intentionally omitted here).
  const archivers: Record<string, ArchiveRestorable> = {
    goal: client.goals,
    project: client.projects,
    task: client.tasks,
    note: client.notes,
    resource: client.resources,
    topic: client.topics,
    contact: client.contacts,
  };

  const areaEntity = z.enum(Object.keys(areaLinkers).filter(entity => client.scopes.has(`${entity}s:write`)));
  const archiveEntity = z.enum([
    "goal",
    "project",
    "task",
    "note",
    "resource",
    "topic",
    "contact",
  ]);

  // ---- NOTEBOOKS (multi-value junction) -----------------------------------

  if (client.scopes.has("notes:write")) server.registerTool(
    "add_note_to_notebook",
    {
      title: "Add Note to Notebook",
      description:
        "Add a note to a notebook (a note can belong to many notebooks). Notebooks are how notes are grouped — putting two notes in the same notebook is also how you 'relate' them.",
      inputSchema: {
        note_id: entityIdField,
        notebook: z.string().min(1).describe("Notebook name."),
      },
    },
    async ({ note_id, notebook }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await client.notes.addNotebook(note_id, notebook)),
      ),
  );

  if (client.scopes.has("notes:write") && client.canUnlink) server.registerTool(
    "remove_note_from_notebook",
    {
      title: "Remove Note from Notebook",
      description: "Remove a note from one of its notebooks.",
      inputSchema: {
        note_id: entityIdField,
        notebook: z.string().min(1).describe("Notebook name."),
      },
    },
    async ({ note_id, notebook }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await client.notes.removeNotebook(note_id, notebook)),
      ),
  );

  if (client.scopes.has("notes:write")) server.registerTool(
    "set_note_notebooks",
    {
      title: "Set Note Notebooks",
      description:
        "Replace the full set of notebooks a note belongs to. Pass the complete desired list; existing membership not in the list is removed.",
      inputSchema: {
        note_id: entityIdField,
        notebooks: z.array(z.string()).describe("Complete notebook name list."),
      },
    },
    async ({ note_id, notebooks }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await client.notes.replaceNotebooks(note_id, notebooks)),
      ),
  );

  server.registerTool(
    "get_related_notes",
    {
      title: "Get Related Notes",
      description:
        "Find notes in shared notebooks. Set expand=true to include matches by topic or project.",
      inputSchema: { note_id: entityIdField, expand: z.boolean().optional() },
    },
    async ({ note_id, expand }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.notes.related(note_id, expand))),
  );

  // ---- AREA JUNCTIONS (post-hoc link/unlink) ------------------------------

  if (client.scopes.has("tasks:write")) server.registerTool(
    "link_area",
    {
      title: "Link Entity to Area",
      description:
        "Link an existing task, goal, project, note, resource, or contact to an area. Entities can belong to multiple areas. Use this to add an area link after creation.",
      inputSchema: {
        entity: areaEntity.describe("The kind of entity being linked."),
        id: entityIdField.describe("The entity's id."),
        area_id: entityIdField,
      },
    },
    async ({ entity, id, area_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await areaLinkers[entity].linkArea(id, area_id)),
      ),
  );

  if (client.scopes.has("tasks:write") && client.canUnlink) server.registerTool(
    "unlink_area",
    {
      title: "Unlink Entity from Area",
      description:
        "Remove the link between an existing task, goal, project, note, resource, or contact and an area.",
      inputSchema: {
        entity: areaEntity.describe("The kind of entity being unlinked."),
        id: entityIdField.describe("The entity's id."),
        area_id: entityIdField,
      },
    },
    async ({ entity, id, area_id }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(await areaLinkers[entity].unlinkArea(id, area_id)),
      ),
  );

  // ---- ARCHIVE / RESTORE (per entity) -------------------------------------

  if (client.scopes.has("archive:write")) server.registerTool(
    "archive_entity",
    {
      title: "Archive Entity",
      description:
        "Archive a goal, project, task, note, resource, topic, or contact (move it to long-term storage). For areas use archive_area instead.",
      inputSchema: {
        entity: archiveEntity.describe("The kind of entity to archive."),
        id: entityIdField,
      },
      annotations: { idempotentHint: true },
    },
    async ({ entity, id }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await archivers[entity].archive(id))),
  );

  if (client.scopes.has("archive:write")) server.registerTool(
    "restore_entity",
    {
      title: "Restore Entity",
      description:
        "Restore a previously archived goal, project, task, note, resource, topic, or contact. For areas use restore_area instead.",
      inputSchema: {
        entity: archiveEntity.describe("The kind of entity to restore."),
        id: entityIdField,
      },
      annotations: { idempotentHint: true },
    },
    async ({ entity, id }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await archivers[entity].restore(id))),
  );

  // ---- CONTACT ↔ TASK -----------------------------------------------------

  if (client.scopes.has("contacts:write")) server.registerTool(
    "link_contact_to_task",
    {
      title: "Link Contact to Task",
      description:
        "Link a contact to a task, optionally with a role (e.g. 'Owner', 'Reviewer').",
      inputSchema: {
        contact_id: entityIdField,
        task_id: entityIdField,
        role_in_task: z.string().optional(),
      },
    },
    async ({ contact_id, task_id, role_in_task }): Promise<ToolTextResult> =>
      runTool(async () =>
        jsonResult(
          await client.contacts.linkTask(contact_id, task_id, role_in_task),
        ),
      ),
  );

  // ---- REMAINING UPDATE VERBS ---------------------------------------------

  if (client.scopes.has("resources:write")) server.registerTool(
    "update_resource",
    {
      title: "Update Resource",
      description:
        "Update fields on an existing resource (name, url, reason, type, status, topic, favorite).",
      inputSchema: {
        id: entityIdField,
        name: z.string().min(1).max(255).optional(),
        reason: z.string().max(1000).nullable().optional(),
        url: z.string().optional(),
        type: z.string().optional(),
        status: z.string().optional(),
        topic_id: entityIdField.nullable().optional(),
        favorite: z.boolean().optional(),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.resources.update(id, body))),
  );

  if (client.scopes.has("topics:write")) server.registerTool(
    "update_topic",
    {
      title: "Update Topic",
      description:
        "Update fields on an existing topic (name, favorite, linked areas).",
      inputSchema: {
        id: entityIdField,
        name: z.string().min(1).max(255).optional(),
        favorite: z.boolean().optional(),
        area_ids: z.array(z.string()).optional(),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.topics.update(id, body))),
  );

  if (client.scopes.has("contacts:write")) server.registerTool(
    "update_contact",
    {
      title: "Update Contact",
      description:
        "Update fields on an existing contact (name, role, organization, group, channels, follow-up interval, notes).",
      inputSchema: {
        id: entityIdField,
        name: z.string().min(1).max(255).optional(),
        role: z.string().optional(),
        organization: z.string().optional(),
        group: z.string().optional(),
        email: z.string().optional(),
        phone: z.string().optional(),
        follow_up_interval_days: z.number().int().min(0).max(365).optional(),
        favorite: z.boolean().optional(),
        notes: z.string().optional(),
      },
    },
    async ({ id, ...body }): Promise<ToolTextResult> =>
      runTool(async () => jsonResult(await client.contacts.update(id, body))),
  );
}
