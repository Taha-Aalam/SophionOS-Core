// Run with node --expose-gc benchmark.mjs on both revisions.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { once } from "node:events";
import { handle, nodeAdaptor } from "./src/server.mjs";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

let payload;
const upstream = http.createServer((_, res) => {
  res.setHeader("content-type", "application/json");
  res.end(payload);
});
const config = { postgrestOrigin: await listen(upstream), publicPrefix: "/rest/v1", jwtSecret: randomBytes(32) };
const gateway = nodeAdaptor(request => handle(request, { config }));
const url = (await listen(gateway)) + "/rest/v1/notes";

function read() {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let offset = 0;
      res.on("data", chunk => {
        assert.ok(chunk.equals(payload.subarray(offset, offset + chunk.length)));
        offset += chunk.length;
      });
      res.on("end", () => {
        assert.equal(res.statusCode, 200);
        assert.equal(offset, payload.length);
        resolve();
      });
      res.on("error", reject);
    }).on("error", reject);
  });
}

// Count bytes materialized by the gateway via arrayBuffer(), separately from
// timing. The upstream and test client use node:http and never call fetch.
const original = Response.prototype.arrayBuffer;
try {
  for (const [rows, width, concurrency] of [[50, 256, 1], [1000, 2048, 1], [1000, 2048, 8], [1000, 16384, 4]]) {
    payload = Buffer.from(JSON.stringify(Array.from({ length: rows }, (_, id) => ({
      id, name: "Project " + id, content: "a".repeat(width),
    }))));
    const batch = () => Promise.all(Array.from({ length: concurrency }, read));
    let materialized = 0;
    Response.prototype.arrayBuffer = async function () {
      const bytes = await original.call(this);
      materialized += bytes.byteLength;
      return bytes;
    };
    await batch();
    Response.prototype.arrayBuffer = original;
    const times = [];
    for (let i = 0; i < 11; i++) {
      global.gc?.();
      const start = performance.now();
      await batch();
      if (i >= 2) times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    console.log({ rows, width, concurrency, materialized, medianMs: times[4], maxMs: times[8] });
  }
} finally {
  Response.prototype.arrayBuffer = original;
  gateway.close();
  upstream.close();
}
