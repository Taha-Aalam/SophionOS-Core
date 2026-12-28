// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CommandPalette } from "@/components/layout/command-palette";
import { useUIStore } from "@/lib/stores/ui.store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ user: { id: "u1" } }),
}));

// Keep real dialogs, query hooks and cache deduplication. Only stub the I/O boundary.
const { list } = vi.hoisted(() => ({ list: vi.fn(async () => []) }));
vi.mock("@/lib/services/area.service", () => ({ areaService: { list } }));
vi.mock("@/lib/services/contact.service", () => ({ contactService: { list } }));
vi.mock("@/lib/services/goal.service", () => ({ goalService: { list } }));
vi.mock("@/lib/services/note.service", () => ({ noteService: { list } }));
vi.mock("@/lib/services/project.service", () => ({ projectService: { list } }));
vi.mock("@/lib/services/resource.service", () => ({ resourceService: { list } }));
vi.mock("@/lib/services/task.service", () => ({ taskService: { list } }));
vi.mock("@/lib/services/topic.service", () => ({
  topicService: { list, enrichWithCounts: async (topics: unknown[]) => topics },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useUIStore.setState({ commandPaletteOpen: false, commandPaletteIntent: false });
  list.mockReset();
});

it("starts list reads on first open and retains the same queries on reopen", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000, retry: false } } });
  render(<QueryClientProvider client={client}><CommandPalette /></QueryClientProvider>);

  // Simulate repeated invalidations while working elsewhere in the dashboard.
  for (let i = 0; i < 5; i++) {
    await act(async () => { await client.invalidateQueries(); });
  }
  expect(list).not.toHaveBeenCalled();

  const pending = Promise.withResolvers<never[]>();
  list.mockImplementation(() => pending.promise);
  fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
  expect(screen.getByPlaceholderText(/Search or create/i)).toBeInTheDocument();
  expect(list).toHaveBeenCalledTimes(8);

  // Search before even the first list has arrived.
  fireEvent.change(screen.getByPlaceholderText(/Search or create/i), { target: { value: "missing-xyz" } });
  expect(screen.getByText("Loading…")).toBeInTheDocument();
  await act(async () => { pending.resolve([]); });
  await waitFor(() => expect(screen.getByText(/No results/i)).toBeInTheDocument());
  const firstOpenReads = list.mock.calls.length;

  await act(async () => { useUIStore.getState().closeCommandPalette(); });
  await act(async () => { useUIStore.getState().openCommandPalette(); });
  expect(screen.getByPlaceholderText(/Search or create/i)).toBeInTheDocument();
  expect(list).toHaveBeenCalledTimes(firstOpenReads);
});

it("warms search without opening a dialog and retries just the failed source", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000, retry: false } } });
  list.mockRejectedValueOnce(new Error("Offline"));
  render(<QueryClientProvider client={client}><CommandPalette /></QueryClientProvider>);
  act(() => useUIStore.getState().setCommandPaletteIntent(true));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(8));
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => useUIStore.getState().openCommandPalette());
  fireEvent.change(screen.getByPlaceholderText(/Search or create/i), { target: { value: "missing-xyz" } });
  fireEvent.click(await screen.findByText(/Try again/));
  await waitFor(() => expect(screen.getByText(/No results/i)).toBeInTheDocument());
  expect(list).toHaveBeenCalledTimes(9);
});
