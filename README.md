<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/variants/sophion-horizontal-white.svg">
    <img src="brand/logos/sophion-horizontal.svg" width="140" alt="SophionOS">
  </picture>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL-3.0"></a>
  <a href="https://github.com/Taha-Aalam/SophionOS-Core/actions/workflows/ci.yml"><img src="https://github.com/Taha-Aalam/SophionOS-Core/actions/workflows/ci.yml/badge.svg?branch=master" alt="CI"></a>
  <a href="https://sophionos.com"><img src="https://img.shields.io/badge/website-sophionos.com-2ea44f" alt="Website"></a>
  <a href="https://app.sophionos.com"><img src="https://img.shields.io/badge/Try%20Cloud-app.sophionos.com-7c3aed" alt="Try SophionOS Cloud"></a>
</p>

<p align="center">
  <a href="https://x.com/SophionOS"><img src="https://img.shields.io/badge/Follow%20on%20X-@SophionOS-1DA1F2?style=for-the-badge&logo=x" alt="Follow on X"></a>
  <a href="https://www.youtube.com/@SophionOS"><img src="https://img.shields.io/badge/YouTube-@SophionOS-FF0000?style=for-the-badge&logo=youtube" alt="YouTube"></a>
  <a href="https://github.com/Taha-Aalam/SophionOS-Core"><img src="https://img.shields.io/badge/GitHub-SophionOS%20Core-181717?style=for-the-badge&logo=github" alt="GitHub"></a>
</p>

<h1 align="center">SophionOS</h1>

<p align="center">
  The connected context layer for people who work with AI.<br>
  Stop re-explaining your projects to your AI.
</p>

<p align="center">
  <a href="docs/assets/sophionos-demo.mp4"><img src="docs/assets/hero-dashboard.png" width="100%" alt="SophionOS dashboard"></a>
</p>

<p align="center">The SophionOS dashboard — live app, Arabic RTL locale, fresh account.</p>

<p align="center">
  SophionOS is the connected context layer for people who work with AI. Areas, goals,
  projects, tasks, notes and contacts live in one relational model. AI clients read and
  update that same context over the REST API (90 route files) and MCP (66 tools).
</p>

<p align="center">
  <a href="#documentation-map">Documentation</a> · <a href="docs/assets/sophionos-demo.mp4">Watch the demo</a> · <a href="docs/self-hosting.md">Self-hosting guide</a> · <a href="docs/mcp.md">MCP guide</a> · <a href="https://app.sophionos.com">SophionOS Cloud</a>
</p>

## Watch the demo

![SophionOS walkthrough preview](docs/assets/sophionos-demo-preview.gif)

[![SophionOS demo poster — click to open the full video](docs/assets/sophionos-demo-poster.png)](docs/assets/sophionos-demo.mp4)

[Watch the demo — full 2m26s narrated walkthrough](docs/assets/sophionos-demo.mp4)

The animation above is an 8-second silent preview; the linked video is the full
narrated walkthrough. The visuals are coded UI mockups using synthetic demo
data — no real customer data appears in it. It shows the dashboard, the
connected Area → Goal → Project → Task model, My Day, the Knowledge Hub, and
the MCP path from an AI client.

## 60-second tour

- **One connected model** — tasks link to projects, goals, notes, resources and
  contacts; completing a task rolls progress up to its project and goal.
- **My Day and smart priority** surface the next work instead of a flat list.
- **Knowledge Hub** keeps notes, resources and topics searchable alongside the
  work they belong to.
- **Contacts** carry roles, interactions and follow-ups attached to projects.
- **API and MCP** expose the same data to AI clients: 90 REST route files and
  66 MCP tools, with an access-mode preset per key.

## Why SophionOS

Tasks die in tabs. Goals drift away from the work that was meant to advance them. Notes get filed and never found again. Each new AI conversation starts with the same briefing: what am I working on, what matters, what have I already learned. The tools you use don't remember each other.

PARA didn't fail you. It asked you to maintain it. Your task manager didn't fail either; it was never built to connect the pieces. The cost is quiet and constant: rebuilding the same context, over and over.

