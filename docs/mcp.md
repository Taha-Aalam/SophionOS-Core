# MCP (Model Context Protocol)

## Status: working today

The `packages/mcp-server` package talks to SophionOS over the REST API with an
API key. Discovery reflects the connected key and the user's write settings.
Standard presets expose 25 read-only tools, 39 with limited writes or 63 with
full writes. Reconnect after changes to refresh discovery. Core checks access
again on every request.

The server supplies the [SophionOS assistant skill](../packages/mcp-server/skills/sophionos/SKILL.md)
as MCP instructions at startup and as the Markdown resource
`sophionos://skills/sophionos/SKILL.md`.

Core is permanently free and open source. Core itself has no SophionOS plans or
billing; the tier gate described below is Cloud-oriented code carried in the
self-hosted tree.

## Secure configuration principles

1. Create a dedicated API key with a clear label (e.g. "Cursor laptop" or "Claude Desktop").
2. Prefer short expiry when available.
3. Store the raw key only in the client's secret storage.
4. Revoke immediately if a device is lost or a prompt injection is suspected.
5. Do not share keys across untrusted tools.

## Data flow

```text
AI client (MCP host)
   → MCP server (packages/mcp-server)
      → HTTPS REST /api/v1 (Bearer sop_…)
         → SophionOS server auth + tier check + rate limit
            → Your database rows
```

SophionOS does not control what the AI client or model provider retains.

## Concrete limits today

- **Scopes**: keys use one of three access-mode presets — `read_only`,
  `write_limited`, `write_enabled` (`src/lib/api/api-scopes.ts`). The per-key
  `scopes` column is not enforced; authorization uses the mode preset, and
  unmapped routes fail closed with 403 `SCOPE_DENIED`
  (`src/lib/api/authorize-scope.ts`). Treat a key as broad access within its
  mode, not as a per-tool allowlist.
- **Permanent deletion** is dashboard-only. A write-enabled key can use
  `archive_entity` or `archive_area` for reversible hiding.
- **Bulk writes** require `bulk:write`, which no standard preset grants.
  `complete_task` accepts one ID with task write access and uses the
  single-task endpoint. Recurring tasks keep their existing schedule.
- **Tier gate**: the startup probe `GET /api/v1/mcp/health` calls
  `requirePaidTier`; a key without an active `pro`/`lifetime`/`max` row gets
  403 `TIER_REQUIRED` and the server refuses to start. See
  `docs/known-limitations.md` before self-hosting.
- **Key handling**: keys are SHA-256 hashed at rest and shown once at creation
  (`src/lib/api/api-key-service.ts`). The MCP server never sees your password
  or Clerk session.

## Task work

Use `get_entity` with `entity="task"` and `context=true` to retrieve the current
state. `record_task_work` takes the task `id`, `action`, exact `body`, a fresh
UUID `idempotency_key` and `expected_revision`. The REST equivalent uses the
task ID in the path. Start with revision 0. Reuse the key only for an identical
retry. Later events require the returned `work_id` and latest revision.
A 409 means the operation conflicts with stored work. Read the task again.

| Action | Effect |
| --- | --- |
| `result` | Creates one task-linked note and returns its ID. Available to both write presets |
| `draft` | Stores a message for a linked `contact_id` and exact `recipient`. Each edit needs fresh approval |
| `approve` or `reject` | Records a decision for that recipient, contact and text. Approval requires `approved=true` after the user agrees |
| `sent` | Requires the approved message and an external confirmation ID in `receipt`. Records one contact log and updates the interaction time |

Message actions require full write access. The client must obtain consent and
verify delivery through its separately authorized channel. SophionOS cannot
dispatch messages or independently authenticate a client's assertion of
approval or delivery. Use a distinct revocable key per agent for attribution.

## Upgrade and check

Apply `20261225000000_mcp_workflows.sql` and
`20261225000001_recurring_task_api_actor.sql` in order, deploy Core, then
upgrade the MCP package and reconnect. A server receiving no scopes from
older Core versions defaults to read-only discovery. History starts on upgrade.

Run `pnpm exec vitest run` for the standard checks. To exercise actual writes,
point the repository's Supabase test variables at a disposable migrated stack
on `127.0.0.1` and run the following from the repository root.

```sh
SOPHIONOS_LOCAL_MCP_TEST=1 pnpm exec vitest run packages/mcp-server/src/workflows.test.ts
```

The integration check uses synthetic users and two independent agents, plus
read-only and limited keys. Each successful MCP call must make a single Core
request. Release checks should also count clarification turns, MCP calls and
unintended writes per request. A clear capture, a full Inbox or a day brief
each take one call and no questions. A draft awaiting approval creates no
delivery or interaction log.

## Supported clients

"Supported" means documented and working with the shared stdio configuration,
not certified for every host version.

Documented matrix (same order as Settings → MCP):

1. **Claude Desktop** — `mcpServers.sophionos` JSON in `claude_desktop_config.json`
2. **Claude Code** — `claude mcp add …` with `SOPHIONOS_API_KEY` / `SOPHIONOS_API_URL`
3. **Cursor** — `mcpServers` JSON in `~/.cursor/mcp.json`
4. **Codex** — `[mcp_servers.sophionos]` in `config.toml` (stdio `command` / `args` / `env`)
5. **Antigravity** — same `mcpServers` JSON (typical path under `~/.gemini/config/`)
6. **OpenCode** — local `mcp.sophionos` entry in `opencode.json` (`type: "local"`, `command` array, `environment`)
7. **Other (generic MCP)** — shared stdio payload for any MCP-compatible host

Canonical product line: connect SophionOS to **Claude, Codex, Antigravity,
Cursor, OpenCode, or any MCP-compatible AI client**.

Transport: stdio via `npx -y @sophionos/mcp-server`. Env:

| Variable | Required | Notes |
| --- | --- | --- |
| `SOPHIONOS_API_KEY` | yes | `sop_…` from Settings → AI Access |
| `SOPHIONOS_API_URL` | no | Instance origin for self-hosted; defaults to `https://app.sophionos.com` |

Copyable configs live in-app (Settings → MCP) and in
`packages/mcp-server/README.md`. Builders: `src/lib/mcp/client-configs.ts`.

## Disabling access

Revoke the key in Settings → AI Access / API keys. Disconnect the MCP server from the client.

## What can still change

- Tool names, parameters and the tool list itself at `0.x`.
- Scope granularity: per-key scopes and finer read-only defaults are not enforced;
  the access-mode preset is used instead; founding members can help shape that.
- Automated authz coverage and published prompt-injection threat notes.

