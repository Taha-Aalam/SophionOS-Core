/** Run with pnpm exec tsx tests/perf/task-counts.ts on either revision. */
import type { Task } from "@/lib/types/domain.types";
import { getTaskCounts } from "@/lib/utils/tasks";

for (const [count, tied] of [[100, false], [1000, false], [1000, true], [2000, true]] as const) {
  let seed = 42;
  const random = () => (seed = seed * 16807 % 2147483647);
  const tasks = Array.from({ length: count }, (_, i) => ({
    id: String(i),
    name: "Task " + i,
    is_completed: !tied && i % 4 === 0,
    is_archived: false,
    is_focused: i % 7 === 0,
    status: i % 6 === 0 ? "inbox" : "todo",
    smart_priority: tied ? 3 : (random() % 5) + 1,
    due_date: !tied && i % 3 === 0 ? null :
      new Date(Date.UTC(2026, 0, 1 + random() % 365)).toISOString().slice(0, 10),
  })) as Task[];

  const samples: number[] = [];
  for (let i = 0; i < 26; i++) {
    const start = performance.now();
    const result = getTaskCounts(tasks);
    if (i >= 5) samples.push(performance.now() - start);
    if (result.all !== count) throw new Error("Missing tasks");
  }
  samples.sort((a, b) => a - b);
  console.log(count, tied ? "tied" : "mixed", "median ms", samples[10].toFixed(3), "p95", samples[19].toFixed(3));
}
