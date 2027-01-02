// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { Topbar } from "@/components/layout/topbar";
import { useUIStore } from "@/lib/stores/ui.store";

const profile = vi.hoisted(() => vi.fn(() => null));
vi.mock("@/components/layout/profile-dropdown", () => ({ ProfileDropdown: profile }));
vi.mock("next/navigation", () => ({ usePathname: () => "/projects/alpha" }));

it("updates the breadcrumb without rendering the profile on title, palette or drawer changes", () => {
  render(<Topbar />);
  act(() => useUIStore.getState().setPageTitle("Project Alpha"));
  expect(screen.getByText("Project Alpha")).toBeInTheDocument();
  act(() => useUIStore.getState().toggleCommandPalette());
  fireEvent.click(screen.getByRole("button", { name: /open navigation menu/i }));
  expect(useUIStore.getState().isMobileNavOpen).toBe(true);
  expect(profile).toHaveBeenCalledTimes(1);
});
