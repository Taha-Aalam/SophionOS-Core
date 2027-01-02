// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { InboxBackfillProvider } from "@/components/providers/inbox-backfill-provider";

// Mock the auth provider so we don't need a real user.
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ user: { id: "test-user" } }),
}));

// Use hoisted mocks so we can assert on them after the test.
const { taskBackfill, projectBackfill, noteBackfill, resourceBackfill } = vi.hoisted(() => ({
  taskBackfill: vi.fn().mockResolvedValue(0),
  projectBackfill: vi.fn().mockResolvedValue(0),
  noteBackfill: vi.fn().mockResolvedValue(0),
  resourceBackfill: vi.fn().mockResolvedValue(0),
}));

vi.mock("@/lib/services/note.service", () => ({
  noteService: { backfillStaleStatuses: noteBackfill },
}));
vi.mock("@/lib/services/project.service", () => ({
  projectService: { backfillStaleStatuses: projectBackfill },
}));
vi.mock("@/lib/services/task.service", () => ({
  taskService: { backfillStaleStatuses: taskBackfill },
}));
vi.mock("@/lib/services/resource.service", () => ({
  resourceService: { backfillStaleStatuses: resourceBackfill },
}));

describe("InboxBackfillProvider", () => {
  it("renders its children without crashing", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <InboxBackfillProvider>{children}</InboxBackfillProvider>
      </QueryClientProvider>
    );
    const { container } = render(<div>hello</div>, { wrapper });
    expect(container.textContent).toBe("hello");
  });

  it("invokes the backfill services once on mount", async () => {
    taskBackfill.mockClear();
    projectBackfill.mockClear();
    noteBackfill.mockClear();
    resourceBackfill.mockClear();

    // The provider's on-mount effect is gated by a sessionStorage flag;
    // clear it so we don't inherit a flag from a prior run.
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.removeItem("inbox-backfill:v3:test-user");
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <InboxBackfillProvider>{children}</InboxBackfillProvider>
      </QueryClientProvider>
    );
    render(<div>placeholder</div>, { wrapper });

    await waitFor(() => {
      expect(taskBackfill).toHaveBeenCalled();
    });
    expect(projectBackfill).toHaveBeenCalled();
    expect(noteBackfill).toHaveBeenCalled();
    expect(resourceBackfill).toHaveBeenCalled();
  });
});


it("queues a trailing sweep for writes during a slow run and refreshes partial successes", async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<number>();
  taskBackfill.mockClear().mockReturnValueOnce(pending.promise);
  projectBackfill.mockRejectedValueOnce(new Error("offline"));
  window.sessionStorage.clear();
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const view = render(
    <QueryClientProvider client={client}>
      <InboxBackfillProvider>inbox</InboxBackfillProvider>
    </QueryClientProvider>,
  );
  try {
    await client.getMutationCache().build(client, { mutationFn: async () => 1 }).execute(undefined);
    await vi.advanceTimersByTimeAsync(1000);
    expect(taskBackfill).toHaveBeenCalledTimes(1);
    // A second write before the queued pass starts needs no third pass.
    await client.getMutationCache().build(client, { mutationFn: async () => 2 }).execute(undefined);
    // A rejected service can have committed earlier batches.
    pending.resolve(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect.soft(taskBackfill).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["tasks"] });
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it("keeps the completed sweep marker scoped to one account", async () => {
  taskBackfill.mockClear();
  window.sessionStorage.clear();
  window.sessionStorage.setItem("inbox-backfill:v3:someone-else", "1");
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <InboxBackfillProvider>inbox</InboxBackfillProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(window.sessionStorage.getItem("inbox-backfill:v3:test-user")).toBe("1"));
  expect(taskBackfill).toHaveBeenCalledWith("test-user");
});
