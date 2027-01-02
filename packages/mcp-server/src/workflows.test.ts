import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { generateApiKey } from "@/lib/api/api-key-service";
import { createAdminClient } from "@/lib/supabase/admin";
import { SophionOSClient } from "./client.js";
import { DIMENSIONS } from "./interview.js";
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
    const { key, record } = await generateApiKey(user_id, { name, clientName: name, accessMode, scopes: ["interview:write"] });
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

    const scope = { task_id: id };
    const key = () => ({ idempotency_key: crypto.randomUUID() });
    const checkpoint = { ...scope, ...key(), completed: "Compared offers", next_step: "Check taxes", verification: "Two quotes" };
    const handoff = await a("create_handoff", checkpoint);
    expect(handoff.url).toBe("http://localhost/notes/" + handoff.id);
    expect(await b("get_note", { id: handoff.id })).toMatchObject({
      linkedTaskIds: [id], linkedProjectIds: [project.id], content: expect.stringContaining("Check taxes"),
    });
    expect((await a("create_handoff", checkpoint)).id).toBe(handoff.id);
    await a("create_handoff", { ...checkpoint, completed: "Changed" }, "409");
    await a("create_handoff", { ...checkpoint, ...key(), task_id: fixed.id, project_id: project.id }, "409");
    const choice = { ...scope, title: "Currency", decision: "EUR", rationale: "Customer request" };
    const pending = await a("record_decision", { ...choice, ...key(), state: "pending" });
    expect((await b("get_pending_decisions", scope)).decisions).toMatchObject([{ id: pending.id }]);
    const accepted = await b("record_decision", { ...choice, ...key(), state: "accepted", supersedes_id: pending.id });
    await a("record_decision", { ...choice, ...key(), state: "accepted", supersedes_id: pending.id }, "409");
    expect((await b("get_pending_decisions", scope)).decisions).toEqual([]);
    const resumed = await reader.call("resume_task", scope);
    expect(resumed).toMatchObject({
      task: { id }, handoff: { id: handoff.id, actor: "Planner", content: expect.stringContaining("Two quotes") },
      decisions: [{ id: accepted.id, actor: "Reviewer" }],
    });
    expect((await b("get_note", { id: pending.id })).content).toContain("EUR");
    expect((await b("get_project_context", { project_id: project.id })).decisions).toMatchObject([{ id: accepted.id }]);

    const plan = { project_id: project.id };
    const save = (kind: string, fields = {}, failure?: string) => a("save_work_note",
      { ...key(), kind, title: kind, content: "Summary", ...fields }, failure);
    const memory = await save("project_memory", plan);
    await save("project_memory", plan, "409");
    const revision = { ...plan, expected_updated_at: memory.updated_at, content: "Deliver by Friday" };
    expect((await save("project_memory", revision)).id).toBe(memory.id);
    await save("project_memory", revision, "409");
    const brief = await save("task_brief", { ...scope, content: "Done when customer confirms" });
    const projectChoice = await b("record_decision", { ...plan, ...key(), title: "Locale", decision: "English",
      rationale: "Shared language", state: "accepted" });
    const blocker = await save("blocker", scope);
    const experiment = await save("experiment", { ...scope, content: "Discount failed" });
    await save("lesson", scope);
    await save("journal", scope);
    await a("update_task", { id, due_date: monday });
    const evidence = await a("record_task_work", { ...work, ...key(), body: "Tax calculation" });
    const delta = await b("get_changes_since", { handoff_id: handoff.id });
    expect(delta.work).toMatchObject([{ action: "result", note_id: evidence.note_id, api_key_id: first.keyId }]);
    expect(delta.linked_notes.map(n => n.id)).toContain(evidence.note_id);
    expect(delta.revisions).toMatchObject([{ actor: "Planner", after: { due_date: monday } }]);
    expect(delta.notes.map(n => n.id)).toContain(experiment.id);
    expect(delta.notes.map(n => n.id)).not.toContain(handoff.id);
    await b("get_changes_since", { ...scope }, "400");
    expect((await b("get_pending_decisions", plan)).open).toMatchObject([{ id: blocker.id }]);
    await save("resolution", { ...scope, resolves_id: blocker.id });
    expect((await b("get_pending_decisions")).open).toEqual([]);
    const current = await b("resume_task", scope);
    expect(current).toMatchObject({ memory: { id: memory.id, content: expect.stringContaining("Friday") },
      brief: { id: brief.id }, decisions: [{ id: projectChoice.id }, { id: accepted.id }], recording_mode: "assisted" });
    expect(current.changes.revisions).toEqual(delta.revisions);
    expect(current.changes.notes.map(n => n.id)).toContain(experiment.id);
    expect(current.changes.linked_notes.map(n => n.id)).toContain(evidence.note_id);
    const latest = await limited.call("create_handoff", { ...checkpoint, ...key(), next_step: "Get approval" });
    await a("update_note", { id: handoff.id, content: "Old copy" });
    expect((await b("resume_task", scope)).handoff.id).toBe(latest.id);
    await expect(reader.api.workspace.save({ ...checkpoint, kind: "handoff" })).rejects.toMatchObject({ status: 403 });
    await save("task_brief", { task_id: crypto.randomUUID() }, "404");

    const review = await save("review_request", scope);
    const delegation = await save("delegation", { ...scope, assigned_to: "Reviewer" });
    await save("review", { ...scope, resolves_id: review.id });
    expect((await b("get_pending_decisions", scope)).open).toMatchObject([{ id: delegation.id, assigned_to: "Reviewer" }]);
    await save("resolution", { ...scope, resolves_id: delegation.id });
    const playbook = await save("playbook", plan);
    await save("preferences", { recording_mode: "manual" });
    await save("preferences", { area_id: area.id, recording_mode: "assisted" });
    await save("preferences", { ...plan, recording_mode: "automatic" });
    await save("preferences", { ...scope, recording_mode: "manual" });
    expect((await b("get_working_preferences", scope)).preferences).toHaveLength(4);
    expect((await b("get_working_preferences")).recording_mode).toBe("manual");
    expect((await b("get_working_preferences", plan)).recording_mode).toBe("automatic");
    expect((await b("resume_task", scope)).recording_mode).toBe("manual");
    expect((await b("get_project_context", plan)).playbooks).toMatchObject([{ id: playbook.id }]);
    const weekly = await b("get_changes_since", { ...plan, since: handoff.created_at, until: latest.created_at });
    expect(weekly.tasks).toMatchObject([{ id }]);
    expect(weekly.notes.map(n => n.id)).not.toContain(latest.id);
    await save("progress_report", { ...plan, content: "Quotes compared" });
    // Simulate a client warning mid-step. A different, read-only assistant resumes.
    const interrupted = { task_id: fixed.id, ...key(), trigger: "context_limit", completed: "Compared offers",
      in_progress: "Editing quote.md", decisions: "Choose EUR", failed_attempts: "Discount declined",
      next_step: "Check the tax calculation" };
    const auto = await limited.call("create_handoff", interrupted);
    const recovery = await reader.call("resume_task", { task_id: fixed.id });
    expect(recovery.handoff).toMatchObject({ id: auto.id, trigger: "context_limit" });
    expect(recovery.verify_first).toMatch(/verify.*files.*state.*before/i);
    for (const phrase of ["Auto-saved due to context limit", interrupted.completed, interrupted.in_progress,
      interrupted.decisions, interrupted.failed_attempts, interrupted.next_step]) {
      expect(recovery.handoff.content).toContain(phrase);
    }
    expect((await limited.call("create_handoff", interrupted)).id).toBe(auto.id);
    expect(current.verify_first).toBeUndefined();
    const step = { ...scope, title: "Quote progress", content: "Edited quote.md. Next check tax." };
    const firstStep = await save("checkpoint", step);
    const nextStep = { ...step, expected_updated_at: firstStep.updated_at, content: "Tax verified. Next confirm amount." };
    const secondStep = await save("checkpoint", nextStep);
    expect(secondStep.id).toBe(firstStep.id);
    await save("checkpoint", nextStep, "409");
    const ongoing = await b("resume_task", scope);
    expect(ongoing.handoff.id).toBe(latest.id);
    expect(ongoing.checkpoint).toMatchObject({ id: firstStep.id, content: expect.stringContaining(nextStep.content) });
    expect(ongoing.verify_first).toContain("before acting");
    await save("checkpoint", plan, "400");
    for (const trigger of ["compaction", "credit_exhaustion"]) {
      await a("create_handoff", { ...interrupted, ...key(), trigger });
      expect((await b("resume_task", { task_id: fixed.id })).handoff.trigger).toBe(trigger);
    }
    const final = await a("create_handoff", { ...checkpoint, ...key() });
    const afterStop = await b("resume_task", scope);
    expect(afterStop.handoff.id).toBe(final.id);
    expect(afterStop.checkpoint).toBeUndefined();
    expect(afterStop.checkpoint_updated_at).toBe(secondStep.updated_at);
    expect(afterStop.verify_first).toBeUndefined();
    const secondProject = await a("create_project", { name: "Separate" });
    await a("link_project", { entity: "task", id, project_id: secondProject.id });
    await b("resume_task", scope, "400");
    await a("create_handoff", { ...checkpoint, ...key() }, "409");
    const otherScope = { ...scope, project_id: secondProject.id };
    const separate = await b("create_handoff", { ...checkpoint, ...otherScope, ...key() });
    expect((await b("resume_task", { ...scope, ...plan })).handoff.id).toBe(final.id);
    const separateResume = await b("resume_task", otherScope);
    expect(separateResume.handoff.id).toBe(separate.id);
    expect(separateResume.context.notes.map(n => n.id)).not.toContain(latest.id);
    expect(separateResume.decisions).toEqual([]);
    await save("task_brief", { ...otherScope, content: "Separate brief" });
    expect((await b("resume_task", { ...scope, ...plan })).brief.id).toBe(brief.id);
    await a("unlink_task", { entity: "note", id: separate.id, task_id: id });
    expect((await b("resume_task", otherScope)).handoff).toBeUndefined();
    await a("interview_start", { kind: "consultation" }, "INTERVIEW_REQUIRED");
    const { session_id } = await a("interview_start", { kind: "interview" });
    const answer = { session_id, dimension: DIMENSIONS[0], q: "What matters?", a: "Time", expected_turn_count: 0 };
    await a("interview_submit_turn", answer);
    const resume = await b("interview_start", { kind: "interview" });
    expect(resume).toMatchObject({ session_id, resumed: true, turn_count: 1, turns: [{ a: "Time" }] });
    for (const [index, dimension] of DIMENSIONS.entries()) {
      if (index) await b("interview_submit_turn", { ...answer, expected_turn_count: index, dimension, a: null });
    }
    const interviewReport = { final_report: "Two mornings", self_check: {
      dimensions_covered: [DIMENSIONS[0]], dimensions_skipped: DIMENSIONS.slice(1),
      key_contradictions_probed: 0, user_hesitations_explored: 0, open_risks: [], recommended_focus_areas: [],
    } };
    await b("interview_finalize", { session_id, expected_turn_count: 8, ...interviewReport });
    const consultation = await a("interview_start", { kind: "consultation" });
    expect(consultation.interview_context).toMatchObject(interviewReport);
    expect(consultation.interview_context).not.toHaveProperty("turns");
    await a("interview_abandon", { session_id: consultation.session_id, expected_turn_count: 0, confirmed: true });

    const outsider = "user_" + crypto.randomUUID();
    try {
      const other = await db.from("interview_sessions").insert({ user_id: outsider, kind: "interview" }).select("id").single().throwOnError();
      await a("interview_submit_turn", { ...answer, session_id: other.data.id }, "404");
      const foreign = await db.from("tasks").insert({ user_id: outsider, name: "Private" }).select("id").single().throwOnError();
      await a("create_handoff", { ...checkpoint, ...key(), task_id: foreign.data.id }, "404");
      await b("resume_task", { task_id: foreign.data.id }, "404");
      await expect(first.api.workspace.save({ ...checkpoint, ...key(), kind: "handoff", actor: "Someone else" }))
        .rejects.toMatchObject({ status: 400 });
      await db.from("api_keys").update({ scopes: [] }).eq("id", first.keyId).throwOnError();
      await a("interview_start", { kind: "consultation" }, "SCOPE_DENIED");
    } finally {
      await db.from("interview_sessions").delete().eq("user_id", outsider).throwOnError();
      await db.from("tasks").delete().eq("user_id", outsider).throwOnError();
    }
  } finally {
    await Promise.all(clients.map(c => c.close()));
    await db.from("audit_events").delete().eq("clerk_user_id", user_id).throwOnError();
    for (const table of ["interview_sessions", "notes", "resources", "tasks", "projects", "contacts", "topics", "areas", "api_keys", "user_settings", "subscriptions"]) {
      await db.from(table).delete().eq("user_id", user_id).throwOnError();
    }
  }
}, 90_000);
