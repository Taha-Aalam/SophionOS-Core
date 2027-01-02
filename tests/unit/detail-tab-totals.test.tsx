import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { GoalDetailSection } from "@/components/entities/goal-detail-section";

it("reads only the active total and distinguishes zero from an uncounted tab", () => {
  const inactiveCount = vi.fn(() => 7);
  const tabs = [
    { value: "empty", label: "Empty", count: 0 },
    { value: "all", label: "All", get count() { return inactiveCount(); } },
    { value: "calendar", label: "Calendar" },
  ];
  const section = (activeTab: string) => renderToStaticMarkup(
    <GoalDetailSection id="tasks" entityType="tasks" tabs={tabs} activeTab={activeTab}
      onTabChange={vi.fn()} isLoading={false} emptyTitle="Empty" emptyDescription="">
      Tasks
    </GoalDetailSection>,
  );
  expect(section("empty")).toContain("0 total");
  expect(section("calendar")).not.toContain(" total");
  expect(inactiveCount).not.toHaveBeenCalled();
  expect(section("all")).toContain("7 total");
});
