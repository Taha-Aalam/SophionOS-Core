# REST API

## Status: working today

The HTTP API under `/api/v1` works today (92 route files on this tree). It is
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
  `write_enabled` (`src/lib/api/api-scopes.ts`). The per-key `scopes` column is
  not enforced today; unmapped routes fail closed with 403 `SCOPE_DENIED`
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

## Export

```http
GET /api/v1/user/export
Authorization: Bearer ***   # or Clerk session
```

Returns JSON personal data for the authenticated user only.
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

