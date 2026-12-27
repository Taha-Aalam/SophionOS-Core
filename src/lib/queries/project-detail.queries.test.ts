import { expect, it, vi } from "vitest";
import { serverFetchProjectByIdentifier } from "./project-detail.queries";

it.each([false, true])("reads each explicit link set once (area failure %s)", async (fail) => {
  const from = vi.fn((table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      maybeSingle: () => ({ data: { id: "p", area_id: "primary" } }),
      data: table === "goal_projects" ? [{ goal_id: "g" }]
        : table === "project_areas" && !fail ? [{ area_id: "secondary" }] : [],
      error: table === "project_areas" && fail ? { message: "offline" } : null,
    };
    return chain;
  });
  const detail = await serverFetchProjectByIdentifier({ from } as never, "u", "slug");
  expect(detail?.project.linkedAreaIds).toEqual(fail ? ["primary"] : ["primary", "secondary"]);
  expect(detail?.relations).toEqual(fail ? null : { area_ids: ["secondary"], goal_ids: ["g"] });
  for (const table of ["project_areas", "goal_projects"]) {
    expect(from.mock.calls.filter(([name]) => name === table)).toHaveLength(1);
  }
});
