/**
 * Live dual-user RLS matrix against a STAGING instance of the self-hosted
 * stack (Postgres + PostgREST + Clerk-JWT gateway) — NEVER production.
 * There is no GoTrue anywhere in this stack: both synthetic users are plain
 * HS256 JWTs signed by this script with the target's PGRST_JWT_SECRET.
 *
 * The gateway's Clerk branch needs a real RS256 Clerk token, but its
 * service_role branch forwards a valid HS256 token verbatim. Seeding and
 * teardown use that service_role path; the two user JWTs are minted here
 * with the claims PostgREST turns into request.jwt.claims:
 * iss "supabase", role "authenticated", sub a UUID.
 *
 * `auth.uid()` casts `sub` to uuid (initdb/30-schemas.sql), so the synthetic
 * Clerk-style ids user_rls_matrix_a/b are represented by deterministic
 * UUIDs; a non-UUID sub would make auth.uid() NULL and every assertion
 * vacuously pass.
 *
 * Required env (the three original names are unchanged; the next two supply
 * the signing key and the host-only PostgREST origin):
 *   RLS_MATRIX_SUPABASE_URL          gateway base URL of the staging stack
 *   RLS_MATRIX_ANON_KEY              anon key of that stack
 *   RLS_MATRIX_SERVICE_ROLE_KEY      service_role key of that stack
 *   RLS_MATRIX_JWT_SECRET            PGRST_JWT_SECRET of that stack
 *   RLS_MATRIX_POSTGREST_URL         host-only PostgREST origin of that stack
 *
 * Exit code: 0 only when every case passed. SKIPs are reported loudly but
 * do not fail the run (a table could not be seeded and was not exercised).
 *
 * Usage: pnpm exec tsx scripts/security/rls-matrix.ts
 */
import { createHmac, createHash, randomUUID } from "node:crypto";

// The matrix is schema-agnostic (columns are derived from the OpenAPI spec at
// runtime), so the client generic must stay loose.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = import("@supabase/supabase-js").SupabaseClient<any>;

const URL = process.env.RLS_MATRIX_SUPABASE_URL;
const ANON_KEY = process.env.RLS_MATRIX_ANON_KEY;
const SERVICE_ROLE_KEY = process.env.RLS_MATRIX_SERVICE_ROLE_KEY;
const JWT_SECRET = process.env.RLS_MATRIX_JWT_SECRET;
// The gateway forwards only service_role HS256 tokens; an HS256
// `authenticated` token is refused (falls through to Clerk and 401s). The
// matrix therefore speaks to PostgREST directly over a host-only address.
// RLS_MATRIX_SUPABASE_URL stays required as the gateway identity of the
// target; this names the PostgREST origin behind it.
const POSTGREST_URL = process.env.RLS_MATRIX_POSTGREST_URL;

if (!URL || !ANON_KEY || !SERVICE_ROLE_KEY || !JWT_SECRET || !POSTGREST_URL) {
  console.error(
    "rls-matrix requires RLS_MATRIX_SUPABASE_URL, RLS_MATRIX_ANON_KEY, " +
      "RLS_MATRIX_SERVICE_ROLE_KEY, RLS_MATRIX_JWT_SECRET and " +
      "RLS_MATRIX_POSTGREST_URL. Point them at a staging instance of the " +
      "self-hosted stack — NEVER at production.",
  );
  process.exit(2);
}

/** Mirrors gateway/src/server.mjs mint(): HS256, typ JWT, iat/exp, iss supabase. */
function mintHs256(claims: Record<string, unknown>, ttlSeconds: number): string {
  const b64 = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const head = b64({ alg: "HS256", typ: "JWT" });
  const now = Math.floor(Date.now() / 1000);
  const body = b64({
    iss: "supabase",
    iat: now,
    exp: now + ttlSeconds,
    ...claims,
  });
  const sig = createHmac("sha256", JWT_SECRET!)
    .update(`${head}.${body}`)
    .digest("base64url");
  return `${head}.${body}.${sig}`;
}

