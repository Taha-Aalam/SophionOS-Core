"use client";

import { GreetingBar } from "@/components/dashboard/greeting-bar";
import { useAuth } from "@/components/providers/auth-provider";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { contentColumnGrid, sectionGap } from "@/components/ui/layout";
import { useAreas } from "@/lib/hooks/use-areas";
import { useContacts } from "@/lib/hooks/use-contacts";
import { useGoals } from "@/lib/hooks/use-goals";
import { useNotes } from "@/lib/hooks/use-notes";
import { useProjects } from "@/lib/hooks/use-projects";
import { useResources } from "@/lib/hooks/use-resources";
import { useTasks } from "@/lib/hooks/use-tasks";
import { useTopics } from "@/lib/hooks/use-topics";
import { cn } from "@/lib/utils";
import { DashboardAnalyticsSection } from "./dashboard-analytics-section";

export function DashboardContent() {
  const { t } = useI18n();
  const { user } = useAuth();
  const areas = useAreas();
  const goals = useGoals({ status: "all" });
  const projects = useProjects({ status: "all" });
  const tasks = useTasks();
  const notes = useNotes({ includeArchived: true });
  const resources = useResources({ status: "all" });
  const topics = useTopics();
  const contacts = useContacts({ archive: false });
  const sources = { areas, goals, projects, tasks, notes, resources, topics, contacts };
  const missing = Object.entries(sources).flatMap(([key, query]) => query.isError && !query.data ? [key] : []);
  const failed = Object.values(sources).filter((query) => query.isError);

  return (
    <div className={cn("content-fade-in flex flex-col", contentColumnGrid, sectionGap)}>
      <GreetingBar userName={user?.name ?? undefined} />
      {failed.length > 0 && (
        <div role="alert" className="flex items-center gap-3 text-sm">
          {t("dashboard.error")}
          <Button variant="outline" size="sm" onClick={() => failed.forEach((q) => void q.refetch())}>
            {t("action.retry")}
          </Button>
        </div>
      )}
      <DashboardAnalyticsSection
        areas={areas.data}
        goals={goals.data}
        projects={projects.data}
        tasks={tasks.data}
        notes={notes.data}
        resources={resources.data}
        topics={topics.data}
        contacts={contacts.data}
        failed={missing.length ? missing : undefined}
      />
    </div>
  );
}