SophionOS keeps that context in one place. It sits alongside your existing tools rather than replacing them, and it gives them a shared picture of your work.

- A task manager leaves work disconnected from the goals behind it. In SophionOS, tasks link to projects, goals, notes, resources and contacts.
- A notes workspace makes you build the structure yourself. SophionOS supplies a relational model of notebooks, topics and links to work.
- A CRM sits apart from execution. SophionOS ties contacts, roles, interactions, projects, tasks and follow-ups together.
- An AI chat starts from incomplete context. SophionOS gives AI clients controlled access to your stored context.
- An automation platform moves data between tools without forming a model of it. SophionOS is a system of record reachable over the API and MCP.

## How the model fits together

Areas are durable domains of responsibility or attention, such as Work, Health, Finances or Career; you can add your own. Goals sit inside an area as outcomes, linked to the projects and tasks that advance them. Projects are time-bound bodies of work, and tasks are the execution layer that connects to both.

Progress moves up the chain. Completing a task updates its project's progress, which can affect goal completion, and the system shows whether an area still has active work. Everyday actions therefore update the strategic picture, not just their own record.

## What is included today

- Areas give work durable categories, so projects and goals have a stable home.
- Goals connect to projects, tasks and notes, so you can see whether daily work is advancing them.
- Projects update their own progress from the tasks inside them, with no manual status changes.
- Smart priority and focused daily views surface the next work.
- Notes link to projects and goals, so ideas and research stay attached to the work they belong to.
- The Knowledge Hub puts resources, notes and topics in one searchable place.
- Contacts carry roles, interactions and follow-ups, attached to the projects they affect.
- The dashboard, Inbox and My Day focus attention on current work.
- Guided onboarding and flexible settings cover setup.
- MCP tools let Claude, Cursor and other clients read and update your SophionOS data.
- Internationalized UI: 38 locales are configured (including English), with 37
  fully translated locales at 100% key coverage and a 2,085-key source
  dictionary (`src/lib/i18n/config.ts`, `pnpm i18n:report`).

Core is permanently free and open source. There is no paywall in Core and none
is planned; plans and founding seats belong to the hosted Cloud service only.

## License

GNU Affero General Public License v3.0 (AGPL-3.0); see `LICENSE`.  
Trademarks are covered separately in `TRADEMARKS.md`.

## Self-hosting

Yes. You operate:

- **Clerk** (identity)
- **Supabase** (Postgres + RLS; local or hosted)
- This Next.js app

You own backups, secrets, upgrades, TLS, and compliance for your deployment.
Guide: **`docs/self-hosting.md`**.

## External services required

| Service | Role |
|---------|------|
| Clerk | Sign-in / JWT identity |
| Supabase | Database, RLS |
| Optional: billing webhook secret | Only if you wire billing |

## AI / MCP data path

SophionOS does **not** silently send your notes to a model provider by default.

If you create an API key and connect an MCP/AI client:

1. The **client** (e.g. Claude Desktop) holds the key and decides what to send
   to **its** model provider.
2. SophionOS receives authenticated API calls and returns **your** data per
   authorization and rate limits.
3. You can revoke keys anytime in Settings.

Details: `docs/privacy-and-data.md`, `docs/mcp.md`, `docs/api.md`.

## Sophion Cloud vs open source

| | SophionOS Core (Open Source) | SophionOS Cloud |
| --- | --- | --- |
| Hosting | Self-hosted on your infrastructure | Managed hosting |
| Code access | Full source code and schema | Same Core code, managed for you |
| Data ownership | You own and control all data | You own the data; we host and protect it |
| Maintenance | You handle updates, backups, auth | We handle backups, recovery, updates, and support |
| AI access | API + MCP connectivity | Secure API and MCP connectivity included |
| Security | You configure auth, monitoring | Rate limiting, abuse protection, logging redaction, security monitoring |
| Access | Web app and self-hosted deployment | Cross-device access and PWA experience |
| Support | Community and contributor path | Support and incident response |
| Integrations | You manage sync and integrations | Integrations and sync reliability handled |
| Best for | Builders and privacy-first users who want control | Individuals and teams who want reliability without self-hosting |

