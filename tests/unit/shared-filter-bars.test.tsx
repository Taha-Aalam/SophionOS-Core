// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NotesFilterBar } from "@/components/filters/notes-filter-bar";
import { ResourcesFilterBar } from "@/components/filters/resources-filter-bar";
import { TasksFilterBar } from "@/components/filters/tasks-filter-bar";

it.each([NotesFilterBar, ResourcesFilterBar, TasksFilterBar])(
  "%s keeps search independent when clearing the area filter",
  (FilterBar) => {
    const props = {
      search: "report", areas: [{ id: "a", name: "Work" }], areaIds: ["a"],
      status: "", type: "", priority: "", notebook: "", goals: [], projects: [],
      tasks: [], topics: [], notebooks: [], goalIds: [], projectIds: [], taskIds: [], topicIds: [],
      onSearchChange: vi.fn(), onAreaIdsChange: vi.fn(), onGoalIdsChange: vi.fn(),
      onProjectIdsChange: vi.fn(), onTaskIdsChange: vi.fn(), onTopicIdsChange: vi.fn(),
      onStatusChange: vi.fn(), onTypeChange: vi.fn(), onPriorityChange: vi.fn(), onNotebookChange: vi.fn(),
    };
    render(<FilterBar {...props} />);
    expect(screen.getByText("Work")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(props.onAreaIdsChange).toHaveBeenCalledWith([]);
    expect(props.onSearchChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toHaveValue("report");
  },
);
