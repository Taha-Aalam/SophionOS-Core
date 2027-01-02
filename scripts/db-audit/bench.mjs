import fs from "node:fs";

const tokens = Object.fromEntries(
  ["service_role", "authenticated"].map((role) => [
    role,
    process.env["AUDIT_" + role.toUpperCase()],
  ]),
);
export async function call(path, plan = false, role = "service_role", body) {
  if (!tokens[role] || process.env.AUDIT_DISPOSABLE !== "yes")
    throw Error("Use the disposable fixture and local role tokens only");
  const r = await fetch("http://127.0.0.1:55847/" + path, {
    redirect: "error",
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
    headers: {
      authorization: "Bearer " + tokens[role],
      prefer: "return=representation,resolution=merge-duplicates",
      "content-type": "application/json",
      accept: plan
        ? "application/vnd.pgrst.plan+json; options=analyze|buffers"
        : "application/json",
    },
  });
  const data = await r.text();
  if (!r.ok) throw Error(r.status + " " + data.slice(0, 350));
  return { data: JSON.parse(data), bytes: Buffer.byteLength(data) };
}

const project = "46f86faa-6bbf-9ac9-4a7e-459509a20ed0";
const u = "&user_id=eq.u1";
const active = u + "&is_archived=eq.false";
const topic =
  "topics?select=id,user_id,area_id,name,slug,favorite,inactive,is_archived,metadata,created_at,updated_at";
const topics = active + "&order=name&limit=2000";
const task =
  "tasks?select=id,user_id,area_id,project_id,name,description,status,priority,due_date,is_completed,is_focused,is_important,is_urgent,completed_at,previous_status,smart_priority,is_archived,is_recurring,repeat_every,repeat_cycle,recurrence_source_task_id,created_at,updated_at";
const contact =
  "contacts?select=id,user_id,name,slug,role,organization,group,phone,email,linkedin,website,last_interaction_at,follow_up_interval_days,favorite,notes,archive,image_url,metadata,created_at,updated_at";
const order = "&order=created_at.desc&limit=2000";
const byName = u + "&archive=eq.false&order=name,id&limit=2000";
const p = ["goal_projects?select=goal_id", "project_areas?select=area_id"].map(
  (path) => path + "&project_id=eq." + project,
);
const workspace =
  "notes?select=id,name,content,metadata,created_at,updated_at,task_notes(task_id),note_projects(project_id),note_areas(area_id)" +
  active +
  "&metadata->workspace=not.is.null&order=created_at.desc,id&limit=100";
const key =
  "api_keys?select=id,user_id,expires_at,revoked_at,access_mode,client_type,client_name&key_hash=eq." +
  "c4ca4238a0b923820dcc509a6f75849b".repeat(2);
