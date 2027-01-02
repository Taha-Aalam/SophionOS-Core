// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryProvider } from "@/components/providers/query-provider";
import { NotificationBell } from "@/components/notifications/notification-bell";
import en from "@/lib/i18n/dictionary";

let owner = "alice";
vi.mock("@/components/providers/auth-provider", () => ({ useAuth: () => ({ user: { id: owner } }) }));
vi.mock("@/components/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: keyof typeof en) => en[key], formatDate: () => "Jan 1" }),
}));
const reminder = { id: crypto.randomUUID(), kind: "interview_resume_reminder",
  session_kind: "consultation", read_at: null, created_at: new Date().toISOString() };
const request = vi.fn();
const tree = () => <QueryProvider><NotificationBell /></QueryProvider>;

beforeEach(() => {
  owner = "alice";
  request.mockReset().mockImplementation(async () => Response.json({ data: [reminder] }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(["consultation", "interview"])("opens the %s command by keyboard and returns focus", async kind => {
  const user = userEvent.setup();
  request.mockImplementation(async () => Response.json({ data: [{ ...reminder, session_kind: kind }] }));
  render(tree());
  const trigger = await screen.findByRole("button", { name: /Notifications.*unread/ });
  trigger.focus();
  await user.keyboard("{Enter}");
  const open = await screen.findByRole("button", { name: "Resume your " + kind });
  await waitFor(() => expect(screen.getByText("Notifications")).toHaveFocus());
  await user.keyboard("{Tab}");
  expect(open).toHaveFocus();
  await user.keyboard("{Enter}");
  const command = kind === "consultation" ? "/sophion-consult" : "/sophion-interview";
  expect(await screen.findByText(command)).toBeVisible();
  expect(screen.getByText(new RegExp("Resume my SophionOS " + kind))).toBeVisible();
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Denied"));
  await user.click(screen.getByRole("button", { name: "Copy command" }));
  expect(await screen.findByText(/Select and copy manually/)).toBeVisible();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(request.mock.calls.every(([path]) => path.startsWith("/api/v1/user/notifications"))).toBe(true);
});

it("rechecks stale suggestions before showing a command and keeps the report link", async () => {
  const user = userEvent.setup();
  const item = { ...reminder, kind: "interview_suggest", session_kind: "interview" };
  request.mockImplementation(async () => Response.json({ data: [item] }));
  render(tree());
  await user.click(await screen.findByRole("button", { name: /Notifications.*unread/ }));
  const open = await screen.findByRole("button", { name: "Start your first interview" });
  request.mockImplementation(async () => Response.json({ data: [] }));
  await user.click(open);
  expect(await screen.findByText("This reminder is no longer active.")).toBeVisible();
  expect(screen.queryByText("/sophion-interview")).toBeNull();
  expect(screen.getByRole("link", { name: /reports/ })).toHaveAttribute("href", "/interviews");
});

it("retries failed reads and writes and refreshes the empty state after dismissal", async () => {
  const user = userEvent.setup();
  let read = false, dismissed = false, online = false;
  request.mockImplementation(async (_url, init) => {
    if (!online) return new Response(null, { status: 503 });
    if (init.method === "PATCH") {
      const { action } = JSON.parse(init.body);
      if (action === "read") read = true;
      if (action === "dismiss") dismissed = true;
      return Response.json({ data: { id: reminder.id } });
    }
    return Response.json({ data: dismissed ? [] : [{ ...reminder, read_at: read ? reminder.created_at : null }] });
  });
  render(tree());
  await user.click(screen.getByRole("button", { name: "Notifications" }));
  const retry = await screen.findByRole("button", { name: "Try again" });
  online = true;
  await user.click(retry);
  await user.click(await screen.findByRole("button", { name: "Mark as read" }));
  await waitFor(() => expect(screen.queryByText("Unread")).toBeNull());
  online = false;
  await user.click(await screen.findByRole("button", { name: "Dismiss" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t save");
  online = true;
  await user.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(await screen.findByText("No reminders right now.")).toBeVisible();
  expect(screen.getByRole("link", { name: /reports/ })).toHaveAttribute("href", "/interviews");
});

it("clears the previous account’s dialog while the new account loads", async () => {
  const user = userEvent.setup();
  const view = render(tree());
  await user.click(await screen.findByRole("button", { name: /Notifications.*unread/ }));
  await user.click(await screen.findByRole("button", { name: "Resume your consultation" }));
  await screen.findByText("/sophion-consult");
  owner = "bob";
  request.mockImplementation(() => new Promise(() => {}));
  view.rerender(tree());
  expect(screen.queryByText("/sophion-consult")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Notifications" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Loading");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.getByRole("button", { name: "Notifications" })).toHaveFocus());
});

it("ignores a late clipboard result after reopening the same reminder", async () => {
  const user = userEvent.setup();
  const copy = Promise.withResolvers<void>();
  vi.spyOn(navigator.clipboard, "writeText").mockReturnValueOnce(copy.promise);
  render(tree());
  const trigger = await screen.findByRole("button", { name: /Notifications.*unread/ });
  async function openReminder() {
    await user.click(trigger);
    await user.click(await screen.findByRole("button", { name: "Resume your consultation" }));
    await screen.findByText("/sophion-consult");
  }
  await openReminder();
  await user.click(screen.getByRole("button", { name: "Copy command" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(trigger).toHaveFocus());
  await openReminder();
  await act(async () => copy.resolve());
  expect(screen.queryByText(en["bell.copied"])).toBeNull();
});
