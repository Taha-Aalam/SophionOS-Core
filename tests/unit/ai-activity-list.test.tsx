// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { QueryProvider } from "@/components/providers/query-provider";
import { AiActivityList } from "@/components/settings/ai-activity-list";

vi.mock("@/components/providers/auth-provider", () => ({ useAuth: () => ({ user: { id: "u" } }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function response(action: string, totalPages = 1) {
  return Response.json({ data: {
    events: [{ id: action, action, occurred_at: "2026-01-01T00:00:00Z" }],
    pagination: { totalPages },
  } });
}

it("keeps filtered rows and pagination when a previous request finishes last", async () => {
  const old = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(response("new rows")));
  render(<QueryProvider><AiActivityList /></QueryProvider>);
  fireEvent.change(screen.getByLabelText("Filter"), { target: { value: "security" } });
  await screen.findByText(/new rows/);
  expect(vi.mocked(fetch).mock.calls[1][0]).toContain("eventType=security");
  await act(async () => old.resolve(response("old rows", 5)));
  expect(screen.queryByText(/old rows/)).toBeNull();
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
});

it("offers retry instead of showing unrelated rows on filter failure", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response("old rows"))
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(response("retried rows")));
  render(<QueryProvider><AiActivityList /></QueryProvider>);
  await screen.findByText(/old rows/);
  fireEvent.change(screen.getByLabelText("Filter"), { target: { value: "privacy" } });
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(screen.queryByText(/old rows/)).toBeNull();
  fireEvent.click(retry);
  await screen.findByText(/retried rows/);
});
