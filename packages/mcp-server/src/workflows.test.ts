import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { generateApiKey } from "@/lib/api/api-key-service";
import { createAdminClient } from "@/lib/supabase/admin";
import { SophionOSClient } from "./client.js";
import { createServer } from "./server.js";

// Opt in only on an isolated, migrated local Supabase stack. Use the real
// auth, route handlers and PostgREST, without starting the Next dev server.
it.skipIf(process.env.SOPHIONOS_LOCAL_MCP_TEST !== "1")("shares confirmed outcomes between agents", async () => {
  expect(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname).toBe("127.0.0.1");
  const db = createAdminClient();
  const user_id = "user_" + crypto.randomUUID();
  const routes = import.meta.glob("../../../src/app/api/v1/**/route.ts");
  const clients: Client[] = [];
  let requests = 0;
  async function connect(name: string, accessMode: "write_enabled" | "write_limited" | "read_only" = "write_enabled") {
    const { key, record } = await generateApiKey(user_id, { name, clientName: name, accessMode });
    const api = new SophionOSClient({
      baseUrl: "http://localhost", apiKey: key,
      fetchImpl: async (url, init) => {
        requests++;
        const request = new NextRequest(String(url), init);
        const path = request.nextUrl.pathname;
        const id = path.split("/")[4];
        const template = id && /^[0-9a-f-]{36}$/.test(id) ? path.replace(id, "[id]") : path;
        const route = await routes["../../../src/app" + template + "/route.ts"]();
        return route[request.method](request, { params: Promise.resolve({ id }) });
      },
    });
    const health = await api.user.health();
    api.scopes = new Set(health.scopes);
    api.canUnlink = health.canUnlink === true;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer(api).connect(b);
    const client = new Client({ name, version: "1" });
    clients.push(client);
    await client.connect(a);
    async function call(tool: string, args = {}, failure?: string) {
      const start = requests;
      const result = await client.callTool({ name: tool, arguments: args });
      const text = result.content[0].text;
      if (failure) {
        expect(result.isError, text).toBe(true);
        expect(text).toContain(failure);
        return;
      }
      expect(result.isError, tool + " " + text).toBeFalsy();
      expect(requests - start, tool).toBe(1);
      return JSON.parse(text);
    }
    return { call, api, keyId: record.id };
  }

  try {
    await db.from("subscriptions").insert({ user_id, tier: "pro", status: "active" }).throwOnError();
    await db.from("user_settings").insert({ user_id, key: "ai_access",
      value: { ai_access_enabled: true, ai_write_access_enabled: true } }).throwOnError();
    await db.from("user_settings").insert({ user_id, key: "preferences",
      value: { timezone: "Asia/Kolkata" } }).throwOnError();
    const first = await connect("Planner");
    const a = first.call;
    const task = await a("create_task", { name: "Quote" });
    const project = await a("create_project", { name: "Launch" });
    const note = await a("create_note", { name: "Research", content: "A useful fact" });
    const resource = await a("save_resource", { name: "Rates", url: "https://example.org", reason: "Verify costs" });
    expect((await a("get_inbox")).counts).toEqual({ tasks: 1, projects: 1, notes: 1, resources: 1, total: 4 });
    const area = await a("create_area", { name: "Work" });
    const id = task.id;
    const monday = "2099-01-05", tuesday = "2099-01-06";
    await a("update_task", { id, due_date: monday });
    await a("link_area", { entity: "task", id, area_id: area.id });
    await a("update_task", { id, due_date: tuesday });
    await a("update_task", { id, is_focused: true });
    const second = await connect("Reviewer");
    const b = second.call;
    expect((await b("list_tasks", { name: "quot" })).data).toMatchObject([{ id, status: "todo" }]);
    const context = () => b("get_entity", { entity: "task", id, context: true });
    expect((await context()).context.history[0]).toMatchObject({
      before: { due_date: monday }, after: { due_date: tuesday }, api_key_id: first.keyId,
    });
    await a("link_area", { entity: "project", id: project.id, area_id: area.id });
    await a("update_project", { id: project.id, start_date: monday, due_date: tuesday });
    expect((await a("update_project", { id: project.id, due_date: "2099-01-07" })).status).toBe("planning");
    await a("link_project", { entity: "task", id, project_id: project.id });
    const fixed = await b("create_task", { name: "Appointment", due_date: tuesday });
    const preview = await b("get_project", { id: project.id, preview_due_date: monday });
    expect(preview.preview.conflicts).toMatchObject([{ id }]);
    expect((await a("get_entity", { entity: "task", id: fixed.id })).due_date).toBe(tuesday);
    // Removing one link preserves todo. Removing the last returns to Inbox.
    const manual = await a("create_task", { name: "Started", area_ids: [area.id], status: "todo" });
    expect(manual.status).toBe("todo");
    const bound = await a("create_task", { name: "Follow up", area_ids: [area.id], project_ids: [project.id] });
    expect((await a("update_task", { id: bound.id, due_date: tuesday })).status).toBe("todo");
    await a("unlink_area", { entity: "task", id: bound.id, area_id: area.id });
    expect((await b("get_entity", { entity: "task", id: bound.id })).status).toBe("todo");
    await a("unlink_project", { entity: "task", id: bound.id, project_id: project.id });
    expect(await b("get_entity", { entity: "task", id: bound.id })).toMatchObject({
      status: "inbox", linkedProjectIds: [], linkedAreaIds: [],
    });
    expect((await a("update_project", { id: project.id, due_date: null })).status).toBe("inbox");
    const contact = await a("create_contact", { name: "Mira", task_ids: [id] });
    await a("create_contact", { name: "Mira", organization: "Studio" });
    expect((await b("list_contacts", { name: "mir" })).pagination.total).toBe(2);
    const person = () => b("get_entity", { entity: "contact", id: contact.id, context: true });
    expect((await person()).context.commitments).toMatchObject([{ id }]);
    await a("link_task", { entity: "note", id: note.id, task_id: id });
    await a("link_task", { entity: "resource", id: resource.id, task_id: id });
    expect((await context()).context).toMatchObject({
      notes: [{ id: note.id }], resources: [{ reason: "Verify costs" }], contacts: [{ name: "Mira" }],
    });
    const topic = await a("create_topic", { name: "Pricing" });
    await a("update_note", { id: note.id, topic_id: topic.id });
    const source = await a("create_note", { name: "Terms", content: "Allow 37 days", topic_id: topic.id });
    expect((await b("knowledge_search", { q: "37 days" })).notes).toMatchObject([{ id: source.id, excerpt: "Allow 37 days" }]);
    expect((await b("get_related_notes", { note_id: note.id, expand: true })).related).toMatchObject([{ id: source.id }]);
    const projectNote = await a("create_note", { name: "Field Notes", content: "One", project_id: project.id });
    const projectSource = await a("create_note", { name: "Plan", content: "Two", project_ids: [project.id] });
    expect((await b("get_related_notes", { note_id: projectNote.id, expand: true })).related)
      .toMatchObject([{ id: projectSource.id }]);
    expect((await a("update_note", { id: note.id, topic_id: null })).status).toBe("to_review");
    await a("update_resource", { id: resource.id, topic_id: topic.id });
    expect((await a("update_resource", { id: resource.id, topic_id: null })).status).toBe("to_review");
    expect((await b("knowledge_search", { q: "Verify costs" })).resources).toMatchObject([{ id: resource.id }]);
    const page = async (page: number) => (await b("list_notes", { page, pageSize: 1 })).data[0].id;
    expect(await page(1)).not.toBe(await page(2));
    const goal = await a("create_goal", { name: "Launch on time", term: "short", area_ids: [area.id] });
    await a("link_goal", { id, entity: "task", goal_id: goal.id });
    const today = (await b("get_my_day", { brief: true })).date;
    await a("update_task", { id, due_date: today });
    const day = await b("get_my_day", { brief: true });
    expect(day.timezone).toBe("Asia/Kolkata");
    expect(day.dueToday).toMatchObject([{ id }]);
    expect(day.focused).toEqual([]);
    expect(day.goals).toMatchObject([{ id: goal.id, progress: 0 }]);
    expect(day.inbox).toEqual((await b("get_inbox")).counts);
    const work = { id, idempotency_key: crypto.randomUUID(), action: "result", body: "Market analysis", expected_revision: 0 };
    const saved = await a("record_task_work", work);
    await a("record_task_work", { ...work, body: "Different result" }, "409");
    expect((await b("record_task_work", work)).note_id).toBe(saved.note_id);
    expect((await context()).context.notes).toHaveLength(2);
    const draft = { id, action: "draft", contact_id: contact.id, recipient: "m@example.org",
      body: "Here is the quote", idempotency_key: crypto.randomUUID(), expected_revision: 0 };
    const { work_id } = await a("record_task_work", draft);
    expect((await context()).context.pendingDecisions).toEqual([work_id]);
    const decision = { ...draft, work_id, idempotency_key: crypto.randomUUID(), expected_revision: 1 };
    await b("record_task_work", { ...decision, action: "sent", receipt: "demo" }, "409");
    await b("record_task_work", { ...decision, action: "approve", approved: true, body: "changed" }, "409");
    await b("record_task_work", { ...decision, action: "approve", approved: true, recipient: "other@example.org" }, "409");
    expect((await person()).context.interactions).toHaveLength(0);
    await b("record_task_work", { ...decision, action: "approve", approved: true });
    await a("record_task_work", { ...decision, idempotency_key: crypto.randomUUID() }, "409");
    const sent = { ...decision, action: "sent", receipt: "demo", expected_revision: 2, idempotency_key: crypto.randomUUID() };
    await a("record_task_work", sent);
    await a("record_task_work", sent);
    expect((await person()).context.interactions).toHaveLength(1);
    const changed = await a("record_task_work", { ...draft, idempotency_key: crypto.randomUUID() });
    const edit = { ...draft, work_id: changed.work_id, expected_revision: 1 };
    await a("record_task_work", { ...edit, action: "approve", approved: true, idempotency_key: crypto.randomUUID() });
    await a("record_task_work", { ...edit, expected_revision: 2, body: "New quote", idempotency_key: crypto.randomUUID() });
    await a("record_task_work", { ...edit, action: "sent", expected_revision: 3, body: "New quote",
      receipt: "demo", idempotency_key: crypto.randomUUID() }, "409");
    await a("record_task_work", { ...edit, action: "reject", expected_revision: 3, body: "New quote",
      idempotency_key: crypto.randomUUID() });
    expect((await person()).context.interactions).toHaveLength(1);
    const report = await a("get_dashboard_activity", { confirmed: true, agent: second.keyId });
    expect(report.events.map((e: {entity_id: string}) => e.entity_id)).toEqual([id, fixed.id]);
    expect(report.events.every((e: {agent: string}) => e.agent === second.keyId)).toBe(true);
    const since = report.events[0].occurred_at;
    expect((await b("get_dashboard_activity", { agent: "me", since })).total).toBe(1);
    expect((await b("get_dashboard_activity", { agent: "me", until: since })).total).toBe(1);
    const reader = await connect("Read", "read_only");
    await expect(reader.api.tasks.update(id, { name: "blocked" })).rejects.toMatchObject({ status: 403 });
    const limited = await connect("Assistant", "write_limited");
    await expect(limited.api.tasks.work(id, { ...draft, id: undefined })).rejects.toMatchObject({ status: 403 });
    const recurring = await limited.call("create_task", { name: "Repeat", area_ids: [area.id],
      due_date: tuesday, is_recurring: true, repeat_every: 1, repeat_cycle: "days" });
    await Promise.all([first.api, limited.api].map(client => client.tasks.update(recurring.id, { is_completed: true })));
    await limited.call("complete_task", { ids: [recurring.id] });
    expect((await b("list_tasks", { name: "Repeat" })).pagination.total).toBe(2);
    await limited.call("update_task", { id: recurring.id, is_completed: false });
    expect((await b("list_tasks", { name: "Repeat" })).pagination.total).toBe(1);
    await limited.call("complete_task", { ids: [recurring.id] });
    expect((await b("list_tasks", { name: "Repeat" })).pagination.total).toBe(2);
    expect((await b("get_dashboard")).stats).toMatchObject({ completedThisWeek: 1 });
  } finally {
    await Promise.all(clients.map(c => c.close()));
    await db.from("audit_events").delete().eq("clerk_user_id", user_id).throwOnError();
    for (const table of ["notes", "resources", "tasks", "projects", "contacts", "topics", "areas", "api_keys", "user_settings", "subscriptions"]) {
      await db.from(table).delete().eq("user_id", user_id).throwOnError();
    }
  }
}, 90_000);