const lookups = [
  key,
  "subscriptions?select=tier,status" + u,
  "user_settings?select=value" + u + "&key=eq.preferences",
];
const cred = "provider_credentials?on_conflict=user_id,provider&select=";
const body = {
  user_id: "u1",
  provider: "openrouter",
  encrypted_secret: "x".repeat(160),
  hint: "xxxx",
  status: "active",
};
const ids = (rows) => "in.(" + rows.map((r) => r.id).join(",") + ")";
function scan(node, log) {
  const n = node["Node Type"];
  let rows = 0;
  if (node["Relation Name"] && /Scan/.test(n) && !/Bitmap Index/.test(n)) {
    rows =
      (node["Actual Rows"] +
        (node["Rows Removed by Filter"] ?? 0) +
        (node["Rows Removed by Index Recheck"] ?? 0)) *
      node["Actual Loops"];
    log.push([node["Relation Name"], n, node["Index Name"], rows]);
  }
  return rows + (node.Plans ?? []).reduce((a, b) => a + scan(b, log), 0);
}
async function run(name, after, plan = false, role = "service_role") {
  const requests = [];
  const get = async (path, b) => {
    const r = await call(path, false, role, b);
    requests.push({ path, b, bytes: r.bytes });
    return r.data;
  };
  const batch = (paths) => Promise.all(paths.map((path) => get(path)));
  const start = performance.now();
  let result;
  if (name === "owner") {
    const data = await get(
      (after ? "tasks?select=id" : task) +
        u +
        "&id=eq.cc5daf26-edcf-4540-ef43-06619d42ee4c",
    );
    result = data[0].id;
    if (!after)
      for (const path of [
        "task_areas?select=task_id,area_id",
        "goal_tasks?select=task_id,goal_id",
        "task_projects?select=task_id,project_id",
      ])
        await get(path + "&task_id=" + ids(data));
  } else if (name === "topics") {
    const rows = await get(
      topic +
        (after
          ? ",notes(count),resources(count),topic_areas(area_id)&notes.is_archived=eq.false&resources.is_archived=eq.false&notes.user_id=eq.u1&resources.user_id=eq.u1"
          : "") +
        topics,
    );
    if (after)
      result = rows.map((t) => [
        t.id,
        t.notes[0].count,
        t.resources[0].count,
        t.topic_areas.map((a) => a.area_id),
      ]);
    else {
      const paths = ["notes", "resources"]
        .map(
          (t) =>
            t + "?select=topic_id&is_archived=eq.false&topic_id=" + ids(rows),
        )
        .concat("topic_areas?select=topic_id,area_id&topic_id=" + ids(rows));
      await batch(paths);
      const [ns, rs, as] = await batch(paths);
      result = rows.map((t) => [
        t.id,
        ...[ns, rs].map(
          (list) => list.filter((r) => r.topic_id === t.id).length,
        ),
        as.filter((r) => r.topic_id === t.id).map((r) => r.area_id),
      ]);
    }
  } else if (name === "project") {
    result = await batch(p);
    if (!after) await batch(p);
  } else if (name === "credentials") {
    result = await get(
      cred +
        (after
          ? "provider,auth_method,hint,label,base_url,model,status,last_validated_at"
          : "*"),
      body,
    );
    result = result.map((r) => [r.provider, r.hint, r.status]);
  } else if (name === "workspace") {
    result = await get(
      after
        ? workspace.replace(",metadata,", ",workspace:metadata->workspace,")
        : workspace,
    );
    result = result.map((r) => [r.id, r.workspace ?? r.metadata.workspace]);
  } else if (name === "lookups") result = await batch(lookups);
  else if (name === "brief") {
    if (after) {
      result = [];
      for (;;) {
        const rows = await get(
          "brief_candidates?select=user_id,prefs,timezone&order=user_id&limit=500" +
            (result.length ? "&user_id=gt." + result.at(-1)[0] : ""),
        );
        if (!rows.length) break;
        result.push(...rows.map((r) => [r.user_id, r.prefs, r.timezone]));
      }
    } else {
      const [n, t] = await batch([
        "user_settings?select=user_id,value&key=eq.notifications&order=user_id",
        "user_settings?select=user_id,value&key=eq.preferences",
      ]);
      const map = new Map(t.map((r) => [r.user_id, r.value.timezone]));
      result = n.map((r) => [r.user_id, r.value, map.get(r.user_id)]);
    }
  } else if (name === "day") {
    const concurrent = after
      ? get(
          "contacts?select=id,name,last_interaction_at,follow_up_interval_days" +
            byName,
        )
      : null;
    const rows = await get(
      after
        ? "tasks?select=id,name,due_date,priority,is_focused,status,project_id" +
            active +
            "&is_completed=eq.false&or=(due_date.lte.2026-12-27,is_focused.eq.true)" +
            order
        : task + active + order,
    );
    let links = after
      ? await get(
          "task_projects?select=task_id,project_id&task_id=" + ids(rows),
        )
      : undefined;
    if (!after)
      [, , links] = await batch(
        [
          "task_areas?select=task_id,area_id",
          "goal_tasks?select=task_id,goal_id",
          "task_projects?select=task_id,project_id",
        ].map((s) => s + "&task_id=" + ids(rows)),
      );
    const people = await (concurrent ?? get(contact + byName));
    if (!after)
      await batch(
        ["areas", "goals", "projects", "tasks"].map(
          (s) =>
            "contact_" +
            s +
            "?select=contact_id," +
            s.slice(0, -1) +
            "_id&contact_id=" +
            ids(people),
        ),
      );
    result = [
      rows
        .filter(
          (t) =>
            !t.is_completed &&
            (t.is_focused || (t.due_date && t.due_date <= "2026-12-27")),
        )
        .map((t) => [
          t.id,
          (t.task_projects ?? links.filter((l) => l.task_id === t.id)).map(
            (l) => l.project_id,
          ),
        ]),
      people.map((c) => [
        c.id,
        c.name,
        c.last_interaction_at,
        c.follow_up_interval_days,
      ]),
    ];
  } else throw Error(name);
  const ms = performance.now() - start;
  const log = [];
  let rows = 0,
    blocks = 0;
  if (plan)
    for (const [index, { path, b }] of requests.entries()) {
      const [{ Plan }] = (await call(path, true, role, b)).data;
      if (process.env.SAVE_PLANS)
        fs.writeFileSync(
          "plans/" + name + "-" + after + "-" + index + ".json",
          JSON.stringify(Plan, null, 2),
        );
      rows += scan(Plan, log);
      blocks += Plan["Shared Hit Blocks"] + Plan["Shared Read Blocks"];
    }
  return {
    result,
    ms,
    rows,
    blocks,
    requests: requests.length,
    bytes: requests.reduce((s, r) => s + r.bytes, 0),
    log,
  };
}
import assert from "node:assert/strict";
for (const name of process.argv.slice(2)) {
  const role =
    name === "topics" || name === "project" || name === "credentials"
      ? "authenticated"
      : "service_role";
  let expected;
  const sample = [[], []];
  for (let i = 0; i < 17; i++)
    for (const v of process.env.STAGE
      ? [Number(process.env.STAGE)]
      : [i % 2, 1 - (i % 2)]) {
      const { result, ms, ...data } = await run(name, v, i === 0, role);
      expected ??= result;
      assert.deepEqual(result, expected);
      if (!i) console.log(name, v, JSON.stringify(data));
      if (i >= 2) sample[v].push(ms);
    }
  console.log(
    name,
    "median",
    sample.map((s) => s.sort((a, b) => a - b)[7]?.toFixed(3)),
  );
}
