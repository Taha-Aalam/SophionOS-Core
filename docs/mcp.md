# MCP (Model Context Protocol)

## Status: working today

The `packages/mcp-server` package talks to SophionOS over the REST API with an
API key. Discovery reflects the connected key and the user's write settings.
Standard presets expose 30 read-only tools, 47 with limited writes or 71 with
full writes. An interview-enabled full-write key exposes 75 tools and
two prompts. Reconnect after changes to refresh discovery. Core checks access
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
  `write_limited`, `write_enabled` (`src/lib/api/api-scopes.ts`). Only
  `interview:write` is recognized as a per-key opt-in on full writes. Other
  stored markers leave preset permissions unchanged.
  Unmapped routes fail closed with 403 `SCOPE_DENIED`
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

## Interviews and consultations

1. In **Settings → AI Access**, enable AI access and writes. Choose **Change
   access** for a trusted key, select full write and check **Interviews and
   consultations**. Full write also permits changes to other records.
   Reconnect the assistant after saving. Disable the checkbox to withdraw
   access. Downgrading a key clears this permission.
2. Choose `sophion-interview` in the host's prompt picker. Some hosts display
   `/sophion-interview`. If your host has no picker, ask “Start or resume my
   SophionOS interview and include the guidance.” The assistant should
   explain storage and ask before starting.
3. Answer one question at a time. You can skip a topic without giving a
   reason. To pause, stop after an answer is saved. Use the same prompt
   on any device with an authorized key to continue. An unanswered
   question may need to be asked again. Ask to abandon only if you want
   to start fresh. Abandoning ends an active session and retains its history.
4. Review the report and correct mistakes before completion. All eight
   topics must be answered or explicitly skipped, with at least one answer.
   The checklist can report zero contradictions or hesitations. Each
   account can complete one interview. Find the report at **Settings → MCP
   → Interviews and consultations** or `/interviews`, including after a downgrade.
5. Choose which proposed changes to apply. Confirm each item and its links
   separately from the report. If a write is interrupted, ask the assistant
   to check existing records and identify unfinished changes before retrying.
   Confirm proposals again in a new chat.
6. Choose `sophion-consult` or ask the assistant for a SophionOS consultation.
   It uses the interview report and checklist to explore the next 3–5 years.
   The first consultation is available immediately after the interview.
   Each completed consultation starts a 90-day wait. Resuming an active
   one leaves the clock unchanged.

SophionOS saves concise questions and answers, explicit skips, reports and
checklists. All interview-enabled keys on the account can access active
answers and the prerequisite report. Avoid sharing secrets. Dashboard
exports include saved sessions, including abandoned ones. Account deletion
purges the stored sessions and export copies. Revoking a key does not erase
data already shared with an external host or provider.

### Dashboard reminders

Open the bell beside your profile to see a reminder, mark it as read or
dismiss it. Select the title for a command to copy or a sentence to use in
your assistant. Opening a reminder leaves the session unchanged. You can
always reach your reports at `/interviews` from Settings → MCP.

