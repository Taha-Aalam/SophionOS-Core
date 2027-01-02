import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it, vi } from "vitest";
import { authenticate } from "./auth.js";
import { SophionOSClient } from "./client.js";
import { createServer } from "./server.js";

it("delivers one skill at initialization and by resource with valid tool signatures", async () => {
  const api = new SophionOSClient({
    baseUrl: "https://example.test",
    apiKey: "sop_test",
    fetchImpl: async () => {
      throw new Error("Skill discovery must work offline");
    },
  });
  api.scopes = new Set(["tasks:write", "projects:write", "areas:write", "goals:write", "contacts:write", "topics:write", "resources:write", "notes:write"]);
  const server = createServer(api);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "skill-test", version: "1" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const { version } = await import("../package.json");
    expect(client.getServerVersion()?.version).toBe(version);
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toBeTruthy();
    const uri = "sophionos://skills/sophionos/SKILL.md";
    const { resources } = await client.listResources();
    expect(resources).toContainEqual(expect.objectContaining({ uri, mimeType: "text/markdown" }));
    const { contents } = await client.readResource({ uri });
    expect(contents).toMatchObject([{ uri, text: expect.stringContaining(instructions) }]);

    const { tools } = await client.listTools();
    for (const name of ["create_contact", "create_topic"]) {
      expect(tools.find(t => t.name === name)?.inputSchema.required).toEqual(["name"]);
    }
    const calls = [...instructions.matchAll(/`([a-z_]+)\(([^)]*)\)`/g)];
    expect(calls.length).toBeGreaterThan(0);
    for (const [example, name, args] of calls) {
      const tool = tools.find(t => t.name === name);
      expect.assert(tool, example);
      const fields = args ? args.split(", ").map(arg => arg.split("=")[0]) : [];
      expect(Object.keys(tool.inputSchema.properties ?? {}), example)
        .toEqual(expect.arrayContaining(fields));
      expect(fields, example).toEqual(expect.arrayContaining(tool.inputSchema.required ?? []));
    }
  } finally {
    await client.close();
  }
});

it.each(["read_only", "write_limited", "write_enabled"])("advertises usable actions for %s", async mode => {
  const { scopesForAccessMode } = await import("../../../src/lib/api/api-scopes.js");
  const api = new SophionOSClient({
    baseUrl: "https://example.test", apiKey: "sop_test",
    fetchImpl: async (url, init) => {
      expect(String(url)).toBe("https://example.test/api/v1/tasks/task1");
      expect(init?.method).toBe("PATCH");
      expect(JSON.parse(String(init?.body))).toEqual({ is_completed: true });
      return Response.json({ data: { id: "task1", is_completed: true } });
    },
  });
  api.scopes = new Set(scopesForAccessMode(mode));
  api.canUnlink = mode === "write_enabled";
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(api).connect(b);
  const client = new Client({ name: "access-test", version: "1" });
  await client.connect(a);
  try {
    const { tools } = await client.listTools();
    const names = tools.map(t => t.name);
    expect(names.some(n => n.startsWith("interview_"))).toBe(false);
    expect(client.getServerCapabilities()?.prompts).toBeUndefined();
    if (mode === "write_limited") {
      const work = tools.find(t => t.name === "record_task_work");
      expect(work?.inputSchema.properties?.action).toMatchObject({ const: "result" });
    }
    expect(names.filter(name => /^(bulk_|delete_)/.test(name))).toEqual([]);
    expect(names.includes("create_project")).toBe(mode === "write_enabled");
    expect(names.includes("unlink_area")).toBe(mode === "write_enabled");
    expect(names).toHaveLength(mode === "read_only" ? 30 : mode === "write_limited" ? 47 : 71);
    expect(names).toContain("resume_task");
    for (const name of ["create_handoff", "record_decision", "save_work_note"]) {
      expect(names.includes(name)).toBe(mode !== "read_only");
    }
    if (mode === "read_only") {
      expect(names.every(name => /^(list_|get_|resume_task|search|knowledge_search)/.test(name))).toBe(true);
    } else {
      const result = await client.callTool({ name: "complete_task", arguments: { ids: ["task1"] } });
      expect(result.content).toMatchObject([{ text: expect.stringContaining("task1") }]);
      expect(result.isError).toBeFalsy();
    }
  } finally {
    await client.close();
  }
});

it.each([
  ["AI_ACCESS_DISABLED", /AI_ACCESS_DISABLED/],
  ["TIER_REQUIRED", /Pro subscription/],
])("reports the startup denial for %s", async (code, expected) => {
  vi.stubGlobal("fetch", async () => Response.json({ error: { code, message: "Access denied" } }, { status: 403 }));
  try {
    await expect(authenticate({ baseUrl: "https://example.test", apiKey: "sop_test" }))
      .rejects.toThrow(expected);
  } finally {
    vi.unstubAllGlobals();
  }
});
