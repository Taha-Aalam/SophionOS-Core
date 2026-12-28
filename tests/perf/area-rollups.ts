/** Run with pnpm exec tsx tests/perf/area-rollups.ts on either revision. */
import { randomUUID } from "node:crypto";
import type { Area, Goal, Note, Project, Resource, Task } from "@/lib/types/domain.types";
import * as areas from "@/lib/utils/areas";

function workload(count: number, scale: number, dense: boolean) {
  const ids = Array.from({ length: count }, () => randomUUID());
  function rows(size: number) {
    return Array.from({ length: size }, (_, i) => ({
      id: randomUUID(),
      area_id: ids[i % count],
      linkedAreaIds: dense ? ids.slice() : i % 5 === 0 ? [ids[i % count], ids[(i + 1) % count]] : [],
      is_archived: i % 11 === 0,
      is_completed: i % 4 === 0,
      status: i % 4 === 0 ? "completed" : "active",
    }));
  }
  return {
    areas: ids.map((id) => ({ id })) as Area[],
    goals: rows(10 * scale) as Goal[],
    projects: rows(25 * scale) as Project[],
    tasks: rows(250 * scale) as Task[],
    notes: rows(125 * scale) as Note[],
    resources: rows(75 * scale) as Resource[],
  };
}

for (const [label, input] of [
  ["single area", workload(1, 1, false)],
  ["12 areas, 485 items", workload(12, 1, false)],
  ["100 areas, 1940 items", workload(100, 4, false)],
  ["500 areas, 1940 items", workload(500, 4, false)],
  ["2000 areas, 1940 items", workload(2000, 4, false)],
  ["100 areas, 1940 items, all linked", workload(100, 4, true)],
] as const) {
  const { areas: requested, ...entities } = input;
  const run = () => "getAreaRollupsById" in areas
    ? areas.getAreaRollupsById(requested, entities)
    : new Map(requested.map(({ id }) => [id, areas.getAreaRollups({ areaId: id, ...entities })]));
  const samples: number[] = [];
  for (let i = 0; i < 26; i++) {
    const start = performance.now();
    const result = run();
    if (i >= 5) samples.push(performance.now() - start);
    if (result.size !== requested.length) throw new Error("Missing rollups");
  }
  samples.sort((a, b) => a - b);
  console.log(label, "median ms", samples[10].toFixed(3), "p95", samples[19].toFixed(3));
}
