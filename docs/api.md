# REST API

## Status: working today

The HTTP API under `/api/v1` works today (99 route files on this tree). It is
the same API the web app and the MCP server use. While the project is at `0.x`,
routes, JSON shapes and pagination parameters can change without a long
deprecation window; founding members help shape the surface. See
`docs/known-limitations.md` for the concrete limits.

Core is permanently free and open source; it has no SophionOS plans or billing.
Some endpoints carry a Cloud-oriented tier gate (see below).

## Authentication

| Method | How |
|--------|-----|
| API key | `Authorization: Bearer *** (raw key shown once at creation) |
| Clerk session | Cookie/session via Next.js when calling from the logged-in app |

Server validation: `src/lib/api/api-auth.ts`, key crypto in
`src/lib/api/api-key-service.ts` (SHA-256 hash at rest, expiry, revocation).

## Authorization notes

- Most data routes go through `authorizeApiRequest`, which calls
  `requirePaidTier` (`src/lib/api/subscription.ts`). A caller without an active
  `pro`, `lifetime` or `max` row receives 403 `TIER_REQUIRED`.
- `requireAuth` settings routes (listing keys/settings) stay reachable without
  the API tier gate; `POST /api/v1/user/api-keys` calls `requirePaidTier`, so
  creating a key is Pro-gated (`src/app/api/v1/user/api-keys/route.ts`).
- API keys use three access-mode presets — `read_only`, `write_limited` and
  `write_enabled` (`src/lib/api/api-scopes.ts`). The only extra grant is
  `interview:write` on opted-in full-write keys. Unmapped routes fail closed with 403 `SCOPE_DENIED`
  (`src/lib/api/authorize-scope.ts`). Permanent deletion from a key always
  returns 403 `PERMANENT_DELETE_DISABLED`.
- Rate limiting: `src/lib/api/rate-limiter.ts`. Use `RATE_LIMIT_STORE=memory`
  only for tests or a single-process install; Postgres counters are the
  default.

## Agent workflows

Apply the three `20261225` migrations before upgrading Core and the MCP package.
The health response includes effective `scopes` and `canUnlink` for API keys.
The API checks access on every request.

| Request under `/api/v1` | Behavior |
| --- | --- |
| `GET /tasks?name=quote` and `GET /contacts?name=Mira` | Case-insensitive substring filter before pagination |
| `GET /tasks/:id?context=true` | Linked records, excerpts, the last 20 revisions, latest work and pending draft IDs |
| `GET /contacts/:id?context=true` | Open tasks and ten latest interactions |
| `GET /projects/:id?preview_due_date=2030-01-15` | Open tasks outside the proposed dates. Also accepts `preview_start_date` |
| `GET /inbox` and `GET /my-day?brief=true` | Four Inbox types and a compact local day plan, respectively |
| `GET /knowledge/search?q=quote` and `GET /notes/:id/related?expand=true` | Body and reason matches with note excerpts, or shared notebooks, topics and projects |
| `GET /dashboard/activity?confirmed=true` | Successful API-key operations. Optional `agent` accepts a key ID or `me`. Use ISO `since` inclusive and `until` exclusive |
| `GET /notes/workspace` | Use `view=resume` with task_id, `project` with project_id, `pending`, `preferences`, or `changes` with since or handoff_id and optional exclusive until |
| `POST /notes/workspace` | Create a handoff, decision or work note. Supply kind and a UUID idempotency_key. See [work notes](mcp.md#work-notes) and [validated fields](../packages/mcp-server/src/workspace.ts) |
| `POST /tasks/:id/work` | Save a linked result or one message revision. See [MCP workflows](mcp.md#task-work) |

Resources accept a nullable `reason` of up to 1,000 characters. List responses
apply the page window after filters. Existing service and database row caps
still limit how many records a query can consider.

## Interview sessions

Apply `20261228124215_interview_sessions.sql` first. All paths below start
with `/api/v1/interview-sessions`. Session POSTs require an eligible account.
A bearer key also needs enabled AI writes, full write mode and an explicit
`interview:write` grant. List and detail reads require a dashboard session.

| Request | Contract |
| --- | --- |
| POST | Send `kind` as `interview` or `consultation`. A 201 starts a session. A 200 resumes one. Both return `id`, `kind`, `turns`, `turn_count`, `resumed` and `updated_at`. Consultations include `interview_context` with the report and checklist. |
| POST `/:id/turns` | Send `q`, `dimension` and `a`. Use explicit null for a user-requested skip. Returns the new count and update time. |
| POST `/:id/finalize` | Send `final_report` and `self_check` after reviewing them. Returns `completed_at`. |
| POST `/:id/abandon` | Send `confirmed: true` to close an active session without a report. |
| GET | Filter summaries by optional `kind` and `status`. Pages start at 1 with 20 rows per page. |
| GET `/:id` | Read one completed report and checklist, excluding turns. |

For every POST with an ID include `expected_turn_count` from the last
acknowledgement. Retry an uncertain submission with identical arguments.
A replay has `replayed: true`. On 409 `SESSION_CHANGED` resume before
continuing. Each session allows up to 64 turns, reserving room for unanswered
topics. The [shared schemas](../packages/mcp-server/src/interview.ts) define
all limits. A missing or foreign ID returns 404. A checklist unsupported by
saved turns returns 400. A consultation before an interview returns 409
`INTERVIEW_REQUIRED`. During cooldown, 409 `CONSULT_RATE_LIMITED` includes
`error.next_available_at` in UTC.

## In-app reminders

Apply `20261228131839_interview_notifications.sql` after the interview migration.
Both routes require a Clerk dashboard session. Bearer keys cannot list or
change reminders.

- `GET /api/v1/user/notifications?page=1` returns up to 20 current reminders
  in `data`, unread first, then descending by creation time and ID. Each row
  contains `id`, `kind`, `session_kind`, `created_at` and nullable `read_at`.
  Dismissed, superseded and ineligible reminders are hidden.
- `PATCH /api/v1/user/notifications/:id` takes exactly `{"action":"read"}` or
  `{"action":"dismiss"}` as JSON and returns the owned ID. Retries preserve
  the first timestamp. Missing and foreign IDs return 404.

See [reminder operations](mcp.md#in-app-reminder-operations) for scheduling.

## Export

```http
GET /api/v1/user/export
Authorization: Bearer ***   # or Clerk session
```

Returns JSON personal data for the authenticated user only. Only Clerk
sessions receive `interview_sessions` (including active and abandoned turns),
`notifications` (including dismissed reminders) and in-app delivery metadata.
Bearer exports restrict delivery metadata to email.
`POST /api/v1/user/data-export` is the session-authenticated export path.

## Stability

| Area | Expectation |
|------|-------------|
| JSON error shape | Best-effort consistency via `api-response` helpers |
| Resource URLs | May change while the project is `0.x` |
| Pagination params | May change while the project is `0.x` |
| OpenAPI document | No OpenAPI document is published for Core |

## Security testing expectations

Contributors adding endpoints should cover: unauthenticated access, wrong user
IDs, revoked/expired keys, and rate-limit failure modes where practical.

See also `docs/mcp.md` and `docs/known-limitations.md`.

