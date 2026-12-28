# Priority interaction tests

The figures below are local observations on synthetic data. Each linked time range covers two successful Chromium trials. The recording is the first trial. The third trial exercises failure handling. The [trial data](trials.json) includes service calls and the [driver](priority.cjs) contains the assertions and fixtures.

| Interaction | Before (ms) | After (ms) | Failure recordings |
|---|---:|---:|---|
| Input to first note match | [2064–2074](knowledge-before.webm) | [98–110](knowledge-after.webm) | [Before](knowledge-before-failure.webm) · [After](knowledge-after-failure.webm) |
| Continue to My Day explainer | [3057–3061](tasks-before.webm) | [546–594](tasks-after.webm) | [Before](tasks-before-failure.webm) · [After](tasks-after-failure.webm) |
| Plan My Day to first available row | [1409–2078](day-before.webm) | [174–252](day-after.webm) | [Before](day-before-failure.webm) · [After](day-after-failure.webm) |
| Save title and due date to settled mutation | [1243–1289](inline-before.webm) | [533–571](inline-after.webm) | [Before](inline-before-failure.webm) · [After](inline-after-failure.webm) |
| Project save to settled mutation | [1055–1058](project-before.webm) | [520–522](project-after.webm) | [Before](project-before-failure.webm) · [After](project-after-failure.webm) |
| Goal save to settled mutation | [1032–1127](goal-before.webm) | [541–567](goal-after.webm) | [Before](goal-before-failure.webm) · [After](goal-after-failure.webm) |
| Three move commands to optimistic status pair | [154–217](board-before.webm) | [149–182](board-after.webm) | [Before](board-before-failure.webm) · [After](board-after-failure.webm) |
| Open dashboard to Execution Load | [2016–3084](dashboard-before.webm) | [791–1144](dashboard-after.webm) | [Before](dashboard-before-failure.webm) · [After](dashboard-after-failure.webm) |
| Open graph to first node | [23326–32060](network-before.webm) | [3049–3217](network-after.webm) | [Before](network-before-failure.webm) · [After](network-after-failure.webm) |
| Last edit to Saved | [2048–2559](note-before.webm) | [929–936](note-after.webm) | [Before](note-before-failure.webm) · [After](note-after-failure.webm) |
| Restore three selected notes to cleared selection | [2989–3067](bulk-before.webm) | [522–528](bulk-after.webm) | [Before](bulk-before-failure.webm) · [After](bulk-after-failure.webm) |

Dashboard greeting took 1,999–3,076 ms before and 221–474 ms after. The board timings overlap. The improvement there is ordering, with the server preserving the final move after a reversal.

## What was exercised

### Show cached Knowledge matches while full-text sources load