## Quick start (local)

```bash
# Prerequisites: Node 22+, pnpm 11 (packageManager pins 11.13.1), Clerk + Supabase projects
cp .env.example .env.local
# Edit .env.local with your keys (placeholders only in .env.example)

pnpm install
# Apply migrations (local Supabase example):
npx supabase start
npx supabase db reset

pnpm dev
# App runs on NEXT_PUBLIC_APP_URL (e.g. http://localhost:3000) — see docs/self-hosting.md
```

Optional demo data: `pnpm seed:demo` (synthetic only — see `supabase/seed.sql`).

### Docker evaluation (app container only)

**Status: untested in this authoring environment** — no Docker daemon is
available on the machine where these instructions were written. The steps were
verified statically against the committed `Dockerfile`, `docker-compose.yml`,
`.env.example` and `.gitignore`; if you hit a failure, open an issue with the
exact step and log.

Prerequisites:

- Docker Engine with Compose v2 (`docker compose version`), Git.
- A **Clerk** application (development is fine) and a **Supabase** project or
  local Supabase CLI. Docker does **not** provide either service.
- Database migrations applied to that Supabase instance. The image does not
  run migrations.

```bash
git clone https://github.com/Taha-Aalam/SophionOS-Core.git
cd SophionOS-Core

# Compose reads .env for build-arg and environment interpolation.
# .env and .env.local are gitignored; .env.example contains placeholders only.
cp .env.example .env

# Edit .env. The minimum set for the container is:
#   NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
#   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
#   SUPABASE_SERVICE_ROLE_KEY=<service role key>       # server-only
#   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
#   CLERK_SECRET_KEY=sk_test_...                       # server-only
#   NEXT_PUBLIC_APP_URL=http://localhost:3000

# Apply the schema to your Supabase instance before first run:
npx supabase db push          # hosted project
# or: npx supabase db reset   # local CLI (also loads synthetic seed data)
```

Build and run:

```bash
docker compose build          # NEXT_PUBLIC_* are build args, inlined at build time
docker compose up             # or: docker compose up -d
```

The app is served at **http://localhost:3000** — `docker-compose.yml` maps host
port 3000 to container port 3000. Clerk must allow `http://localhost:3000` as
an origin, and `NEXT_PUBLIC_APP_URL` must match it.

Verify it is up:

```bash
docker compose ps             # app status should read "healthy"
curl -sS -o /dev/null -w '%{http_code}\n' http://localhost:3000/
```

The container healthcheck runs `fetch('http://127.0.0.1:3000/')` every 15s and
treats any status below 500 as healthy; `curl` returning 200 (or a redirect)
confirms the same thing.

Stop and clean up:

```bash
docker compose down           # stops and removes the container/network
```

Changing any `NEXT_PUBLIC_*` value requires `docker compose build` again —
setting it at runtime cannot change the browser bundle. Clerk, Supabase, TLS,
backups and upgrades remain your responsibility; see `docs/self-hosting.md`.

## Contributing

See `CONTRIBUTING.md`. Run `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm test`,
and `pnpm build` before PRs.

## Security

Report vulnerabilities privately — **`SECURITY.md`**. Do not file public issues
for security findings.

## Documentation map

| Doc | Topic |
|-----|--------|
| `docs/self-hosting.md` | Local and self-host setup |
| `docs/architecture.md` | Layers, auth, RLS |
| `docs/data-model.md` | Entities and ownership |
| `docs/privacy-and-data.md` | Data processors, export, deletion |
| `docs/security-model.md` | Boundaries and threat notes |
| `docs/api.md` | REST API status |
| `docs/mcp.md` | MCP status |
| `docs/known-limitations.md` | Honest current limits and the tier gate |
| `docs/superpowers/BUG-smart-priority.md` | Open defects in task smart priority (unfixed) |
| `docs/deployment.md` | Deploy and upgrades |
| `docs/testing.md` | How we test |
| `SUPPORT.md` | Where to ask for help |
| `GOVERNANCE.md` | Decision process |
| `CHANGELOG.md` | Release notes |