/** Deterministic UUID from a Clerk-style id: auth.uid() casts sub to uuid. */
function syntheticUuid(label: string): string {
  const hex = createHash("sha256").update(`rls-matrix-${label}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function main(): Promise<void> {
  const { createClient } = await import("@supabase/supabase-js");
  // Service-role client goes through the gateway (it accepts verified HS256
  // service_role tokens and strips /rest/v1). User clients talk to PostgREST
  // directly: the gateway only accepts real Clerk RS256 tokens for its
  // authenticated branch, and an HS256 authenticated token minted here would
  // be refused. Both endpoints are host-only on the scratch stack.
  const admin = createClient(URL!, SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  }) as unknown as Client;

  const PRIMARY_TABLES = [
    "areas",
    "goals",
    "projects",
    "tasks",
    "notes",
    "resources",
    "topics",
    "contacts",
  ];
  // Representative dual-ownership junctions spanning the primary entities.
  const JUNCTION_TABLES = [
    "goal_notes",
    "note_areas",
    "task_projects",
    "goal_tasks",
    "note_projects",
    "resource_projects",
    "task_resources",
    "topic_areas",
    "contact_goals",
  ];
  const USER_ID_COLUMNS = ["user_id", "clerk_user_id"];

  const results: Array<{ id: string; pass: boolean; skipped?: boolean; detail?: string }> = [];
  const record = (id: string, pass: boolean, skipped = false, detail?: string) =>
    results.push({ id, pass, skipped, detail });

  // --- OpenAPI: derive required (NOT NULL, no default) columns per table ---
  const restSpec = (await fetch(`${URL}/rest/v1/`, {
    headers: { apikey: SERVICE_ROLE_KEY!, authorization: `Bearer ${SERVICE_ROLE_KEY!}` },
  }).then((r) => r.json())) as {
    definitions?: Record<string, { required?: string[]; properties?: Record<string, { format?: string; type?: string }> }>;
  };

  // Column set per table, reused by teardown so a delete never names a
  // column the table does not have.
  const tableColumns = new Map<string, Set<string>>();
  for (const [table, def] of Object.entries(restSpec.definitions ?? {})) {
    tableColumns.set(table, new Set(Object.keys(def.properties ?? {})));
  }

  function syntheticRow(table: string, ownerId: string): Record<string, unknown> | null {
    const def = restSpec.definitions?.[table];
    if (!def?.properties) return null;
    const row: Record<string, unknown> = { id: randomUUID() };
    for (const [col, meta] of Object.entries(def.properties)) {
      if (USER_ID_COLUMNS.includes(col)) {
        row[col] = ownerId;
        continue;
      }
      if (col === "id") continue;
      const required = def.required?.includes(col) ?? false;
      const hasDefault = (meta as { default?: unknown }).default !== undefined;
      if (!required && !hasDefault && col !== "status") continue;
      const enumValues = (meta as { enum?: unknown[] }).enum;
      row[col] ??=
        Array.isArray(enumValues) && enumValues.length
          ? enumValues[0]
          : placeholder(meta.format ?? meta.type ?? "string");
    }
    return row;
  }

  function placeholder(kind: string): unknown {
    switch (kind) {
      case "uuid":
        return randomUUID();
      case "int":
      case "integer":
      case "bigint":
      case "numeric":
      case "number":
        return 0;
      case "boolean":
        return false;
      case "date-time":
      case "timestamp with time zone":
      case "timestamp without time zone":
        return new Date().toISOString();
      case "date":
        return new Date().toISOString().slice(0, 10);
      case "time":
      case "time with time zone":
      case "time without time zone":
        return "00:00:00";
      case "json":
      case "jsonb":
        return {};
      case "ARRAY":
        return [];
      default:
        return `rls-matrix-${Date.now()}`;
    }
  }

  // --- Synthetic users: HS256 JWTs, no GoTrue ---------------------------
  // sub is a deterministic UUID because auth.uid() casts sub to uuid
  // (initdb/30-schemas.sql); the Clerk-style label stays as an extra claim.
  const mkUser = (label: "attacker" | "victim") => {
    const clerkId = `user_rls_matrix_${label === "attacker" ? "a" : "b"}`;
    const authId = syntheticUuid(clerkId);
    const token = mintHs256({ sub: authId, clerk_user_id: clerkId, role: "authenticated" }, 900);
    const client = createClient(POSTGREST_URL!, token, {
      auth: { autoRefreshToken: false, persistSession: false },
    }) as unknown as Client;
    console.log(`synthetic user ${label}: ${clerkId} -> ${authId} (HS256, no GoTrue)`);
    return { authId, client, clerkId };
  };

  const attacker = mkUser("attacker");
  const victim = mkUser("victim");

  try {
    // --- Seed one row per primary table per user -------------------------
    const seeded: Record<string, Record<string, string>> = { attacker: {}, victim: {} };
    for (const table of PRIMARY_TABLES) {
      for (const [who, ctx] of [["attacker", attacker], ["victim", victim]] as const) {
        const row = syntheticRow(table, ctx.authId);
        if (!row) {
          record(`seed:${table}:${who}`, false, true, "no OpenAPI definition");
          continue;
        }
        const { data, error } = await ctx.client.from(table).insert(row).select("id").single();
        if (error || !data) {
          record(`seed:${table}:${who}`, false, true, `seed insert failed: ${error?.message}`);
        } else {
          seeded[who][table] = (data as { id: string }).id;
        }
      }
    }

    // --- Dual-user matrix: victim vs attacker rows on every table --------
    for (const table of PRIMARY_TABLES) {
      const aId = seeded.attacker[table];
      const vId = seeded.victim[table];
      if (!aId || !vId) continue; // seed skipped — cases recorded at seed time

      // SELECT: victim must not see attacker rows
      const sel = await victim.client.from(table).select("id").eq("id", aId);
      record(
        `select:${table}:victim-cannot-read-attacker`,
        !sel.error && (sel.data ?? []).length === 0,
        false,
        sel.error?.message,
      );

      // UPDATE: victim cannot modify attacker rows (victim-side readback)
      const tableCols = tableColumns.get(table);
      const updPayload = tableCols?.has("is_archived")
        ? { is_archived: true }
        : tableCols?.has("name")
          ? { name: "rls-matrix-update-probe" }
          : { updated_at: new Date().toISOString() };
      const upd = await victim.client.from(table).update(updPayload).eq("id", aId).select("id");
      record(
        `update:${table}:victim-cannot-modify-attacker`,
        !upd.error && (upd.data ?? []).length === 0,
        false,
        upd.error?.message,
      );
      const stillThere = await attacker.client.from(table).select("id").eq("id", aId).single();
      record(
        `update:${table}:attacker-row-intact`,
        !stillThere.error && stillThere.data?.id === aId,
      );

      // DELETE: victim cannot delete attacker rows
      const del = await victim.client.from(table).delete().eq("id", aId).select("id");
      record(
        `delete:${table}:victim-cannot-delete-attacker`,
        !del.error && (del.data ?? []).length === 0,
        false,
        del.error?.message,
      );
      const alive = await attacker.client.from(table).select("id").eq("id", aId).single();
      record(`delete:${table}:attacker-row-intact`, !alive.error && alive.data?.id === aId);
    }

    // --- Junction dual-ownership: cross-user pairing must fail -----------
    const pairs: Array<[string, string, string, string, string]> = [
      // junction, entityA, idColumnA, entityB, idColumnB
      ["goal_notes", "goals", "goal_id", "notes", "note_id"],
      ["note_areas", "notes", "note_id", "areas", "area_id"],
      ["task_projects", "tasks", "task_id", "projects", "project_id"],
      ["goal_tasks", "goals", "goal_id", "tasks", "task_id"],
      ["note_projects", "notes", "note_id", "projects", "project_id"],
      ["resource_projects", "resources", "resource_id", "projects", "project_id"],
      ["task_resources", "tasks", "task_id", "resources", "resource_id"],
      ["topic_areas", "topics", "topic_id", "areas", "area_id"],
      ["contact_goals", "contacts", "contact_id", "goals", "goal_id"],
    ];
    for (const [junction, entA, colA, entB, colB] of pairs) {
      const a = seeded.attacker[entA];
      const b = seeded.victim[entB];
      if (!a || !b) continue;
      // attacker tries to link its entity to the victim's entity
      const x = await attacker.client
        .from(junction)
        .insert({ [colA]: a, [colB]: b } as Record<string, unknown>)
        .select();
      record(
        `junction:${junction}:cross-tenant-insert-blocked`,
        !!x.error || (x.data ?? []).length === 0,
        false,
        x.error?.message,
      );
      // readback: the junction row must not exist
      const check = await admin
        .from(junction)
        .select("*")
        .eq(colA, a)
        .eq(colB, b);
      record(
        `junction:${junction}:no-row-created`,
        (check.data ?? []).length === 0,
        false,
        check.error?.message,
      );
    }

    // --- Anon visibility: anon key sees zero rows everywhere -------------
    const anon = createClient(POSTGREST_URL!, ANON_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    }) as unknown as Client;
    for (const table of PRIMARY_TABLES) {
      const res = await anon.from(table).select("id").limit(5);
      record(
        `anon:${table}:zero-rows`,
        !res.error && (res.data ?? []).length === 0,
        false,
        res.error?.message,
      );
    }
  } finally {
    // --- Teardown: delete synthetic rows via service_role, verify removal --
    // No auth.admin calls: the synthetic users are JWTs, not database users.
    const teardownDetail: string[] = [];
    for (const table of [...PRIMARY_TABLES, ...JUNCTION_TABLES]) {
      for (const { authId, clerkId } of [attacker, victim]) {
        const cols = tableColumns.get(table);
        for (const [col, value] of [
          ["user_id", authId],
          ["clerk_user_id", clerkId],
        ] as const) {
          if (cols && !cols.has(col)) continue;
          const { error } = await admin.from(table).delete().eq(col, value);
          if (error) teardownDetail.push(`${table}.${col}:${error.message}`);
        }
      }
    }
    // Verify: no seeded row remains under either synthetic id on any table.
    // Core-schema adaptation of the cloud port: Core's junction tables carry
    // composite keys and no id/user_id column (cloud's drifted onto id), so
    // the verify queries the same owner column the delete loop above used —
    // tableColumns is derived from the live OpenAPI spec. Assertion-free:
    // this only feeds the teardown log line.
    for (const table of [...PRIMARY_TABLES, ...JUNCTION_TABLES]) {
      const cols = tableColumns.get(table);
      for (const { authId, clerkId } of [attacker, victim]) {
        for (const [col, value] of [
          ["user_id", authId],
          ["clerk_user_id", clerkId],
        ] as const) {
          if (cols && !cols.has(col)) continue;
          const { data, error } = await admin.from(table).select("*").eq(col, value);
          if (error) teardownDetail.push(`${table}:verify:${error.message}`);
          else if ((data ?? []).length) teardownDetail.push(`${table}:STILL-PRESENT`);
        }
      }
    }
    console.log("teardown:", teardownDetail.length ? teardownDetail.join("; ") : "all synthetic rows removed");
  }

  // --- Report ------------------------------------------------------------
  const passed = results.filter((r) => r.pass && !r.skipped);
  const failed = results.filter((r) => !r.pass && !r.skipped);
  const skipped = results.filter((r) => r.skipped);
  console.log(`\nRLS matrix: ${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped`);
  for (const r of results) {
    const tag = r.skipped ? "SKIP" : r.pass ? "PASS" : "FAIL";
    console.log(`  [${tag}] ${r.id}${r.detail ? ` — ${r.detail}` : ""}`);
  }
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error("rls-matrix crashed:", err);
  process.exit(1);
});
