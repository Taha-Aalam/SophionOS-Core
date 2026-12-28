import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod/v4";
import type { SophionOSClient } from "../client.js";
import { abandonSchema, finalizeSchema, startSchema, turnSchema } from "../interview.js";
import { buildInterviewTemplate } from "../prompts.js";
import { jsonResult, runTool } from "../utils.js";

const session = { session_id: z.uuid() };

export function registerInterviewTools(server: McpServer, client: SophionOSClient) {
  server.registerTool("interview_start", {
    description: "Start or resume only after consent to save private answers. Request guidance if not using an MCP prompt.",
    inputSchema: startSchema.extend({ include_guidance: z.boolean().optional() }),
  }, ({ kind, include_guidance }) => runTool(async () => {
    const { id, ...state } = await client.interviews.start({ kind });
    return jsonResult({ session_id: id, ...state, guidance: include_guidance ? buildInterviewTemplate(kind) : undefined });
  }));

  server.registerTool("interview_submit_turn", {
    description: "Save one answer or explicit skip using the last acknowledged turn count.",
    inputSchema: turnSchema.extend(session),
  }, ({ session_id, ...turn }) => runTool(async () => jsonResult(await client.interviews.submitTurn(session_id, turn))));

  server.registerTool("interview_finalize", {
    description: "Save a confirmed report and close the session. Entity creation requires separate approval.",
    inputSchema: finalizeSchema.extend(session),
  }, ({ session_id, ...report }) => runTool(async () => jsonResult(await client.interviews.finalize(session_id, report))));

  server.registerTool("interview_abandon", {
    description: "End an active session only after explicit confirmation. Pausing requires no call.",
    inputSchema: abandonSchema.extend(session),
  }, ({ session_id, ...body }) => runTool(async () => jsonResult(await client.interviews.abandon(session_id, body))));
}
