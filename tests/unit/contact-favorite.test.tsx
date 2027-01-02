// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { useContacts, useContactsByArea, useContactBySlug, useToggleContactFavorite } from "@/lib/hooks/use-contacts";

const { save, error } = vi.hoisted(() => ({ save: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error } }));
vi.mock("@/components/providers/auth-provider", () => ({ useAuth: () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/services/contact.service", () => ({
  contactService: {
    setFavorite: save,
    list: () => new Promise(() => {}),
    getBySlug: () => new Promise(() => {}),
  },
}));

function setup() {
  const client = new QueryClient();
  const a = { id: "a", favorite: false, name: "Alex" };
  client.setQueryData(["contacts", undefined], [a, { id: "b", favorite: false }]);
  client.setQueryData(["contacts", "slug", "alex"], a);
  client.setQueryData(["contacts", "by-area"], [{ areaId: "area", contacts: [a] }]);
  const { result } = renderHook(() => ({
    rows: useContacts().data!,
    slug: useContactBySlug("alex").data!,
    groups: useContactsByArea({ enabled: false }).data!,
    toggle: useToggleContactFavorite().mutate,
  }), {
    wrapper: ({ children }: { children: ReactNode }) =>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  return { client, result };
}

it("rolls back only the failed star across views, preserving edits and other stars", async () => {
  const first = Promise.withResolvers<unknown>();
  save.mockReset().mockReturnValueOnce(first.promise).mockResolvedValueOnce({ id: "b", favorite: true });
  const { client, result } = setup();
  act(() => result.current.toggle({ id: "a", favorite: true }));
  await waitFor(() => expect(result.current.slug.favorite).toBe(true));
  expect(result.current.groups[0].contacts[0].favorite).toBe(true);
  expect(result.current.rows[0].favorite).toBe(true);
  act(() => {
    client.setQueryData(["contacts", "slug", "alex"], { id: "a", name: "Renamed", favorite: false });
    result.current.toggle({ id: "b", favorite: true });
  });
  await waitFor(() => expect(result.current.slug.name).toBe("Renamed"));
  expect(result.current.slug.favorite).toBe(true);
  await waitFor(() => expect(client.isMutating()).toBe(1));
  first.reject(new Error("Offline"));
  await waitFor(() => expect(result.current.rows.map((row) => row.favorite)).toEqual([false, true]));
  expect(result.current.slug).toMatchObject({ name: "Renamed", favorite: false });
  expect(result.current.groups[0].contacts[0].favorite).toBe(false);
  expect(error).toHaveBeenCalledWith("Offline");
});

it("orders rapid reversals and falls back to the last confirmed choice", async () => {
  const first = Promise.withResolvers<unknown>();
  const second = Promise.withResolvers<unknown>();
  save.mockReset().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const { client, result } = setup();
  act(() => result.current.toggle({ id: "a", favorite: true }));
  await waitFor(() => expect(result.current.slug.favorite).toBe(true));
  act(() => result.current.toggle({ id: "a", favorite: false }));
  await waitFor(() => expect(result.current.slug.favorite).toBe(false));
  expect(save).toHaveBeenCalledTimes(1);
  first.resolve({ id: "a", favorite: true });
  await waitFor(() => expect(save).toHaveBeenLastCalledWith("u", "a", false));
  expect(result.current.slug.favorite).toBe(false);
  second.reject(new Error("Failed"));
  await waitFor(() => expect(client.isMutating()).toBe(0));
  await waitFor(() => expect(result.current.slug.favorite).toBe(true));
  expect(result.current.groups[0].contacts[0].favorite).toBe(true);
});