/**
 * MCP server factory. Builds an McpServer, registers every tool group against
 * an authenticated SophionOS client. Kept cheap and side-effect-free so the entry
 * point can construct then connect a transport.
 */

import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SophionOSClient } from "./client.js";
import { registerInterviewPrompts } from "./prompts.js";
import { registerInterviewTools } from "./tools/interviews.js";
import { registerWorkspaceTools } from "./tools/workspace.js";
import { registerCoreTools } from "./tools/core.js";
import { registerKnowledgeTools } from "./tools/knowledge.js";
import { registerLinkTools } from "./tools/links.js";
import { registerParityTools } from "./tools/parity.js";

export const SERVER_NAME = "sophionos";
export const SERVER_VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const skill = readFileSync(new URL("../skills/sophionos/SKILL.md", import.meta.url), "utf8");

export function createServer(client: SophionOSClient): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { instructions: skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim() },
  );

  server.registerResource(
    "sophionos",
    "sophionos://skills/sophionos/SKILL.md",
    { title: "SophionOS assistant skill", mimeType: "text/markdown" },
    (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: skill }] }),
  );

  registerCoreTools(server, client);
  registerWorkspaceTools(server, client);
  registerKnowledgeTools(server, client);
  registerLinkTools(server, client);
  registerParityTools(server, client);

  if (client.scopes.has("interview:write")) {
    registerInterviewPrompts(server);
    registerInterviewTools(server, client);
  }
  return server;
}
