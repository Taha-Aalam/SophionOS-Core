import { db, q } from "./db.mjs";
const notes =
  " from notes where user_id='u1' and not is_archived and metadata->'workspace' is not null and ";
const prefs = " from user_settings where key='preferences'";
async function bench(sql) {
  const t = [];
  for (let i = 0; i < 12; i++) {
    const [
      {
        "QUERY PLAN": [plan],
      },
    ] = await q("explain(analyze,buffers,format json) " + sql);
    if (i) t.push(plan["Execution Time"]);
    if (i === 0)
      console.log(
        sql,
        plan.Plan["Shared Hit Blocks"],
        plan.Plan["Actual Rows"],
        plan.Plan["Node Type"],
        plan.Plan["Index Name"],
      );
  }
  console.log(t.sort((a, b) => a - b)[5]);
}
await q("begin");
await q(
  "create temp table n as select user_id,metadata,is_archived,id,created_at from notes; create temp table s as select user_id,key,value from user_settings",
);
await q(
  "alter table n add column kind text generated always as (metadata->'workspace'->>'kind') stored; alter table s add column tz jsonb generated always as (value->'timezone') stored; create index n_work on n(user_id,created_at desc,id) where not is_archived and metadata->'workspace' is not null; analyze n; analyze s",
);
for (const expr of ["metadata->'workspace'->>'kind'", "kind"])
  await bench(
    "select id" +
      notes.replace("from notes", "from n") +
      expr +
      "='decision' order by created_at desc,id limit 100",
  );
for (const expr of ["value->'timezone'", "tz"])
  await bench("select user_id," + expr + prefs.replace("user_settings", "s"));
console.log(
  await q("select avg(pg_column_size(kind)) from n where kind is not null"),
  await q("select avg(pg_column_size(tz)) from s where tz is not null"),
);
await q("rollback");
await db.end();
