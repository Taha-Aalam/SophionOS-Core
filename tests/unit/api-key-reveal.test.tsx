// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AiAccessCard } from "@/components/settings/ai-access-card";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps a single creation open until the key is shown, even if subsequent reads fail", async () => {
  const post = Promise.withResolvers<Response>();
  let reads = 0;
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === "POST") return post.promise;
    if (url.endsWith("api-keys")) return Promise.resolve(Response.json({ data: [] }));
    if (++reads > 1) return Promise.reject(new Error("offline"));
    return Promise.resolve(Response.json({ data: { ai_access_enabled: true, keys: [] } }));
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<AiAccessCard />);
  fireEvent.click(await screen.findByRole("button", { name: "Create new key" }));
  fireEvent.change(await screen.findByLabelText("Label"), { target: { value: "Laptop" } });
  const create = screen.getByRole("button", { name: "Create key" });
  fireEvent.click(create);
  fireEvent.click(create);
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await act(async () => post.resolve(Response.json({ data: {
    key: "one-time-value", record: { id: "k", name: "Laptop", access_mode: "read_only" },
  } })));
  await screen.findByText("one-time-value");
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(await screen.findByRole("button", { name: "Create new key" }));
  expect(await screen.findByLabelText("Label")).toHaveValue("");
  expect(screen.queryByText("one-time-value")).toBeNull();
});
