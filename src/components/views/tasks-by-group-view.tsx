"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import React, { useState } from "react";
import { ChevronRightIcon, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { TaskListItem } from "@/components/entities/task-list-item";
import { EmptyState } from "@/components/views/empty-state";
import { CheckSquare } from "lucide-react";
import type { Task } from "@/lib/types/domain.types";
import { getTaskLinkedAreaIds, getTaskLinkedProjectIds } from "@/lib/utils/tasks";

export interface TaskGroup {
  groupId: string;
  groupName: string;
  tasks: Task[];
}

interface TasksByGroupViewProps {
  groups: TaskGroup[];
  areaMap: Map<string, { name: string; icon?: string | null }>;
  goalMap: Map<string, { name: string }>;
  projectMap: Map<string, { name: string }>;
  onCompletionToggle: (id: string, isCompleted: boolean) => void;
  onFocusToggle: (id: string, focused: boolean) => void;
  onNameSave: (id: string, name: string) => void;
  onEdit: (task: Task) => void;
  onArchiveToggle: (task: Task) => void;
  onPermanentDelete?: (id: string) => void;
  onNewTask: (groupId: string) => void;
  getLinkedAreaNames: (task: Task) => string[];
  getLinkedAreaIcons: (task: Task) => (string | null)[];
  getLinkedGoalNames: (task: Task) => string[];
  getLinkedProjectNames?: (task: Task) => string[];
  emptyMessage?: string;
}

function CollapsibleTaskGroup({
  group,
  areaMap,
  goalMap: _goalMap,
  projectMap,
  onCompletionToggle,
  onFocusToggle,
  onNameSave,
  onEdit,
  onArchiveToggle,
  onPermanentDelete,
  onNewTask,
  getLinkedAreaNames,
  getLinkedAreaIcons,
  getLinkedGoalNames,
  getLinkedProjectNames,
}: {
  group: TaskGroup;
  areaMap: Map<string, { name: string; icon?: string | null }>;
  goalMap: Map<string, { name: string }>;
  projectMap: Map<string, { name: string }>;
  onCompletionToggle: (id: string, isCompleted: boolean) => void;
  onFocusToggle: (id: string, focused: boolean) => void;
  onNameSave: (id: string, name: string) => void;
  onEdit: (task: Task) => void;
  onArchiveToggle: (task: Task) => void;
  onPermanentDelete?: (id: string) => void;
  onNewTask: (groupId: string) => void;
  getLinkedAreaNames: (task: Task) => string[];
  getLinkedAreaIcons: (task: Task) => (string | null)[];
  getLinkedGoalNames: (task: Task) => string[];
  getLinkedProjectNames?: (task: Task) => string[];
}) {
  const { t } = useI18n();
  // The unassigned ("No Area/Goal/Project") group is collapsed by default;
  // real groups open by default.
  const [isOpen, setIsOpen] = useState(group.groupId !== "unassigned");

  return (
    <div className="mb-6">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        className="group/disclosure flex cursor-pointer items-center gap-2 text-start w-full px-1 py-2"
      >
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-aria-expanded/disclosure:rotate-90 rtl:group-aria-expanded/disclosure:-rotate-90" />
        <Badge variant="outline" className="text-xs font-medium">
          {group.groupName}
        </Badge>
        <span className="text-sm text-muted-foreground">
          {group.tasks.length} {group.tasks.length === 1 ? "task" : "tasks"}
        </span>
      </button>

      {isOpen && (
        <div className="rounded-lg border divide-y">
          {group.tasks.map((task) => (
            <TaskListItem
              key={task.id}
              task={task}
              areaName={(() => { const id = getTaskLinkedAreaIds(task)[0]; return id ? areaMap.get(id)?.name ?? null : null; })()}
              linkedAreaNames={getLinkedAreaNames(task)}
              linkedAreaIcons={getLinkedAreaIcons(task)}
              linkedGoalNames={getLinkedGoalNames(task)}
              projectName={(() => { const id = getTaskLinkedProjectIds(task)[0]; return id ? projectMap.get(id)?.name ?? null : null; })()}
              linkedProjectNames={getLinkedProjectNames?.(task)}
              onCompletionToggle={onCompletionToggle}
              onFocusToggle={onFocusToggle}
              onNameSave={onNameSave}
              onEdit={onEdit}
              onArchiveToggle={onArchiveToggle}
              onPermanentDelete={onPermanentDelete}
            />
          ))}
          {group.groupId !== "unassigned" && (
            <button
              onClick={() => onNewTask(group.groupId)}
              className="flex w-full items-center gap-2 px-4 py-3 text-sm text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              <Plus className="size-4" />
              {t("tasksByGroupView.newTask")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function TasksByGroupView({
  groups,
  areaMap,
  goalMap,
  projectMap,
  onCompletionToggle,
  onFocusToggle,
  onNameSave,
  onEdit,
  onArchiveToggle,
  onPermanentDelete,
  onNewTask,
  getLinkedAreaNames,
  getLinkedAreaIcons,
  getLinkedGoalNames,
  getLinkedProjectNames,
  emptyMessage,
}: TasksByGroupViewProps) {
  const { t } = useI18n();
  const emptyMessageText = emptyMessage ?? t("tasksByGroupView.noTasksInThisView");
  if (groups.length === 0 || groups.every((g) => g.tasks.length === 0)) {
    return (
      <EmptyState
        icon={CheckSquare}
        title={t("tasks.empty.all.title")}
        description={emptyMessageText}
      />
    );
  }

  return (
    <div className="px-6 py-4">
      {groups.map((group) => (
        <CollapsibleTaskGroup
          key={group.groupId}
          group={group}
          areaMap={areaMap}
          goalMap={goalMap}
          projectMap={projectMap}
          onCompletionToggle={onCompletionToggle}
          onFocusToggle={onFocusToggle}
          onNameSave={onNameSave}
          onEdit={onEdit}
          onArchiveToggle={onArchiveToggle}
          onPermanentDelete={onPermanentDelete}
          onNewTask={onNewTask}
          getLinkedAreaNames={getLinkedAreaNames}
          getLinkedAreaIcons={getLinkedAreaIcons}
          getLinkedGoalNames={getLinkedGoalNames}
          getLinkedProjectNames={getLinkedProjectNames}
        />
      ))}
    </div>
  );
}