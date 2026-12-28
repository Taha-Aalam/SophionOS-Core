"use client";

import { type ReactNode, startTransition, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Activity, Archive, CheckSquare, Folder, Inbox, Layers, LayoutGrid, Map as MapIcon, PauseCircle, Pencil, Plus, Target } from "lucide-react";
import { FolderOpenIcon } from "@/components/icons";
import { useI18n } from "@/components/providers/i18n-provider";

import { ProjectCard } from "@/components/entities/project-card";
import { ProjectDialog } from "@/components/entities/project-dialog";
import { EmptyState } from "@/components/views/empty-state";
import { ErrorState } from "@/components/views/error-state";
import { ProjectsByAreaView, type ProjectsByAreaGroup } from "@/components/views/projects-by-area-view";
import { ProjectsByGoalView, type ProjectsByGoalGroup } from "@/components/views/projects-by-goal-view";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { contentColumnGrid, sectionGap } from "@/components/ui/layout";
import { cn } from "@/lib/utils";
import { useGoals } from "@/lib/hooks/use-goals";
import { useArchiveProject, useRestoreProject } from "@/lib/hooks/use-projects";
import { groupProjectsByGoal } from "@/lib/utils/projects";

// KanbanBoard pulls @hello-pangea/dnd (~50KB gz). Only needed in the "By Status" tab.
const KanbanBoard = dynamic(
  () => import("@/components/views/kanban-board").then((m) => m.KanbanBoard),
  {
    ssr: false,
    loading: () => (
      <div className="flex gap-4">
        <Skeleton className="h-[300px] w-full" />
        <Skeleton className="h-[300px] w-full" />
        <Skeleton className="h-[300px] w-full" />
      </div>
    ),
  },
);
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { ViewTabsList } from "@/components/views/view-tabs-list";
import { useAreas } from "@/lib/hooks/use-areas";
import { useProjects } from "@/lib/hooks/use-projects";
import { type Project } from "@/lib/types/domain.types";
import {
  getProjectLinkedAreaIds,
  groupProjectsByStatus,
  mergeProjectQueryResults,
  PROJECT_VIEW,
} from "@/lib/utils/projects";
import { buildProjectDetailHref } from "@/lib/utils/project-urls";

function getAreaName(areaId: string | null, areaNames: Map<string, string>): string | undefined {
  if (!areaId) {
    return undefined;
  }

  return areaNames.get(areaId);
}

function getProjectAreaNames(project: Project, areaNames: Map<string, string>): string[] {
  return getProjectLinkedAreaIds(project)
    .map((id) => areaNames.get(id))
    .filter((name): name is string => Boolean(name));
}

function getProjectAreaIcons(
  project: Project,
  areaIcons: Map<string, string | null>,
): (string | null)[] {
  return getProjectLinkedAreaIds(project).map((id) => areaIcons.get(id) ?? null);
}

