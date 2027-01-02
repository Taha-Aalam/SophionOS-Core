"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRightIcon, Calendar } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/views/empty-state";
import { Task } from "@/lib/types/domain.types";
import { cn } from "@/lib/utils";

interface CalendarViewProps {
  tasks: Task[];
  onTaskClick?: (task: Task) => void;
  /**
   * Fired when a task is dragged from one day to another. The date string is
   * `YYYY-MM-DD`; the parent is responsible for preserving the task's original
   * time-of-day component when persisting the new `due_date`.
   */
  onTaskReschedule?: (taskId: string, newDate: string) => void;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// How close to the left/right edge (in px) the cursor must be, while dragging,
// to start flipping months. Min 64px, scaled to 14% of calendar width.
const EDGE_RATIO = 0.14;
const EDGE_MIN_PX = 64;
// Dwell before the first flip, then the repeat cadence while held at an edge.
const EDGE_FIRST_DELAY_MS = 500;
const EDGE_REPEAT_MS = 800;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function CalendarView({ tasks, onTaskClick, onTaskReschedule }: CalendarViewProps) {
  const { t } = useI18n();
  const now = new Date();
  const [visibleMonth, setVisibleMonth] = useState(now);
  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();
  const [dragOverDay, setDragOverDay] = useState<number | null>(null);
  const isDraggingRef = useRef(false);

  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const tasksByDate = useMemo(() => {
    const map = new Map<string, Task[]>();

    for (const task of tasks) {
      if (!task.due_date || task.is_completed) {
        continue;
      }

      const key = task.due_date.split("T")[0];
      const list = map.get(key) ?? [];

      list.push(task);
      map.set(key, list);
    }

    for (const list of map.values()) {
      list.sort((left, right) => {
        if (right.smart_priority !== left.smart_priority) {
          return right.smart_priority - left.smart_priority;
        }

        return left.name.localeCompare(right.name);
      });
    }

    return map;
  }, [tasks]);

  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const shiftMonth = (delta: number) => {
    setVisibleMonth((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1));
  };

  const prevMonth = () => shiftMonth(-1);
  const nextMonth = () => shiftMonth(1);
  const days = Array.from({ length: daysInMonth }, (_, i) => {
    const day = i + 1;
    const dateStr = `${year}-${pad(month + 1)}-${pad(day)}`;
    return { day, dateStr, dayTasks: tasksByDate.get(dateStr) ?? [] };
  });

  // --- Edge-advance month flipping ---
  // Dragging toward the left edge steps to the previous month; the right edge
  // steps to the next month. Native HTML5 drag data lives on the drag event
  // (not the React tree), so flipping the month mid-drag is safe: the dragged
  // task's source pill can unmount and the drop still fires on release.
  const edgeTimerRef = useRef<number | null>(null);
  const edgeDirRef = useRef<"prev" | "next" | null>(null);

  const clearEdge = () => {
    if (edgeTimerRef.current !== null) {
      window.clearTimeout(edgeTimerRef.current);
      edgeTimerRef.current = null;
    }
    edgeDirRef.current = null;
  };

  const startEdge = (dir: "prev" | "next") => {
    if (edgeDirRef.current === dir) {
      return;
    }
    clearEdge();
    edgeDirRef.current = dir;
    const tick = () => {
      if (dir === "next") {
        nextMonth();
      } else {
        prevMonth();
      }
      edgeTimerRef.current = window.setTimeout(tick, EDGE_REPEAT_MS);
    };
    edgeTimerRef.current = window.setTimeout(tick, EDGE_FIRST_DELAY_MS);
  };

  // Evaluate cursor position against the grid edges on every dragover.
  const handleGridDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const threshold = Math.max(EDGE_MIN_PX, rect.width * EDGE_RATIO);
    const x = event.clientX;
    if (x <= rect.left + threshold) {
      startEdge("prev");
    } else if (x >= rect.right - threshold) {
      startEdge("next");
    } else {
      clearEdge();
    }
  };

  useEffect(() => {
    return () => clearEdge();
  }, []);

  const handleDragStart = (event: React.DragEvent<HTMLElement>, taskId: string) => {
    isDraggingRef.current = true;
    event.dataTransfer.setData("text/plain", taskId);
    event.dataTransfer.effectAllowed = "move";
  };

  const handleDragEnd = () => {
    isDraggingRef.current = false;
    setDragOverDay(null);
    clearEdge();
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>, targetDate: string) => {
    event.preventDefault();
    clearEdge();
    setDragOverDay(null);
    const taskId = event.dataTransfer.getData("text/plain");
    if (!taskId) {
      return;
    }
    onTaskReschedule?.(taskId, targetDate);
  };

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon-sm" onClick={prevMonth} aria-label={t("calendarView.previousMonth")}>
          <ChevronLeft className="size-4" />
        </Button>
        <h2 className="text-sm font-semibold">
          {MONTH_NAMES[month]} {year}
        </h2>
        <Button variant="ghost" size="icon-sm" onClick={nextMonth} aria-label={t("calendarView.nextMonth")}>
          <ChevronRightIcon className="size-4" />
        </Button>
      </div>

      <div
        onDragOver={handleGridDragOver}
        className="grid grid-cols-2 gap-px rounded-lg border border-border bg-border sm:grid-cols-4 md:grid-cols-7"
      >
        {DAY_NAMES.map((name) => (
          <div
            key={name}
            className="bg-muted/50 px-1 py-1.5 text-center text-xs font-medium text-muted-foreground"
          >
            {name}
          </div>
        ))}

        {/* Blank cells for the weekday offset before day 1. */}
        {Array.from({ length: firstDayOfWeek }, (_, i) => (
          <div key={`blank-${i}`} className="min-h-[80px] bg-background" />
        ))}

        {days.map(({ day, dateStr, dayTasks }) => {
          const isToday = dateStr === todayStr;
          const isDragOver = dragOverDay === day;

          return (
            <div
              key={dateStr}
              onDragOver={(event) => {
                // Permit dropping onto this day.
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dragOverDay !== day) {
                  setDragOverDay(day);
                }
              }}
              onDrop={(event) => handleDrop(event, dateStr)}
              className={cn(
                "flex max-h-[180px] min-h-[80px] flex-col gap-0.5 overflow-y-auto bg-background p-1 transition-colors",
                isToday && "bg-primary/5",
                isDragOver && "bg-primary/10 ring-2 ring-primary/40 ring-inset",
              )}
            >
              <span
                className={cn(
                  "mb-0.5 flex h-5 w-5 self-start rounded-full text-xs font-medium",
                  "items-center justify-center",
                  isToday ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                )}
              >
                {day}
              </span>

              {dayTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  draggable
                  onDragStart={(event) => handleDragStart(event, task.id)}
                  onDragEnd={handleDragEnd}
                  onClick={() => onTaskClick?.(task)}
                  className="w-full shrink-0 cursor-grab truncate rounded bg-primary/10 px-1 py-0.5 text-left text-xs text-primary transition-colors hover:bg-primary/20 active:cursor-grabbing"
                  title={task.name}
                >
                  {task.name}
                </button>
              ))}
            </div>
          );
        })}
      </div>

      {!days.some(({ dayTasks }) => dayTasks.length) && (
        <EmptyState icon={Calendar} title={t("calendarView.noScheduledTasks")} description={t("calendarView.tasksWithDueDatesWillAppearHere")} />
      )}
    </div>
  );
}
