"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { useMemo } from "react";

import { NetworkExplorer } from "@/components/dashboard/network/network-explorer";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAreas } from "@/lib/hooks/use-areas";
import { useContacts } from "@/lib/hooks/use-contacts";
import { useGoals } from "@/lib/hooks/use-goals";
import { useNotes } from "@/lib/hooks/use-notes";
import { useArchivedResources, useResources } from "@/lib/hooks/use-resources";
import { useArchivedTasks, useTasks } from "@/lib/hooks/use-tasks";
import { useArchivedTopics, useTopics } from "@/lib/hooks/use-topics";
import { useProjects } from "@/lib/hooks/use-projects";

function dedupeById<T extends { id: string }>(...lists: T[][]): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
  }
  return merged;
}

export function NetworkContent() {
  const { t } = useI18n();
  const areas = useAreas();
  const goals = useGoals({ status: "all" });
  const projects = useProjects({ status: "all" });
  const archivedProjects = useProjects({ status: "archived" });
  const tasks = useTasks();
  const archivedTasks = useArchivedTasks();
  const notes = useNotes({ includeArchived: true });
  const resources = useResources({ status: "all" });
  const archivedResources = useArchivedResources();
  const topics = useTopics();
  const archivedTopics = useArchivedTopics();
  const contacts = useContacts({ archive: false });
  const archivedContacts = useContacts({ archive: true });

  const allProjects = useMemo(() => dedupeById(projects.data ?? [], archivedProjects.data ?? []),
    [projects.data, archivedProjects.data]);
  const allTasks = useMemo(() => dedupeById(tasks.data ?? [], archivedTasks.data ?? []),
    [tasks.data, archivedTasks.data]);
  const allResources = useMemo(() => dedupeById(resources.data ?? [], archivedResources.data ?? []),
    [resources.data, archivedResources.data]);
  const allTopics = useMemo(() => dedupeById(topics.data ?? [], archivedTopics.data ?? []),
    [topics.data, archivedTopics.data]);
  const allContacts = useMemo(() => dedupeById(contacts.data ?? [], archivedContacts.data ?? []),
    [contacts.data, archivedContacts.data]);

  const core = [areas, goals, projects, tasks];
  const sources = [
    ...core, notes, resources, topics, contacts, archivedProjects,
    archivedTasks, archivedResources, archivedTopics, archivedContacts,
  ];
  const failed = sources.filter((query) => query.isError);
  const pending = sources.some((query) => query.isPending);
  const ready = !core.some((query) => query.isPending) && sources.some((q) => q.data?.length);
  const complete = !pending && !failed.length;

  return (
    <>
      {failed.length > 0 && (
        <div role="alert" className="flex items-center gap-3 p-4 text-sm">
          {t("networkContent.failedToLoadNetworkData")}
          <Button variant="outline" size="sm" onClick={() => failed.forEach((q) => void q.refetch())}>
            {t("action.retry")}
          </Button>
        </div>
      )}
      {pending && (
        <div className="flex items-center justify-center gap-2 py-4 text-muted-foreground" role="status">
          <Spinner />
          <span className="text-sm">{t("networkContent.loadingNetwork2")}</span>
        </div>
      )}
      {(ready || complete) && (
        <NetworkExplorer
          partial={!complete}
          areas={areas.data ?? []}
          goals={goals.data ?? []}
          projects={allProjects}
          tasks={allTasks}
          notes={notes.data ?? []}
          resources={allResources}
          topics={allTopics}
          contacts={allContacts}
        />
      )}
    </>
  );
}