export function ProjectsContent() {
  const { t } = useI18n();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [activeView, setActiveView] = useState(PROJECT_VIEW.ALL);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  useEffect(() => {
    startTransition(() => setMounted(true));
  }, []);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [defaultAreaIds, setDefaultAreaIds] = useState<string[]>([]);
  const [defaultGoalId, setDefaultGoalId] = useState<string | undefined>(undefined);

  const {
    data: activeProjectResults = [],
    isLoading: isLoadingActiveProjects,
    isError: activeError,
    refetch: refetchActive,
  } = useProjects({
    status: "all",
  });
  const {
    data: archivedProjectResults = [],
    isLoading: isLoadingArchivedProjects,
    isError: archivedError,
    refetch: refetchArchived,
  } = useProjects({
    status: "archived",
  });
  const { data: areas = [] } = useAreas();
  const { data: allGoals = [] } = useGoals({ status: "all" });
  const archiveProject = useArchiveProject();
  const restoreProject = useRestoreProject();

  const allProjects = useMemo(
    () => mergeProjectQueryResults(activeProjectResults, archivedProjectResults),
    [activeProjectResults, archivedProjectResults],
  );
  const isLoadingActive = isLoadingActiveProjects || !mounted;
  const isLoadingArchived = isLoadingArchivedProjects || !mounted;
  const activeProjects = useMemo(
    () => activeProjectResults.filter((project) => !project.is_archived),
    [activeProjectResults],
  );
  const archivedProjects = useMemo(
    () => archivedProjectResults.filter((project) => project.is_archived),
    [archivedProjectResults],
  );
  const areaNames = useMemo(
    () => new Map(areas.map((area) => [area.id, area.name])),
    [areas],
  );
  const areaIconsMap = useMemo(
    () => new Map(areas.map((area) => [area.id, (area.icon as string | null | undefined) ?? null])),
    [areas],
  );
  const projectsByStatus = useMemo(() => groupProjectsByStatus(activeProjects), [activeProjects]);
  const groupedByAreaGroups = useMemo((): ProjectsByAreaGroup[] => {
    const byAreaId: Record<string, Project[]> = {};
    for (const project of activeProjects) {
      const ids = getProjectLinkedAreaIds(project);
      if (ids.length === 0) {
        const current = byAreaId["unassigned"] ?? [];
        current.push(project);
        byAreaId["unassigned"] = current;
      } else {
        for (const areaId of ids) {
          const current = byAreaId[areaId] ?? [];
          current.push(project);
          byAreaId[areaId] = current;
        }
      }
    }
    return Object.entries(byAreaId)
      .map(([areaId, projects]) => ({
        areaId,
        areaName:
          areaId === "unassigned"
            ? t("common.unassigned")
            : (areaNames.get(areaId) ?? areaId),
        projects,
      }))
      // Keep the "Unassigned" group last.
      .sort((a, b) => {
        if (a.areaId === "unassigned") return 1;
        if (b.areaId === "unassigned") return -1;
        return 0;
      });
  }, [activeProjects, areaNames, t]);

  const goalMap = useMemo(
    () => new Map(allGoals.map((g) => [g.id, g])),
    [allGoals],
  );

  const groupedByGoalGroups = useMemo((): ProjectsByGoalGroup[] => {
    const byGoalId = groupProjectsByGoal(activeProjects);
    return Object.entries(byGoalId)
      .map(([goalId, projects]) => ({
        goalId,
        goalName:
          goalId === "unassigned"
            ? t("common.noGoal")
            : (goalMap.get(goalId)?.name ?? goalId),
        projects,
      }))
      // Keep the "No Goal" group last.
      .sort((a, b) => {
        if (a.goalId === "unassigned") return 1;
        if (b.goalId === "unassigned") return -1;
        return 0;
      });
  }, [activeProjects, goalMap, t]);

  const duplicateIndices = useMemo(() => {
    const result = new Map<string, number>();
    const grouped = new Map<string, Project[]>();

    for (const project of allProjects) {
      if (!grouped.has(project.name)) {
        grouped.set(project.name, []);
      }
      grouped.get(project.name)!.push(project);
    }

    for (const group of grouped.values()) {
      if (group.length < 2) continue;

      const byCreationOrder = [...group].sort((a, b) =>
        a.created_at.localeCompare(b.created_at),
      );

      byCreationOrder.forEach((project, index) => {
        result.set(project.id, index + 1);
      });
    }

    return result;
  }, [allProjects]);

  const handleCreate = () => {
    setEditingProject(null);
    setIsDialogOpen(true);
  };

  const handleEdit = (project: Project) => {
    setEditingProject(project);
    setIsDialogOpen(true);
  };

  const handleDialogOpenChange = (open: boolean) => {
    setIsDialogOpen(open);

    if (!open) {
      setEditingProject(null);
    }
  };

  const renderProjectGrid = (projects: Project[], emptyState: ReactNode, isLoading: boolean) => {
    if (isLoading) {
      return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-48 rounded-xl" />
          ))}
        </div>
      );
    }

    if (projects.length === 0) {
      return emptyState;
    }

    return (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {projects.map((project) => (
          <ProjectCard
            key={project.id}
            project={project}
            areaName={getAreaName(project.area_id, areaNames)}
            areaNames={getProjectAreaNames(project, areaNames)}
            areaIcons={getProjectAreaIcons(project, areaIconsMap)}
            duplicateIndex={duplicateIndices.get(project.id)}
            onEdit={handleEdit}
            onArchive={(p) => archiveProject.mutate(p.id)}
            onRestore={(p) => restoreProject.mutate(p.id)}
          />
        ))}
      </div>
    );
  };

  if (activeError || archivedError) {
    return (
      <div className="flex flex-col items-center justify-center px-4 py-16">
        <ErrorState
          message={t("projects.error")}
          onRetry={() => {
            if (activeError) refetchActive();
            if (archivedError) refetchArchived();
          }}
        />
      </div>
    );
  }

  return (
    <div className={cn("content-fade-in reveal-stagger flex flex-col", contentColumnGrid, sectionGap)}>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <FolderOpenIcon size={24} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("nav.projects")}</h1>
            <p className="text-muted-foreground">
              {t("projects.subtitle")}
            </p>
          </div>
        </div>
        <Button onClick={handleCreate}>
          <Plus className="mr-2 size-4" />
          {t("action.newProject")}
        </Button>
      </div>

      <Tabs
        value={activeView}
        onValueChange={(value) => setActiveView(value as typeof activeView)}
        className="w-full"
      >
        <ViewTabsList value={activeView} onViewChange={(value) => setActiveView(value as typeof activeView)}>
          <TabsTrigger value={PROJECT_VIEW.ALL}>
            <LayoutGrid className="mr-1.5 size-3.5" />
            {t("projects.tabs.all")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.INBOX}>
            <Inbox className="mr-1.5 size-3.5" />
            {t("projects.tabs.inbox")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.PLANNING}>
            <Pencil className="mr-1.5 size-3.5" />
            {t("projects.tabs.planning")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.IN_PROGRESS}>
            <Activity className="mr-1.5 size-3.5" />
            {t("projects.tabs.inProgress")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.ON_HOLD}>
            <PauseCircle className="mr-1.5 size-3.5" />
            {t("projects.tabs.onHold")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.COMPLETED}>
            <CheckSquare className="mr-1.5 size-3.5" />
            {t("projects.tabs.completed")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.BY_STATUS}>
            <Layers className="mr-1.5 size-3.5" />
            {t("projects.tabs.byStatus")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.BY_AREA}>
            <MapIcon className="mr-1.5 size-3.5" />
            {t("projects.tabs.byArea")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.BY_GOAL}>
            <Target className="mr-1.5 size-3.5" />
            {t("projects.tabs.byGoal")}
          </TabsTrigger>
          <TabsTrigger value={PROJECT_VIEW.ARCHIVE}>
            <Archive className="mr-1.5 size-3.5" />
            {t("projects.tabs.archive")}
          </TabsTrigger>
        </ViewTabsList>

        <TabsContent value={PROJECT_VIEW.ALL} className="mt-6">
          {renderProjectGrid(
            activeProjects,
            <EmptyState
              icon={Folder}
              title={t("projects.empty.all.title")}
              description={t("projects.empty.all.description")}
              actionLabel={t("projects.empty.actionCreate")}
              onAction={handleCreate}
            />,
            isLoadingActive,
          )}
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.INBOX} className="mt-6">
          {renderProjectGrid(
            projectsByStatus.inbox,
            <EmptyState
              icon={Folder}
              title={t("projects.empty.inbox.title")}
              description={t("projects.empty.inbox.description")}
              actionLabel={t("projects.empty.actionCreate")}
              onAction={handleCreate}
            />,
            isLoadingActive,
          )}
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.PLANNING} className="mt-6">
          {renderProjectGrid(
            projectsByStatus.planning,
            <EmptyState
              icon={Folder}
              title={t("projects.empty.planning.title")}
              description={t("projects.empty.planning.description")}
              actionLabel={t("projects.empty.actionCreate")}
              onAction={handleCreate}
            />,
            isLoadingActive,
          )}
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.IN_PROGRESS} className="mt-6">
          {renderProjectGrid(
            projectsByStatus.active,
            <EmptyState
              icon={Folder}
              title={t("projects.empty.inProgress.title")}
              description={t("projects.empty.inProgress.description")}
              actionLabel={t("projects.empty.actionCreate")}
              onAction={handleCreate}
            />,
            isLoadingActive,
          )}
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.ON_HOLD} className="mt-6">
          {renderProjectGrid(
            projectsByStatus.on_hold,
            <EmptyState
              icon={Folder}
              title={t("projects.empty.onHold.title")}
              description={t("projects.empty.onHold.description")}
            />,
            isLoadingActive,
          )}
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.COMPLETED} className="mt-6">
          {renderProjectGrid(
            projectsByStatus.completed,
            <EmptyState
              icon={Folder}
              title={t("projects.empty.completed.title")}
              description={t("projects.empty.completed.description")}
            />,
            isLoadingActive,
          )}
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.BY_AREA} className="mt-6">
          <ProjectsByAreaView
            groups={groupedByAreaGroups}
            areaNames={areaNames}
            areaIcons={areaIconsMap}
            duplicateIndices={duplicateIndices}
            isLoading={isLoadingActive}
            onEdit={handleEdit}
            onArchive={(p) => archiveProject.mutate(p.id)}
            onRestore={(p) => restoreProject.mutate(p.id)}
            onCreateProject={(areaId) => {
              setDefaultAreaIds([areaId]);
              setIsDialogOpen(true);
            }}
          />
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.BY_STATUS} className="mt-6">
          <KanbanBoard
            projects={activeProjects}
            areas={areas}
            duplicateIndices={duplicateIndices}
            onProjectClick={(project) => router.push(buildProjectDetailHref(project))}
          />
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.BY_GOAL} className="mt-6">
          <ProjectsByGoalView
            groups={groupedByGoalGroups}
            areaNames={areaNames}
            areaIcons={areaIconsMap}
            duplicateIndices={duplicateIndices}
            isLoading={isLoadingActive}
            onEdit={handleEdit}
            onArchive={(p) => archiveProject.mutate(p.id)}
            onRestore={(p) => restoreProject.mutate(p.id)}
            onCreateProject={(goalId) => {
              setDefaultGoalId(goalId);
              setIsDialogOpen(true);
            }}
          />
        </TabsContent>

        <TabsContent value={PROJECT_VIEW.ARCHIVE} className="mt-6">
          {renderProjectGrid(
            archivedProjects,
            <EmptyState
              icon={Archive}
              title={t("projects.empty.archive.title")}
              description={t("projects.empty.archive.description")}
            />,
            isLoadingArchived,
          )}
        </TabsContent>
      </Tabs>

      <ProjectDialog
        open={isDialogOpen}
        onOpenChange={(open) => {
          handleDialogOpenChange(open);
          if (!open) {
            setDefaultAreaIds([]);
            setDefaultGoalId(undefined);
          }
        }}
        project={editingProject}
        defaultAreaIds={editingProject ? undefined : defaultAreaIds}
        goalId={editingProject ? undefined : defaultGoalId}
      />
    </div>
  );
}