Branch [perf/knowledge-results](https://github.com/Taha-Aalam/SophionOS-Core/tree/perf/knowledge-results). Preview up to 20 unarchived title matches per source during the input debounce. Replace each preview independently with its own response. Keep full-text queries scoped by account, term and source. Preserve the combined server search API.

A 503 on topics leaves note and resource matches available. Retry requests topics alone. Switching to a missing query then back during the pending search retained the current results.

### Save starter tasks concurrently and retry only unsaved rows

Branch [perf/onboarding-tasks](https://github.com/Taha-Aalam/SophionOS-Core/tree/perf/onboarding-tasks). Create up to three starter tasks after the parent IDs are known. Wait for all outcomes, refresh linked data once and save the successful IDs. Keep only rejected rows editable. Final onboarding completion still requires a successful settings write.

The second create returned 503. Before, retry sent First twice. After, the sequence was First, Second, Third, Second. After a page reload, the rejected task retained its name and original UUID. The database primary key prevents a second insert for that UUID. A unit test simulates a duplicate-key response and verifies recovery via the owner-scoped update path.

### Render My Day candidates in batches and isolate rejected task edits

Branch [perf/day-planner](https://github.com/Taha-Aalam/SophionOS-Core/tree/perf/day-planner). Partition the task query once. Mount 50 planning candidates at a time, search all candidates and defer the closed edit dialog. Use the recurrence-aware uncomplete path. Finish inline saves when the write settles and refresh lists in the background.

Searched for task 4,999, then tested successful and failed focus changes. A separate name and date edit returned 503 and restored both values. The unit case checks that a failed calendar drop preserves other rows and a newer title.

### Reconcile project and goal saves before refresh and order Kanban moves by card

Branch [perf/project-writes](https://github.com/Taha-Aalam/SophionOS-Core/tree/perf/project-writes). Merge confirmed rows into cached lists and details, evict deleted aliases and refresh relationships and rollups in the background. Replace the Kanban board snapshot with ordered per-card writes and a rollback to that card's last confirmed status.

With the first move delayed 1,050 ms, move A, move B, then reverse A. The old server state ended active/active. The new one ended planning/active. Rejecting B ended planning/planning. Separate 503s on project and goal saves restored the previous name. The board timings cover three fixture buttons driving the status hook, not pointer dragging.

### Stream dashboard panels and avoid mounting offscreen network cards

Branch [perf/dashboard-panels](https://github.com/Taha-Aalam/SophionOS-Core/tree/perf/dashboard-panels). Send pending prefetch promises through the hydration boundary. Render each panel once the lists behind its totals are available. Start the network with the core lists, suppress incomplete totals and seed node dimensions and handles so React Flow can skip offscreen cards.

A failed resource read kept Execution Load and the network usable. Retry requested resources alone. The final graph had 11,010 nodes and 40 connections, with 28 card elements mounted in the sampled viewport. The timing covers the client components. It excludes server streaming and authentication. Layout overlap in shared columns is addressed separately by #298.

### Flush pending note edits on navigation and batch selected note changes

Branch [perf/note-draft](https://github.com/Taha-Aalam/SophionOS-Core/tree/perf/note-draft). Keep dirty content in an account and note scoped in-memory query. Flush on route exit, expose retry after a failure and avoid graph refetches on content-only saves. Reconcile selected changes by returned IDs in batches of 100. Preserve unrelated fields when rolling back edits.

Exiting 120 ms after typing lost the last paragraph before and saved it after. A 503 kept a retryable draft. Editing during a slow write preserved the latest text. When two of three restores were confirmed, only one ID remained to retry. The memory draft can expire after 30 minutes inactive. A browser close can interrupt a write, so dirty content triggers a leave warning.

## Scope and method

- Baseline is ce1647b. The after runs used the corresponding branches or a local combination. The dashboard and network timings start at client mount after clicking Open. They do not measure Next.js streaming, authentication, hosted database time or a real customer account. Dashboard timings precede the final memo cleanup. Map timings include the final viewport adjustment. The selection test includes the final active-tab guard.
- The browser loads production React bundles of the product components and TanStack Query hooks. The route, authentication, lazy loader and service layer are local doubles. Playwright delays intercepted requests by 450 ms each. Dashboard and graph resources and Knowledge topic search take 1,650 ms. The first move of card A takes 1,050 ms. Failures inject a 503, except the new bulk path returns two of three confirmed IDs. Query retries are off to make the failure visible immediately.
- The search and note fixtures contain 5,000 notes. Only two notes are active for the Knowledge browse view. The dashboard, task editor, onboarding and My Day fixtures load 5,000 tasks. Onboarding includes an active task-list observer to exercise refresh costs. The project and goal fixtures load 5,000 of each and the board renders two cards. The graph includes 5,000 goals, 5,000 projects, 1,000 tasks and 10 other entities. Its 40 connections make this a sparse graph.
- Task, project, goal, board and bulk tests drive the real hooks with small controls in place of the surrounding forms. The board test is a sequence of three button presses, not physical dragging. The bulk baseline follows the original serial handler. The fixture keeps its selection on an exception and does not simulate the page's visibility filter. The inline test checks title and due date in one update. Remaining rows and dates are synthetic.
- Measurements use page performance.now before driver interaction through a matching DOM condition and the following animation frame. Autosave starts immediately after filling the editor. Network ends at the first mounted node, not a complete layout. Results include automation overhead. Machine load varied during testing, including overlapping local checks. The ranges are descriptive, not production percentiles or confidence intervals. An initial map trial without React Flow CSS was excluded. Both reported map runs include that CSS. The master editor logs its existing duplicate link extension warning.
- Dirty note bodies stay in memory and can be recovered during in-app navigation. A hard reload or browser termination can lose unsaved changes. The onboarding fixture uses session storage to simulate the settings service across reloads. A hard exit before failed rows are persisted can still lose draft state.

## Reproduce

Keep the evidence outside the application checkout. From the parent recordings directory, install the packages in package.json and run `npx playwright install chromium`. With the repository's locked dependencies installed, run the driver from the app root. Pick a label beginning with before for the baseline. Use a fresh output directory for each run.

```sh
node /path/to/recordings/priority/priority.cjs beforeTest knowledge tasks day inline project goal board dashboard network note bulk
node /path/to/recordings/priority/priority.cjs afterTest knowledge tasks day inline project goal board dashboard network note bulk
```

Run just the modes covered by the branch being tested or combine the six branches locally for the full after command. The baseline bundle may warn about the optional useNoteSelection export, which is absent there. The legacy code path uses useRestoreNote. Any generated app.js, CSS cache and screenshots stay local.


## Notes page selection

The baseline had bulk handlers but no row selection control. The comparable bulk timings above therefore use a hook fixture. In the updated [actual Notes page](selection-after.webm), three archived notes with 5,000 reference tasks took 571–648 ms to clear after Restore. In the [partial failure run](selection-after-failure.webm), only the unconfirmed row stayed selected. Retry restored that row. Run the driver with the selection mode on the updated branch.
