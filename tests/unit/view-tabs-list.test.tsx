// @vitest-environment jsdom
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { Tabs, TabsTrigger } from "@/components/ui/tabs";
import { ViewTabsList } from "@/components/views/view-tabs-list";

function Views() {
  const [value, change] = useState("All");
  return (
    <Tabs value={value} onValueChange={change}>
      <ViewTabsList value={value} onViewChange={change}>
        {["All", "Inbox", "Upcoming", "Calendar", "Archive"].map((name) => (
          <TabsTrigger key={name} value={name}>{name}</TabsTrigger>
        ))}
      </ViewTabsList>
    </Tabs>
  );
}

it("keeps the selected view visible and lets All reset it", async () => {
  const user = userEvent.setup();
  render(<Views />);
  expect(screen.getAllByRole("tab")).toHaveLength(3);
  for (const name of ["Calendar", "Archive"]) {
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(await screen.findByRole("menuitem", { name }));
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe(name);
  }
  await user.click(screen.getByRole("tab", { name: "All" }));
  expect(screen.getAllByRole("tab")).toHaveLength(3);
});
