# Database audit at ce1647b

The biggest measured savings came from stopping activity checks on the first match, trimming My Day reads and removing repeated topic counts. Treat the numbers as local comparisons. Production query frequency, network latency, cache residency, role mix and external SQL consumers are unknown.

## Coverage

[Call sites](calls.tsv) lists 516 application query roots in 56 files. The split is 351 reads, 39 inserts, 55 updates, 46 deletes, 14 upserts, ten RPC calls and one topic builder that branches between read and update. It separately identifies four Storage calls, 82 operational or verification script sites and seven test sites. Run `node scripts/db-audit/inventory.mjs ce1647b` to regenerate. The inventory tracks direct TypeScript and JavaScript query builders, including multiline calls. It preserves variable projections and table names. A helper can execute many times or against several tables. Filters chained later on a variable require following that variable. The MCP client and self-host gateway make HTTP calls, so counting them again would duplicate downstream queries.

[Database routines](routines.tsv) lists 46 effective non-extension functions including the handlers for 57 public triggers. [Indexes](indexes.tsv) lists all 159 public indexes. These come from the migrated catalog, avoiding obsolete definitions in historical migrations and the concatenated bootstrap file. CI setup, shell SQL, demo seeds, migration backfills and the two scheduler jobs are outside the timed application sample. The static inventory is broader than the plan sample. Unmeasured observations below are leads, not speedup claims.

## Measurements

[Actual plan nodes](plans.tsv) use variant 0 for baseline and 1 for proposed. Request numbers are local to each case. Latency is median loopback HTTP time over 15 runs after two warmups, including body parsing and benchmark mapping. The client alternated variants except when the schema changed. Results exclude Next.js, Clerk, real internet latency, storage signing and downstream email work. Bytes are uncompressed response bodies summed over requests, excluding headers and uploads. The ownership and credential probes use array envelopes for both sides of single-row comparisons. Plan runs were separate from HTTP timing.

| Affected operation | Requests | ms before → after | Rows examined | Response bytes |
|---|---:|---:|---:|---:|
| Task parent ownership only | 4 → 1 | 18.121 → 3.497 | 601 → 1 | 838 → 47 |
| Client topic list, 20 topics | 7 → 1 | 28.499 → 20.983 | ~8,370 → ~4,181 | 464,317 → 7,849 |
| My Day brief tasks and contacts | 9 → 3 | 38.522 → 6.818 | 1,100 → 550 | 405,102 → 22,379 |
| Project page relation reads | 4 → 2 | 6.068 → 3.102 | 20 → 10 | 424 → 212 |
| Provider upsert | 1 → 1 | 2.532 → 3.057 | 0 → 0 scan rows, 1 conflict each | 487 → 150 |
| First workspace page | 1 → 1 | 11.950 → 8.592 | 2,770 → 100 | 87,316 → 85,916 |
| Hourly candidate discovery | 2 → 5 | 41.141 → 34.077 | 64,000 → 4,500 | 1,156,668 → 239,772 |
| Key, plan and preferences probes together | 3 → 3 | 4.015 → 4.149 | 3 → 3 | 279 → 279 |

Rows sum relation scan output and rows removed by filters or rechecks, multiplied by loops. Bitmap index nodes are excluded to avoid double counting. PostgreSQL rounds per-loop averages. These are logical tuple visits including repeated scans and RLS subplans, not distinct records, physical I/O or index entries. Parent buffer counts include children. A conflict probe inside ModifyTable is not a scan node. Credential latency rose in this run. The reason to narrow that response is to avoid sending the encrypted secret back. Topic page buffer visits **rose from 674 to 3,495** with correlated aggregates. The old flat client count also stopped at 1,000 notes with a 1,000-row REST cap. The new count was 2,770. Brief discovery rose from 876 to 6,271 block visits. It trades two potentially truncated lists for four keyset pages and an empty terminator. Test under deployed network latency and verify cron deadlines.

SQL-only results use EXPLAIN ANALYZE execution time. The area and topic tests ran each function 12 times, discarded the first and separately explained the inner predicate. Both produce zero client payload inside a trigger.

