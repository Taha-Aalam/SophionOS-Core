# Interaction audit for SophionOS Core

The [source index](interaction-index.csv) covers all 45 page entries in ce1647b and shared components. It contains 1,910 event props, 111 link or form destinations, 131 navigation and shortcut calls, 334 mutation invocations, 389 awaits, 362 cache or data calls, 77 pending controls and 11 timers. These are overlapping code references. A single control may appear several times, and a single handler can serve thousands of rows.

[The indexer](inventory.cjs) parses 324 non-test TSX and hook/store files using TypeScript. Filter by source path or site, then use the permalink to inspect the surrounding logic. It does not trace runtime graphs, third-party widgets, every indirect event, server endpoints or background jobs. The browser checks below are targeted. Authentication, real account limits, real database latency and third-party services were outside the fixture.

## Measured changes

Two successful runs per condition. Times are observed ranges in milliseconds, inclusive of driver overhead. One run per condition was recorded. Times are local test observations and have no statistical confidence interval.

| Action | Before | After | Evidence |
|---|---:|---:|---|
| Open New Note to editable title | 948–1069 | 244–332 | [#321](https://github.com/Taha-Aalam/SophionOS-Core/pull/321) |
| Save note to navigation request | 1838–1885 | 552–587 | [#321](https://github.com/Taha-Aalam/SophionOS-Core/pull/321) |
| Open inbox to first row | 1667–1779 | 886–955 | [#321](https://github.com/Taha-Aalam/SophionOS-Core/pull/321) |
| Click contact star to visible selection | 1513–1593 | 43–77 | [#322](https://github.com/Taha-Aalam/SophionOS-Core/pull/322) |
| Type to first result after 650 ms hover | 710–918 | 51–75 | [#323](https://github.com/Taha-Aalam/SophionOS-Core/pull/323) compared with #306 |
| Type to first result with cold Ctrl+K | 777–897 | 703–775 | [#323](https://github.com/Taha-Aalam/SophionOS-Core/pull/323) compared with #306 |
| Click to route feedback after 850 ms hover | 437–624 | 68–78 | [Before](Before.webm) and [after](After.webm) |
| Click to finished route | 1254–1463 | 1397–1403 | No reliable gain for final content |

Master eagerly started 11 list reads before search. Its already warm keyboard results took 107–172 ms. #306 postponed those reads. #323 starts eight reads on deliberate pointer or keyboard intent and avoids mounting hidden editors. A direct shortcut without preparation still pays for cold data.

## Remaining waits and recommended order

The following are source findings and proposed work. They have no measured speedup yet. File references are relative to src. The CSV includes the matching code and line links.

| Priority and surface | What can happen sooner | Correctness or failure check |
|---|---|---|
| 1 · Dashboard and network | dashboard/page.tsx waits for the parallel preload group. dashboard-content.tsx also gates the page on multiple lists. Render the greeting, independent panels and counts from available queries. Let graph layout start after its required nodes arrive. Coordinate with #299 and #298. | Distinguish incomplete totals from zero. Keep working panels when one source fails. Measure main-thread graph layout separately. |
| 1 · Tasks, My Day, inline edits, calendar, Kanban | use-tasks already patches common actions and archive loads on demand. use-my-day derives two local views from the same tasks. Kanban blocks other moves during a pending status write. Queue by card and patch only moved rows. | Reorder two cards, reverse the first and reject one write. Preserve recurrence and completed-task invariants. Check #300 before changing shared mutations. |
| 1 · Goals and projects | use-projects awaits graph refresh after create, edit and delete. use-goals waits for graph invalidation on several paths. Commit the returned object before refreshing counts. Reuse link reads on detail pages where #315 applies. | Test overlapping edits and switching between slug and ID. Preserve progress rollups and avoid restoring a deleted record from inactive cache. |
| 1 · Knowledge search | knowledge/page.tsx debounces for 300 ms. use-knowledge-hub supplies empty placeholder data while three searches and topic enrichment run. Show local name matches immediately and mark pending full-text search. Retry a failed source inline. | Clear the old query on backspace. Ignore late results. Do not announce no matches during a fetch. |
| 1 · Note detail, edit dialogs and bulk actions | Note detail autosaves locally edited content. use-notes still awaits broad refreshes after update, archive and bulk operations. Flush pending content on exit and reconcile returned fields individually. | Test typing during a slow save, leaving within the debounce, partial bulk failures and concurrent pins. Keep a recoverable draft. |
| 1 · Onboarding | onboarding-content creates starter tasks sequentially. Keep the draft local and batch independent creations after the parent IDs exist. | Record the IDs of successful children or use idempotent writes before retrying. Confirm completion before leaving onboarding. |
| 2 · Areas, detail and edit | Area creation and changes wait for the write. Cache returned edits and reconcile counts independently. Load scoped reference lists only when their controls need them. | Preserve recent edits during a rejected archive. Match inactive and archived filters. |
| 2 · Contacts beyond stars | use-contacts archive currently removes the entire contacts cache and create/update refresh inactive queries. Move only the affected row and preserve unrelated details. The contact dialog closes before confirmation. | Retain entered values and signed images on failure. Verify grouped sections, relationship changes, logs and follow-up dates. |
| 2 · Topics, resources and Knowledge tabs | Resources mounts an archive query before the tab is needed. Topic lists enrich counts before display. Show the names first, load counts in parallel and warm archived views on tab focus. Resource create and archive await list refetch. | Keep counts pending until known. Reconcile linked topics and archive membership on failure. Check #313. |
| 2 · Inbox processing and shared dialogs | Inbox now shows ready sections. Processing forms still rely on relationship lists. Defer closed dialog lookups on other pages and limit the 800 ms background repair sweep in inbox-backfill-provider to relevant mutations. | Preserve preselected IDs while options load. Verify a failed multi-link change can be retried. Coordinate with #309. |
| 2 · Preferences, notifications and profile | Preferences and notification pages lock multiple controls for one save. Keep local drafts responsive and reconcile by revision. Profile already has separate pending states. Preview selected photos while downscaling and uploading. | Roll back the changed field or photo. Keep username, avatar and contact saves independent. |
| 2 · Settings, billing, integrations and MCP | The MCP badge, billing and MCP details request subscription summaries separately. Share a user-scoped summary and show static setup steps immediately. Render available integration data during refresh. | Refresh after plan changes. Treat entitlement checks as authoritative on the server. Never reuse another account's summary. |
| 2 · API keys, AI access, activity and providers | api-key-manager awaits a list reload after successful writes. Update by confirmed record ID. Retain activity while paging and limit pending state to the affected provider. | Keep secret reveal, connect, revoke, permission changes and disable-all behind confirmed responses. Do not include credentials in cached views or recordings. |
| 3 · Privacy, export and deletion | privacy-center waits for summary refresh after writes. Render the confirmed status immediately and revalidate in the background. Offer progress for long exports. | Require server confirmation for scheduling, cancelling and finalizing deletion and for export availability. |
| 3 · Home, login, signup, password reset and sign-out | Keep static links and instructions immediate. Auth and routing checks determine access. Profile and subscription enrichment in dashboard/layout.tsx can overlap other independent requests after authentication. | Retain onboarding and access gates. Verify slow Clerk readiness, redirects and user switching with a test tenant. |
| 3 · Trust pages, sidebar, command actions and bug reporting | Data and AI, privacy, disclosure, security, subprocessors and terms share mainly static navigation. Retain Next links. Open local overlays immediately and collect nonessential report context in the background. | Preserve unsent text on failure. Confirm external delivery and clipboard success before notifying the user. |

## Reproduction

Keep the recordings directory outside the app checkout. Install the app's locked dependencies. In the recordings directory install the dependencies in package.json and run npx playwright install chromium. Run node /path/to/recordings/lab.cjs trial note contact inbox from the app checkout. Use a fresh output label for each revision. Run hover and palette separately against b8a51bf and the #323 branch. The master inbox failure intentionally times out waiting for a healthy row. The third trial injects 503 responses on goal lookups and writes, or on the inbox resource list alone. The final note and inbox timings were repeated with the other PRs present.

The harness uses an esbuild production React bundle, the product components, real query hooks and intercepted local service responses delayed by 450 ms each. The inbox resource list waits 1,500 ms. Reference lists hold 5,000 synthetic rows. The contact test renders two cards and caches the full list. The inbox test displays six rows. The hover button invokes the same preparation action after 100 ms. Routing, authentication and the editor module loader are test doubles. Navigation timing for saves stops at router.push.

For the route experiment, copy nav-app as app in an isolated Next 16.5.3 project with the repository dependencies. Copy src/components/ui/clickable.tsx from ce1647b as original.tsx and the navigation PR version as clickable.tsx at the project root. Build with next build --webpack and serve on 127.0.0.1 port 3377. Run node navbench.cjs. The fixture uses the two real click hooks, a loading boundary, a 600 ms server delay and 350 ms per project request. It aborts speculative requests on trial three. A normal click still reached the destination. No live services or credentials are needed.

Run node /path/to/recordings/inventory.cjs from the application repository to regenerate the source index for ce1647b.