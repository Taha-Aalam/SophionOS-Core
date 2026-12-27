import { db, q } from "./db.mjs";
import fs from "node:fs";
const queries = {
  settings:
    "insert into user_settings(user_id,key) select 'new'||i,'preferences' from generate_series(1,500)i",
  subscriptions:
    "insert into subscriptions(user_id) select 'new'||i from generate_series(1,500)i",
  keys: "insert into api_keys(user_id,name,key_hash) select 'new'||i,'example',repeat(md5('new'||i),2) from generate_series(1,500)i",
};
await q("begin");
for (const after of [false, true]) {
  if (after)
    await q(
      fs.readFileSync(
        "supabase/migrations/20261228000001_drop_duplicate_lookup_indexes.sql",
        "utf8",
      ),
    );
  for (const [k, sql] of Object.entries(queries)) {
    const results = [];
    for (let i = 0; i < 10; i++) {
      await q("savepoint sample");
      const [row] = await q("explain(analyze,buffers,wal,format json) " + sql);
      const p = row["QUERY PLAN"][0];
      await q("rollback to sample");
      if (i)
        results.push([
          p["Execution Time"],
          p.Plan["WAL Bytes"],
          p.Plan["Shared Hit Blocks"],
        ]);
    }
    console.log(
      k,
      after,
      results[0].map(
        (_, i) => results.map((r) => r[i]).sort((a, b) => a - b)[4],
      ),
    );
  }
  await q("analyze");
}
await q("rollback");
await db.end();
