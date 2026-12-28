"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { memo } from "react";
import { parseISO } from "date-fns";
import {
  Calendar,
  Map,
  Ellipsis,
  Star,
} from "lucide-react";

import { FolderOpenIcon, RocketIcon } from "@/components/icons";

import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Task } from "@/lib/types/domain.types";
import { cn } from "@/lib/utils";

import { DeleteEntityPopover } from "./delete-entity-popover";
import { PriorityBadge } from "./priority-badge";
import { formatDate } from "@/lib/format";
import { StatusBadge } from "./status-badge";
import { SmartPriorityBadge } from "./smart-priority-badge";
import { TaskArchiveToggle } from "./task-archive-toggle";
import { TaskInlineEditor } from "./task-inline-editor";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { isTaskOverdue } from "@/lib/utils/tasks";

interface TaskListItemProps {
  task: Task;
  areaName?: string | null;
  linkedAreaNames?: string[];
  linkedAreaIcons?: (string | null)[];
  goalName?: string | null;
  linkedGoalNames?: string[];
  projectName?: string | null;
  linkedProjectNames?: string[];
  showSmartPriority?: boolean;
  onCompletionToggle: (id: string, isCompleted: boolean) => void;
  onFocusToggle: (id: string, focused: boolean) => void;
  onNameSave: (id: string, name: string) => void;
  onEdit?: (task: Task) => void;
  onArchiveToggle?: (task: Task) => void;
  onPermanentDelete?: (id: string) => void;
  /** @deprecated Use `onArchiveToggle` instead. Kept as transitional alias. */
  onDelete?: (id: string) => void;
}

