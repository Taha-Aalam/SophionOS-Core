import { expect, it } from "vitest";
import { createAdminClient } from "@/lib/supabase/admin";
import { DIMENSIONS } from "../../packages/mcp-server/src/interview";

it.skipIf(process.env.SOPHIONOS_LOCAL_MCP_TEST !== "1")("serializes conflicting interview mutations and replays successful changes", async () => {
  expect(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname).toBe("127.0.0.1");
  const db = createAdminClient();
  const user_id = "user_" + crypto.randomUUID();
  const call = async (action: string, input: object, id: string | null = null) => {
    const { data } = await db.rpc("mutate_interview_session", {
      p_user: user_id, p_id: id, p_action: action, p_input: input,
    }).throwOnError();
    return data;
  };
  const start = (kind = "interview") => call("start", { kind });
  try {
    await db.from("subscriptions").insert({ user_id, tier: "pro", status: "active" }).throwOnError();
    const starts = await Promise.all([start(), start()]);
    expect(starts.map(s => s.resumed).sort()).toEqual([false, true]);
    const { id } = starts[0];
    expect(starts[1].id).toBe(id);
    expect((await start("consultation")).error.code).toBe("INTERVIEW_REQUIRED");
    const turn = { expected_turn_count: 0, q: "When?", a: "Today", dimension: DIMENSIONS[0] };
    const tries = [turn, { ...turn, a: "Yesterday" }];
    const outcomes = await Promise.all(tries.map(t => call("turn", t, id)));
    const winner = outcomes.findIndex(s => s.turn_count === 1);
    expect(outcomes[1 - winner].error.code).toBe("SESSION_CHANGED");
    expect(await call("turn", tries[winner], id)).toMatchObject({ ...outcomes[winner], replayed: true });
    const report = {
      expected_turn_count: 0, final_report: "Private",
      self_check: { dimensions_covered: DIMENSIONS.slice(0, 2), dimensions_skipped: DIMENSIONS.slice(2),
        key_contradictions_probed: 0, user_hesitations_explored: 0, open_risks: [], recommended_focus_areas: [] },
    };
    const finish = (expected_turn_count: number) => call("finalize", { ...report, expected_turn_count }, id);
    expect((await finish(0)).error.code).toBe("SESSION_CHANGED");
    expect((await finish(1)).error.code).toBe("COVERAGE_MISMATCH");
    for (const [index, dimension] of DIMENSIONS.entries()) {
      if (index) await call("turn", { ...turn, dimension, expected_turn_count: index, a: null }, id);
    }
    expect((await finish(8)).error.code).toBe("COVERAGE_MISMATCH");
    await call("turn", { ...turn, expected_turn_count: 8, dimension: DIMENSIONS[1] }, id);
    const [completed, concurrentStart] = await Promise.all([finish(9), start()]);
    expect(completed.completed_at).toBeTruthy();
    if (concurrentStart.resumed) expect(concurrentStart.id).toBe(id);
    else expect(concurrentStart.error.code).toBe("INTERVIEW_ALREADY_COMPLETED");
    expect(await finish(9)).toMatchObject({ ...completed, replayed: true });
    const edit = await call("finalize", { ...report, expected_turn_count: 9, final_report: "Edited" }, id);
    expect(edit.error.code).toBe("SESSION_NOT_ACTIVE");
    expect((await start()).error.code).toBe("INTERVIEW_ALREADY_COMPLETED");
    const consult = await start("consultation");
    expect(consult.interview_context).toEqual({ ...completed, self_check: report.self_check, final_report: "Private" });
    const abandon = () => call("abandon", { confirmed: true, expected_turn_count: 0 }, consult.id);
    expect((await abandon()).status).toBe("abandoned");
    expect((await abandon()).replayed).toBe(true);
    const next = await start("consultation");
    expect(next.id).not.toBe(consult.id);
    for (const [index, dimension] of DIMENSIONS.entries()) {
      await call("turn", { ...turn, dimension, expected_turn_count: index, a: index < 2 ? "yes" : null }, next.id);
    }
    const terminal = await Promise.all([
      call("finalize", { ...report, expected_turn_count: 8 }, next.id),
      call("abandon", { expected_turn_count: 8, confirmed: true }, next.id),
    ]);
    expect(terminal.filter(t => t.error?.code === "SESSION_NOT_ACTIVE")).toHaveLength(1);
    if (terminal[0].completed_at) expect((await start("consultation")).error.code).toBe("CONSULT_RATE_LIMITED");
    else expect((await start("consultation")).id).not.toBe(next.id);
  } finally {
    for (const table of ["interview_sessions", "subscriptions"])
      await db.from(table).delete().eq("user_id", user_id).throwOnError();
  }
});
