import { db, q } from "./db.mjs";
import fs from "node:fs";
import assert from "node:assert/strict";
const migration = fs.readFileSync(
  "supabase/migrations/20261228000004_activity_exists.sql",
  "utf8",
);
function rows(n) {
  return (
    (n["Relation Name"] && /Scan/.test(n["Node Type"])
      ? (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0)) *
        n["Actual Loops"]
      : 0) + (n.Plans ?? []).reduce((s, p) => s + rows(p), 0)
  );
}
await q("begin");
for (const after of [false, true]) {
  if (after) await q(migration);
  for (const [k, expr] of [
    ["area", "md5('area')::uuid"],
    ["topic", "md5('topic1:1')::uuid"],
  ]) {
    const name = "update_" + k + "_inactive_status";
    const [{ prosrc }] = await q(
      "select prosrc from pg_proc where proname='" + name + "'",
    );
    const predicate = prosrc
      .match(
        /select\s+(?:\(|exists)[\s\S]*?(?=\s+into (?:active|activity_count))/i,
      )[0]
      .replaceAll("target_" + k + "_id", expr);
    const [
      {
        "QUERY PLAN": [p],
      },
    ] = await q("explain(analyze,buffers,format json) " + predicate);
    const t = [];
    const id = async () =>
      (await q("select ctid,inactive from " + k + "s where id=" + expr))[0];
    const before = await id();
    for (let i = 0; i < 12; i++) {
      const [
        {
          "QUERY PLAN": [r],
        },
      ] = await q(
        "explain(analyze,buffers,wal,format json) select " +
          name +
          "(" +
          expr +
          ")",
      );
      if (i) t.push(r["Execution Time"]);
    }
    const end = await id();
    console.log(
      k,
      after,
      "predicate rows",
      rows(p.Plan),
      "buffers",
      p.Plan["Shared Hit Blocks"],
      "ms",
      t.sort((a, b) => a - b)[5],
      before,
      end,
    );
    assert.equal(end.inactive, false);
    if (after) assert.equal(before.ctid, end.ctid);
  }
}
await q(
  "update projects set is_archived=true where id=md5('project')::uuid;select update_area_inactive_status(md5('area')::uuid)",
);
assert.equal(
  (await q("select inactive from areas where id=md5('area')::uuid"))[0]
    .inactive,
  true,
);
await q(
  "update projects set is_archived=false where id=md5('project')::uuid;select update_area_inactive_status(md5('area')::uuid)",
);
assert.equal(
  (await q("select inactive from areas where id=md5('area')::uuid"))[0]
    .inactive,
  false,
);
await q("rollback");
await db.end();