export function TaskListItemComponent({
  task,
  areaName,
  linkedAreaNames,
  linkedAreaIcons,
  goalName,
  linkedGoalNames,
  projectName,
  linkedProjectNames,
  showSmartPriority = false,
  onCompletionToggle,
  onFocusToggle,
  onNameSave,
  onEdit,
  onArchiveToggle,
  onPermanentDelete,
  onDelete,
}: TaskListItemProps) {
  const { t } = useI18n();
  const displayAreaNames = linkedAreaNames && linkedAreaNames.length > 0 ? linkedAreaNames : (areaName ? [areaName] : []);
  const displayGoalNames = linkedGoalNames && linkedGoalNames.length > 0 ? linkedGoalNames : (goalName ? [goalName] : []);
  const displayProjectNames = linkedProjectNames && linkedProjectNames.length > 0 ? linkedProjectNames : (projectName ? [projectName] : []);
  const dueDate = task.due_date && formatDate(parseISO(task.due_date));
  const overdue = isTaskOverdue(task);
  const archive = onArchiveToggle ?? (onDelete ? () => onDelete(task.id) : undefined);

  return (
    <div
      className={cn(
        "flex items-center gap-3 border-b border-border/40 px-2 py-2.5 transition-colors hover:bg-muted/30 sm:px-4",
        task.is_completed && "opacity-75",
      )}
    >
      <Checkbox
        aria-label={`${t("tasks.tabs.completed")} · ${task.name}`}
        checked={task.is_completed}
        onCheckedChange={(checked) => onCompletionToggle(task.id, checked === true)}
        className="size-6 border-muted-foreground after:-inset-2"
      />

      <div className="relative min-w-0 flex-1">
        {onEdit ? (
          <button
            type="button"
            className={cn(
              "block w-full rounded-sm text-start text-base font-medium leading-snug wrap-anywhere after:absolute after:inset-0 hover:underline focus-visible:ring-2 focus-visible:ring-ring",
              task.is_completed && "line-through text-muted-foreground",
            )}
            onClick={() => onEdit(task)}
          >
            {task.name}
          </button>
        ) : (
          <TaskInlineEditor
            value={task.name}
            onSave={(name) => onNameSave(task.id, name)}
            disabled={task.is_completed}
            completed={task.is_completed}
          />
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <StatusBadge status={task.status} className="hidden sm:inline-flex" />
          {showSmartPriority ? (
            <SmartPriorityBadge score={task.smart_priority} />
          ) : (
            <PriorityBadge priority={task.priority} />
          )}
          <div className="hidden md:contents [&>*]:max-w-full [&>*]:text-muted-foreground">
            {displayAreaNames.slice(0, 2).map((name, index) => (
              <Badge key={`area-${index}`} variant="outline" className="gap-1 leading-none font-normal">
                {linkedAreaIcons?.[index] ? (
                  <span className="text-2xs leading-none">{linkedAreaIcons[index]}</span>
                ) : (
                  <Map className="size-2.5" />
                )}
                <span className="truncate">{name}</span>
              </Badge>
            ))}
            {displayAreaNames.length > 2 && (
              <Badge variant="secondary" className="leading-none font-normal">
                +{displayAreaNames.length - 2}
              </Badge>
            )}
            {displayGoalNames.slice(0, 2).map((name, index) => (
              <Badge key={`goal-${index}`} variant="outline" className="gap-1 leading-none font-normal">
                <RocketIcon size={12} aria-hidden="true" />
                <span className="truncate">{name}</span>
              </Badge>
            ))}
            {displayGoalNames.length > 2 && (
              <Badge variant="secondary" className="leading-none font-normal">
                +{displayGoalNames.length - 2}
              </Badge>
            )}
            {displayProjectNames.slice(0, 2).map((name, index) => (
              <Badge key={`project-${index}`} variant="outline" className="gap-1 leading-none font-normal">
                <FolderOpenIcon size={12} aria-hidden="true" />
                <span className="truncate">{name}</span>
              </Badge>
            ))}
            {displayProjectNames.length > 2 && (
              <Badge variant="secondary" className="leading-none font-normal">
                +{displayProjectNames.length - 2}
              </Badge>
            )}
          </div>
          {dueDate && (
            <span className={cn(
              "inline-flex items-center gap-1 text-xs",
              overdue ? "text-red-700 dark:text-red-400" : "text-muted-foreground",
            )}>
              <Calendar className="size-3" aria-hidden="true" />
              {overdue && t("tasks.tabs.overdue")} {dueDate}
            </span>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center">
        <button
          type="button"
          onClick={() => onFocusToggle(task.id, !task.is_focused)}
          className={cn(
            "grid size-11 place-items-center rounded-md hover:bg-muted sm:size-9",
            task.is_focused ? "text-yellow-700 dark:text-yellow-500" : "text-muted-foreground",
          )}
          aria-label={`${task.is_focused ? t("taskListItem.removeFromFocus") : t("taskListItem.addToFocus")} · ${task.name}`}
        >
          <Star className={cn("size-4", task.is_focused && "fill-current")} />
        </button>

        {onPermanentDelete ? (
          <Popover>
            <PopoverTrigger
              aria-label={`${t("chrome.moreOptions")} · ${task.name}`}
              className="grid size-11 place-items-center rounded-md text-muted-foreground hover:bg-muted sm:size-9"
            >
              <Ellipsis className="size-5" />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-fit [&_button]:h-10">
              <PopoverTitle className="sr-only">{task.name}</PopoverTitle>
              {archive && (
                <TaskArchiveToggle isArchived={task.is_archived} mode="detail" onClick={() => archive(task)} />
              )}
              <DeleteEntityPopover
                variant="detail"
                entityLabel="task"
                entityName={task.name}
                requireTypedConfirmation={false}
                onConfirm={() => onPermanentDelete(task.id)}
              />
            </PopoverContent>
          </Popover>
        ) : archive && (
          <TaskArchiveToggle isArchived={task.is_archived} mode="row" onClick={() => archive(task)} />
        )}
      </div>
    </div>
  );
}

// React.memo so re-renders of the parent (filter change, dialog open, etc.)
// don't cascade to every row. Parent passes stable callback refs via
// useCallback; default shallow equality is sufficient — a task prop reference
// change means the row's data actually changed.
export const TaskListItem = memo(TaskListItemComponent);
