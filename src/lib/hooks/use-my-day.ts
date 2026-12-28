import { useMemo } from "react";

import { useTasks } from "@/lib/hooks/use-tasks";
import type { Task } from "@/lib/types/domain.types";

function todayLocalString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function partitionMyDay(tasks: Task[], today = todayLocalString()) {
  const dueToday: Task[] = [];
  const focused: Task[] = [];
  const available: Task[] = [];
  for (const task of tasks) {
    if (task.is_archived || task.is_completed) continue;
    if (task.due_date?.slice(0, 10) === today) dueToday.push(task);
    else if (task.is_focused) focused.push(task);
    else available.push(task);
  }
  return { dueToday, focused, available };
}

export function useMyDayTasks() {
  const { data: tasks, isLoading, isError, refetch } = useTasks();
  const today = todayLocalString();
  const data = useMemo(() => partitionMyDay(tasks ?? [], today), [tasks, today]);
  return { data, isLoading, isError, refetch };
}
