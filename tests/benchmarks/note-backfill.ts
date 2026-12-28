// pnpm exec tsx tests/benchmarks/note-backfill.ts against note-backfill.sql.
// Run this file on each revision with the same loopback PostgREST instance.
import { strict as assert } from "node:assert";
import { createClient } from "@supabase/supabase-js";
import { noteService } from "../../src/lib/services/note.service";

let requests = 0;
let bytes = 0;
let maxURL = 0;
const db = createClient("http://127.0.0.1:56559", "fixture", {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: async (url, init) => {
      const target = String(url).replace("/rest/v1/", "/");
      requests++;
      maxURL = Math.max(maxURL, target.length);
      const headers = new Headers(init?.headers);
      headers.delete("Authorization");
      headers.set("Accept-Profile", "note_bench");
      headers.set("Content-Profile", "note_bench");
      const response = await fetch(target, { ...init, headers });
      const text = response.text.bind(response);
      response.text = async () => {
        const body = await text();
        bytes += Buffer.byteLength(body);
        return body;
      };
      return response;
    },
  },
});

async function run(n: number, every_n: number, fanout: number) {
  const { data: expected } = await db.rpc("seed", { n, every_n, fanout }).throwOnError();
  requests = bytes = maxURL = 0;
  const start = performance.now();
  const fixed = await noteService.backfillStaleStatuses("actor", { supabase: db });
  const result = { requests, bytes, maxURL, ms: performance.now() - start };
  assert.equal(fixed, expected);
  const { data } = await db.from("notes").select("status,expected").throwOnError();
  assert.equal(data.length, n);
  for (const row of data) assert.equal(row.status, row.expected);
  return result;
}

async function main() {
  await run(10, 2, 1);
  for (const [n, every_n, fanout] of [[1, 2, 1], [50, 10, 1], [250, 999, 2], [1000, 1, 16]]) {
    const samples = [];
    for (let i = 0; i < 5; i++) samples.push(await run(n, every_n, fanout));
    samples.sort((a, b) => a.ms - b.ms);
    console.log({ n, every_n, fanout, ...samples[2], samples: samples.map(r => r.ms.toFixed(1)) });
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
