// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { useUpdateProjectStatus, useDeleteProject } from "@/lib/hooks/use-projects";

const update = vi.fn();
vi.mock("@/components/providers/auth-provider", () => ({ useAuth: () => ({ user: { id: "user" } }) }));
vi.mock("@/lib/services/project.service", () => ({
  projectService: { update: (...args: unknown[]) => update(...args), delete: async () => {} },
}));

const key = ["projects", { status: "all" }];
const rows = [{ id: "a", status: "planning" }, { id: "b", status: "planning" }];
const client = new QueryClient();
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

it("orders reversals per card while another card fails independently", async () => {
  client.setQueryData(key, rows);
  client.setQueryData(["projects", "slug-a"], rows[0]);
  let finish!: () => void;
  update.mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve({ status: "active" });
  })).mockRejectedValueOnce(new Error("503")).mockResolvedValueOnce({ status: "planning" });
  const { result } = renderHook(useUpdateProjectStatus, { wrapper });
  act(() => {
    result.current.mutate({ id: "a", status: "active" });
    result.current.mutate({ id: "b", status: "active" });
    result.current.mutate({ id: "a", status: "planning" });
  });
  await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  expect(update.mock.calls[1][1]).toBe("b");
  await waitFor(() => expect(client.getQueryData(key)).toEqual(rows));
  finish();
  await waitFor(() => expect(update).toHaveBeenCalledTimes(3));
  expect(client.getQueryData(["projects", "slug-a"])).toEqual(rows[0]);
});

it("restores the confirmed status when only a parent detail is cached", async () => {
  client.clear();
  const key = ["area-detail", "area"];
  client.setQueryData(key, { projects: rows });
  update.mockRejectedValueOnce(new Error("503"));
  const { result } = renderHook(useUpdateProjectStatus, { wrapper });
  act(() => result.current.mutate({ id: "a", status: "active" }));
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(client.getQueryData(key)).toEqual({ projects: rows });
});

it("evicts deleted projects by id and slug without dropping siblings", async () => {
  client.setQueryData(key, rows);
  for (const alias of ["a", "slug-a"]) client.setQueryData(["projects", alias], rows[0]);
  const { result } = renderHook(useDeleteProject, { wrapper });
  await act(() => result.current.mutateAsync("a"));
  expect(client.getQueryData(key)).toEqual([rows[1]]);
  for (const alias of ["a", "slug-a"]) expect(client.getQueryData(["projects", alias])).toBeUndefined();
});