With [daily delivery](#in-app-reminder-operations) enabled, active Pro,
Lifetime and Max accounts receive one suggestion before their first interview.
An interview or consultation with no saved activity for seven days gets a
weekly reminder. Only the latest one appears. Dismissing it leaves future
weeks eligible. A completed consultation gets one follow-up after 90 days.
The first consultation is available immediately after the interview.

## Editing tasks

Send only changed fields with `update_task`. If you send both `status` and
`is_completed`, they must agree. For recurring tasks, save edits first, then
complete or reopen the task in a separate call. A mixed transition returns a
validation error before changing the task or its next occurrence.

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

## Work notes

Ask “Save a handoff for the Quote task in Launch.” Open the returned note
link to check the outcome, evidence and next step. In another connected
assistant ask “Resume Quote in Launch. What changed?” Both assistants need
access to the same account. Files and external tools need separate access.

| Request | What the assistant uses |
| --- | --- |
| Resume a task or catch up on a project | `resume_task` and `get_project_context` read current work, project memory, applicable preferences, decisions and open items |
| Capture a stopping point | `create_handoff` adds a new note. The latest is selected by creation time, even if someone edits an older one |
| Decide or reconsider | `record_decision` saves a pending, accepted or rejected choice and its rationale. Use `supersedes_id` in the same scope to replace a choice and keep the original |
| Check what's waiting | `get_pending_decisions` lists pending choices, blockers, reviews and delegations. A review or resolution can close an open item with `resolves_id` |
| Review progress | `get_changes_since` reads task revisions, work events, linked notes and current task dates from a handoff or ISO start through an optional exclusive end. Use local week boundaries for weekly summaries |
| Set preferences | `get_working_preferences` reads task, project, area and personal preferences, in that order. Conflicting modes at the same level fall back to manual |

Use `save_work_note` for project memory, task briefs, working preferences,
journals, experiments, lessons, blockers, reviews, delegations, resolutions,
playbooks and reports. Replace memory, brief or preferences only with the
latest `expected_updated_at`. Give each write a fresh UUID idempotency_key,
reusing it for identical retries. An edit conflict requires a fresh read.
The sole project of a task is linked automatically. Choose a project for a
task with multiple links. Notes remain editable in Notes. Ordinary edits
change the text. Use the dedicated tools for changes of state or recording mode.

### Progress and interruptions

The setting lives in a Preferences note under `metadata.workspace.recording_mode`.
For discretionary notes, Assisted (default) asks before saving, Manual requires
a request, and Automatic covers agreed events. Checkpoint behavior is separate.

| Mode | After each completed step | Near context limit, compaction or credit exhaustion |
| --- | --- | --- |
| Assisted or Automatic | Update progress immediately | Save a full handoff immediately without waiting for a request |
| Manual | Ask once for permission to keep updating progress | Ask first if there is time for a reply and a write. Otherwise save while a tool call remains and disclose the exception in the final message |

A completed decision, file change or verification run updates a short linked
`save_work_note` of kind `checkpoint`. Reuse the last `updated_at` or
`resume_task.checkpoint_updated_at` as `expected_updated_at` for the next
update. A new full handoff supersedes earlier progress without deleting it.

The assistant judges remaining context and reacts to client warnings while
running. It calls `create_handoff` with `trigger` set to `context_limit`,
`compaction` or `credit_exhaustion`. The note identifies the interruption
and records completed work, work in progress, decisions, failed attempts and
the next action. Explicit handoffs omit the trigger. `resume_task` returns
the latest full handoff with its trigger, any newer progress checkpoint and
a `verify_first` instruction for interrupted or partial work. Check actual
files and task state before acting. The prior session may have stopped mid-step.

No background job watches the client. Without warning or a recent checkpoint,
the assistant can only reconstruct the last minutes from available activity
history and current evidence. Recovery is not guaranteed. Saves require an
identified task and permission to write. The skill forbids credentials and
transcripts in every mode. The API cannot guarantee redaction for clients
that ignore the skill. Checkpoints never send messages or launch agents.

The assistant previews a playbook and uses existing
task tools for approved steps. Reports reflect surviving records and current
links. They cannot reconstruct deleted records or earlier edits to note text.

## Upgrade and check

Apply `20261225000000_mcp_workflows.sql`,
`20261225000001_recurring_task_api_actor.sql`,
`20261225000002_workspace_notes.sql` and
`20261228124215_interview_sessions.sql` in order. The last migration clears
any previously unenforced interview marker for fresh opt-in. Deploy Core, then
upgrade the MCP package and reconnect. A server receiving no scopes from
older Core versions defaults to read-only discovery. History starts on upgrade.

Run `pnpm exec vitest run` for the standard checks. To exercise actual writes,
point the repository's Supabase test variables at a disposable migrated stack
on `127.0.0.1` and run the following from the repository root.

```sh
psql "$LOCAL_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/interview_sessions.sql
SOPHIONOS_LOCAL_MCP_TEST=1 pnpm exec vitest run packages/mcp-server/src/workflows.test.ts tests/integration/interview-sessions.test.ts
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
- The interview opt-in supplements existing presets. It does not provide
  a general per-tool permission editor.
- Automated authz coverage and published prompt-injection threat notes.


## In-app reminder operations

Apply `20261228131839_interview_notifications.sql` after the session migration.
Deploy the notification routes and dashboard before enabling delivery. The
migration does not start a job. On a pg_cron installation using UTC, run as
the migration owner once per environment.

```sql
select cron.schedule('sophionos-interview-reminders', '0 9 * * *',
  $$select public.dispatch_interview_notifications();$$);
```

Without pg_cron, use one external scheduler to run
`select public.dispatch_interview_notifications();` daily at 09:00 UTC as
the owner or service role. Choose one scheduler. A run returns the number
inserted. Retrying the same tick inserts zero unless new events became due.
The first run includes existing eligible accounts. Verify in a disposable
environment with `psql "$LOCAL_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/interview_notifications.sql`.

To stop delivery, disable the external job or run
`select cron.unschedule('sophionos-interview-reminders');` first. Keep read,
dismiss, export and deletion support for previously delivered reminders.
