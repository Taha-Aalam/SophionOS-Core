// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import NewNotePage from "@/app/(dashboard)/notes/new/page";
import InboxPage from "@/app/(dashboard)/inbox/page";

const { push, create, retry, pending, projects } = vi.hoisted(() => ({
  projects: vi.fn(() => ({ isLoading: true })),
  push: vi.fn(),
  create: vi.fn(),
  retry: vi.fn(),
  pending: () => new Promise<never>(() => {}),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams("areaId=a1&returnTo=%2Finbox"),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/providers/auth-provider", () => ({ useAuth: () => ({ user: { id: "user" } }) }));
vi.mock("@/lib/services/note.service", () => ({
  noteService: { create, listTypes: pending, listNotebooks: pending },
}));
vi.mock("@/lib/services/project.service", () => ({ projectService: { list: pending } }));
vi.mock("@/lib/services/task.service", () => ({ taskService: { list: pending } }));
vi.mock("@/lib/services/area.service", () => ({ areaService: { list: pending } }));
vi.mock("@/lib/services/goal.service", () => ({ goalService: { list: pending } }));
vi.mock("@/lib/services/topic.service", () => ({ topicService: { list: pending } }));
vi.mock("@/lib/hooks/use-inbox", () => ({
  useInboxProjects: projects,
  useInboxTasks: () => ({ data: [] }),
  useInboxNotes: () => ({ data: [{ id: "n", name: "Available note", created_at: new Date().toISOString() }] }),
  useInboxResources: () => ({ isError: true, refetch: retry }),
}));

it("keeps the draft through a failed write and navigates before refreshes finish", async () => {
  const client = new QueryClient();
  vi.spyOn(client, "invalidateQueries").mockImplementation(pending);
  create.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ id: "n", slug: "draft" });
  render(<QueryClientProvider client={client}><NewNotePage /></QueryClientProvider>);
  expect(screen.getByRole("button", { name: "Favorite" })).toBeEnabled();
  const title = screen.getByPlaceholderText("Note title");
  fireEvent.change(title, { target: { value: "Draft" } });
  const save = screen.getByRole("button", { name: "Save Note" });
  fireEvent.click(save);
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(save).toBeEnabled());
  expect(push).not.toHaveBeenCalled();
  expect(title).toHaveValue("Draft");
  fireEvent.click(save);
  await waitFor(() => expect(push).toHaveBeenCalledWith("/notes/draft?returnTo=%2Finbox"));
  expect(create).toHaveBeenLastCalledWith("user", expect.objectContaining({ name: "Draft", area_ids: ["a1"] }));
  expect(client.invalidateQueries).toHaveBeenCalled();
});

it.each([true, false])("keeps ready inbox rows on partial failure (projects loading %s)", (isLoading) => {
  retry.mockClear();
  projects.mockReturnValue({ isLoading });
  render(<QueryClientProvider client={new QueryClient()}><InboxPage /></QueryClientProvider>);
  expect(screen.getByText("Available note")).toBeVisible();
  expect(screen.getByRole("button", { name: "Process Available note" })).toBeDisabled();
  expect(screen.queryByText("Inbox zero")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();
});