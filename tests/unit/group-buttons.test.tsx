// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ContactsByCategoryView } from "@/components/views/contacts-by-category-view";
import { NotesByGroupView } from "@/components/views/notes-by-group-view";
import type { Note } from "@/lib/types/domain.types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

it("keeps keyboard creation separate from the category toggle", async () => {
  const user = userEvent.setup();
  const create = vi.fn();
  const section = { id: "group:Client", label: "Client", createLabel: "New client", contacts: [] };
  render(<ContactsByCategoryView sections={[section]} onCreateInSection={create}
    onEdit={vi.fn()} onDelete={vi.fn()} onToggleFavorite={vi.fn()} onArchive={vi.fn()} />);
  const toggle = screen.getByRole("button", { name: /Client\s*0/ });
  const add = screen.getByTitle("New client");
  add.focus();
  await user.keyboard("{Enter}");
  expect(create).toHaveBeenCalledExactlyOnceWith(section);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(toggle).not.toContainElement(add);
});

it("keeps unassigned rows unmounted until the native button opens the group", async () => {
  const user = userEvent.setup();
  const renderNote = vi.fn(() => "Draft");
  render(<NotesByGroupView groups={[{
    groupId: "unassigned", groupName: "Unassigned", notes: [{ id: "1" } as Note],
  }]} renderNote={renderNote} />);
  const toggle = screen.getByRole("button", { name: /Unassigned/ });
  expect(toggle.tagName).toBe("BUTTON");
  // The shared RTL rule mirrors the right chevron before rotation.
  expect(toggle.querySelector("svg")).toHaveClass("rtl:group-aria-expanded/disclosure:-rotate-90");
  expect(renderNote).not.toHaveBeenCalled();
  toggle.focus();
  await user.keyboard(" ");
  expect(screen.getByText("Draft")).toBeVisible();
  await user.keyboard("{Enter}");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Draft")).toBeNull();
  expect(toggle).toHaveFocus();
});