| SQL case | Median ms | Predicate rows | Other cost |
|---|---:|---:|---|
| Active area via project junction | 133.155 → 0.215 | 49,055 → 6 | 2,824 → 9 shared blocks |
| Active topic | 0.118 → 0.064 | 208 → 1 | 6 → 3 shared blocks |
| 500 settings inserts | 956.025 → 793.013 | 500 inputs each | 187,179 → 147,563 WAL bytes |
| 500 subscriptions | 8.979 → 6.308 | 500 inputs each | 166,799 → 131,716 WAL bytes |
| 500 API keys | 41.804 → 33.866 | 500 inputs each | 313,855 → 243,000 WAL bytes |

The duplicate-index trials used ten rolled-back batches with triggers on, first discarded, no RETURNING. WAL excludes commit. The three extra indexes occupied 3,145,728 bytes combined. Unique backing indexes served all three equality probes. Validate live catalog drift and DDL lock budget. The activity proposal intentionally stops changing parent updated_at on unchanged status. Area recent-activity ordering can therefore change. Review that behavior and concurrent child transitions before deployment.

## JSONB and indexes

* Workspace reads only need the workspace object. Its kind, task_id and project_id drive filtering. Existing unique expressions protect replay, succession and live slots. Keep those constraints. The 172,032-byte partial page index avoids sorting and supports the common tenant and time order across kinds. Deep offsets and selective scope filters can still walk many entries.
* In temporary projections of the fixture, a stored kind column reduced the decision filter from 0.363 to 0.312 ms for 56 matches. A stored JSONB timezone reduced the 10,000-preference projection from 9.539 to 8.179 ms. Median of 11 after one warmup, same temporary table for each pair. Non-null values averaged 8.2 and 21 bytes respectively before alignment. Avoid a table rewrite for that alone. The joined timezone lookup needs a 65,536-byte partial notification index and the existing unique settings key. Revisit typed columns if production repeatedly filters by kind, task, project or timezone and the additional write cost is justified.
* AI access reads multiple flags. Onboarding state includes drafts. Settings, note metadata and contact metadata also serve full edit or export contracts. Task history returns both snapshots. Task context discards result payloads but needs the draft body, recipient and contact for other actions. A conditional projection could help large result histories. Keep the canonical payload for replay comparison. Billing, audit and notification payloads are primarily event records. No frequent selective JSON predicate was found for those fields.
* The note and resource GIN indexes implement English full-text expressions. Current knowledge search issues substring ILIKE including resource reason. The fixture used idx_notes_user and idx_resources_user_status with and without GIN. For 100 isolated inserts with triggers disabled, removing GIN reduced WAL from 542,377 to 409,933 bytes for notes and 61,058 to 37,148 for resources. Median execution fell from 98.381 to 93.893 ms and 91.505 to 87.358 ms. Check external full-text clients and live index counters over a complete reporting period before dropping either. A prefix-only junction index can be smaller than its composite primary key. Keep these, reverse FK indexes, partial filters and slug indexes until workload evidence supports a change.

## Remaining review by path

