import { q, db } from "./db.mjs";
await q("begin");
for (const [tbl, extra] of [
  ["notes", "content"],
  ["resources", "url"],
]) {
  const read =
    "select id from " +
    tbl +
    " where user_id='u1' and not is_archived and (name ilike '%esear%' or " +
    extra +
    " ilike '%esear%'" +
    (tbl === "resources" ? " or reason ilike '%esear%'" : "") +
    ") order by updated_at desc limit 20";
  const ins =
    "insert into " +
    tbl +
    " (user_id,name," +
    extra +
    ") select 'bench'||i,'Article '||i,'Example://research/'||i from generate_series(1,100)i";
  for (const after of [false, true]) {
    if (after) await q("drop index idx_" + tbl + "_search");
    const [r] = await q("explain(analyze,buffers,format json) " + read);
    console.log(
      tbl,
      after,
      JSON.stringify(r["QUERY PLAN"][0]).match(/"Index Name":"[^"]+"/g),
    );
    const results = [];
    for (let i = 0; i < 8; i++) {
      await q("savepoint trial;set local session_replication_role=replica");
      const [w] = await q("explain(analyze,buffers,wal,format json) " + ins);
      const p = w["QUERY PLAN"][0];
      await q("rollback to trial");
      if (i) results.push([p["Execution Time"], p.Plan["WAL Bytes"]]);
    }
    console.log(
      results[0].map(
        (_, i) => results.map((r) => r[i]).sort((a, b) => a - b)[3],
      ),
    );
  }
}
await q("rollback");
await db.end();