| Path | Finding and decision |
|---|---|
| API authentication and limits | requireAuth and enforceApiKeyRequestPolicy each read AI settings. Paid-tier checks and a cold rate limiter can read the same subscription. validateApiKey touches last_used_at on each success. Request-scoped reuse and touch coalescing need revocation and timestamp freshness decisions. Keep the atomic rate counter, audit writes and entitlement checks. |
| Link endpoints | 38 preflight calls discard hydrated entities. The ID-only proposal retains both user and parent predicates. Follow-up mutation reads sometimes supply the response or recalculate status. Preserve those until return shapes and failure paths are covered. Contact and topic replace paths delete and reinsert complete junction sets, including unchanged links. A transactional diff must preserve roles, authorization and explicit clears. |
| Notes and resources | List, detail and related methods hydrate four or five junctions. getRelatedByNotebook loops over memberships, listNotebooks fetches duplicate labels and embedded owners, and expanded related results hydrate full topic and project lists for compact IDs. Knowledge search loads complete note bodies then returns excerpts. Preserve notebook ordering, per-group limits and JS Unicode slice behavior before moving extraction. Topic detail also requests the removed resources.project_id column and ignores errors. |
| Area, goal and project detail | Area detail loads global active lists and archived tasks, then hydrates links and recomputes rollups. Some global arrays feed the UI. Reconcile extra reverse area IDs with row caps and degraded requests before removing them. Goal detail embeds four full entities and queries note_projects for both coverage and hydration. Goal and project service rollups overlap server aggregation and SQL summaries. Compare secondary links, archive status and deduplication rules first. |
| Task, inbox and dashboard | Task routes apply several combined filters, sorting and pagination after the safety cap. Normal My Day still loads the complete task list. Task context asks for three name lists even when their IDs are empty and receives whole note bodies for 240-character excerpts. Dashboard due and focus lists can overlap. Exact HEAD counts do not transfer full rows. Four recent-activity queries intentionally tolerate partial failure. |
| Contacts and client lookups | Contact grouping by project starts from all visible links including an unused role. Follow-up filtering signs avatars and hydrates links for all contacts. Brief-specific reads avoid that work. Resource dialogs and contact options read whole visible junction maps. Generic contact log and goal-linked entity wildcards are consumer contracts until narrower callers are split out. |
| Workspace, settings, notifications | Project changes page user-wide revisions and work before intersecting task IDs. Pending and changes also load context used only by other views. Preferences repeat across layout, locale and date helpers. Keep per-user boundaries. Delivery uniqueness and current delivery outcome semantics must survive any batching. |
| Privacy, export, integrations and billing | Full exports intentionally return records. Deletion request mutations return full job rows even where callers need a subset. Table-by-table deletion and count probes are deliberate isolation and partial-failure boundaries. Billing event lookups protect idempotency. Retain credential decryption only on gateway retrieval. |
| SQL functions and triggers | Review unchanged progress writes and full task JSON conversion in recalc_project_progress, smart-priority fan-out, redundant API key limit preflight, and full rows held in workspace replay functions. Recurrence, provisioning, seeding and entity caps rely on atomic transactions and locks. Historical backfills and reconciliation scans are separate from per-request cost. |

Related open work at audit time includes #299 dashboard reads, #301 progress semantics, #305 delivery deduplication, #307 revision history, #308 note cascade, #309 inbox repair and #310 gateway buffering. Those changes are outside the baseline.

## Reproduction

Use a fresh disposable PostgreSQL 17.12 cluster on loopback port 55846. Install the role and auth SQL block from scripts/ci/verify-provisioning-rpc.sh and ops/selfhosted-postgres/initdb/30-schemas.sql. Apply ce1647b migrations in order except the two cron files, then scripts/db-audit/fixture.sql. This seed bypasses triggers during bulk loading and is unsuitable for a shared database. It models 10,000 accounts, 32,000 settings, 2,000 notification subscribers, 100 content owners, 32,700 notes, 16,350 resources, 2,000 topics, 1,199 tasks and a busy tenant with 200 tasks and 150 contacts. The distributions are synthetic and deliberately skewed.

Run PostgREST 12.2.3 on 127.0.0.1 port 55847 with db-plan-enabled true, db-tx-end rollback and no row cap. Use local-only JWTs with sub u1 and role authenticated or service_role. Set AUDIT_DISPOSABLE=yes, AUDIT_AUTHENTICATED and AUDIT_SERVICE_ROLE in the local shell. Never enable the plan endpoint on a public deployment. The credentials probe performs a synthetic upsert. Use only the disposable database.

1. Run `node scripts/db-audit/bench.mjs owner topics day project credentials`. Each comparison checks its result projection. The client uses the authenticated role for topics, project and credentials. Other cases use the service role.
2. Run `node scripts/db-audit/bench.mjs workspace brief lookups` with STAGE=0. In the disposable copy only, test the sibling lookup, workspace and brief migrations, reload the REST schema and repeat with STAGE=1. Compare ordered IDs and candidate timezones across runs. With SAVE_PLANS set, create an empty plans directory first. The checked-in TSV retains execution nodes, excluding literals. A separate 1,000-row cap trial verifies truncation. Timing comparisons use uncapped data.
3. For SQL exercises, install pg in a scratch copy, set AUDIT_PASSWORD to the local disposable password and run the scripts in scripts/db-audit from the repository root. Use the baseline schema for indexes.mjs and activity.mjs. Place the corresponding proposed migration files under supabase/migrations without applying them first. Both scripts test inside transactions. search.mjs isolates GIN overhead and jsonb.mjs compares temporary generated columns. Machine load, page locality, cache state and statistics affect the results.
