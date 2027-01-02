"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronDownIcon,
  ChevronRightIcon,
  Edit,
  Target,
} from "lucide-react";

import { ContactCard } from "@/components/entities/contact-card";
import { ContactDialog, type ContactDialogDefaults } from "@/components/entities/contact-dialog";
import { ContactsByCategoryView } from "@/components/views/contacts-by-category-view";
import { ContactsFollowUpView } from "@/components/views/contacts-follow-up-view";
import { DeleteEntityPopover } from "@/components/entities/delete-entity-popover";
import { AreaDetailSkeleton } from "@/components/entities/detail-skeletons";
import { GoalDetailSection } from "@/components/entities/goal-detail-section";
import { GoalCard } from "@/components/entities/goal-card";
import { GoalDialog } from "@/components/entities/goal-dialog";
import { LinkEntityDialog } from "@/components/entities/link-entity-dialog";
import { ProjectCard } from "@/components/entities/project-card";
import { ProjectDialog } from "@/components/entities/project-dialog";
import { ResourceDialog } from "@/components/entities/resource-dialog";
import { NoteRow } from "@/components/entities/note-row";
import { NotesByGroupView, type NoteGroup } from "@/components/views/notes-by-group-view";
import { ResourcesByGroupView, type ResourceGroup } from "@/components/views/resources-by-group-view";
import { ProjectsByGoalView, type ProjectsByGoalGroup } from "@/components/views/projects-by-goal-view";
import { Skeleton } from "@/components/ui/skeleton";
import { useArchiveNote, useRestoreNote, useDeleteNote, useToggleFavoriteNote, useTogglePinNote, useUpdateNote, useNotes } from "@/lib/hooks/use-notes";
import type { Note } from "@/lib/types/domain.types";
import { ResourceRow } from "@/components/entities/resource-row";
import { TaskDialog } from "@/components/entities/task-dialog";
import { TaskList } from "@/components/entities/task-list";
import { EmptyState } from "@/components/views/empty-state";
import { ErrorState } from "@/components/views/error-state";
import { TasksByGroupView } from "@/components/views/tasks-by-group-view";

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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/components/providers/auth-provider";
import {
  useContacts,
  useCreateContact,
  useLinkContactToArea,
  useToggleContactFavorite,
  useArchiveContact,
  useDeleteContact,
  useUpdateContact,
} from "@/lib/hooks/use-contacts";
import { useAreaDetail, AREA_DETAIL_QUERY_KEY } from "@/lib/hooks/use-area-detail";
import { useAreas, useArchiveArea, useDeleteArea, useRestoreArea, useUpdateArea } from "@/lib/hooks/use-areas";
import { useRestoreGoal, useGoals, useLinkGoalToArea, useArchiveGoal } from "@/lib/hooks/use-goals";
import { useProjects, useLinkProjectToArea, useArchiveProject, useRestoreProject } from "@/lib/hooks/use-projects";
import {
  useArchiveTask,
  useCompleteTaskWithGoalRefresh,
  useFocusTask,
  usePermanentDeleteTask,
  useRestoreTask,
  useUpdateTask,
  useTasks,
} from "@/lib/hooks/use-tasks";
import {
  useArchiveResource,
  useCreateResource,
  useDeleteResource,
  useToggleFavoriteResource,
  useUnarchiveResource,
  useUpdateResource,
  useResources,
} from "@/lib/hooks/use-resources";
import { useTopics } from "@/lib/hooks/use-topics";
import { useEscapeBack } from "@/lib/hooks/use-escape-back";
import { contactService } from "@/lib/services/contact.service";
import { useQueryClient } from "@tanstack/react-query";
import { type Contact, type CreateResourceInput, type Resource, type Task } from "@/lib/types/domain.types";
import { useUIStore } from "@/lib/stores/ui.store";
import { cn } from "@/lib/utils";
import { normalizeAreaType, classifyAreaStatus, type AreaStatus } from "@/lib/utils/areas";
import { AREA_TYPE_COLORS, AREA_TYPE_FALLBACK } from "@/lib/constants/entity-colors";
import { ENTITY_ICONS } from "@/lib/constants/entity-icons";
import { buildGoalDetailHref } from "@/lib/utils/goal-urls";
import { buildReturnTo, buildReturnToChain, encodeReturnTo, getRawReturnToChain, popReturnToHref } from "@/lib/utils/return-to";
import {
  getTaskLinkedAreaIds,
  getTaskLinkedAreaNames,
  getTaskLinkedAreaIcons,
  getTaskLinkedGoalNames,
  getTaskLinkedProjectNames,
} from "@/lib/utils/tasks";
import { buildAreaTaskGroupsByGoal, buildAreaTaskGroupsByProject, getFilteredAreaProjects, getFilteredAreaNotes, getFilteredAreaResources, buildAreaContactGoalSections, buildAreaContactProjectSections, buildAreaContactFollowUpSections } from "@/lib/utils/area-detail";
import { buildGroupSections } from "@/lib/utils/contact-category-sections";
import { getGoalLinkedAreaIds } from "@/lib/utils/goals";
import { getNoteLinkedAreaIds, getNoteLinkedGoalIds, getNoteLinkedProjectIds, getNoteLinkedTaskIds } from "@/lib/utils/notes";
import { getProjectLinkedAreaIds } from "@/lib/utils/projects";
import { getResourceLinkedProjectIds } from "@/lib/utils/resources";

const STATUS_LABELS: Record<AreaStatus, string> = {
  active: "Active",
  inactive: "Inactive",
  archived: "Archived",
};

export function AreaDetailContent() {
  const { t } = useI18n();
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const userId = user?.id;
  const areaIdentifier = params.id as string;
  const setPageTitle = useUIStore((s) => s.setPageTitle);
  const backHref = popReturnToHref(searchParams, "/areas");
  useEscapeBack(backHref);
  const areaReturnToChain = buildReturnToChain(searchParams);

  const [isPropertiesOpen, setIsPropertiesOpen] = useState(false);
  const [goalTab, setGoalTab] = useState("active");
  const [projectTab, setProjectTab] = useState("all");
  const [taskTab, setTaskTab] = useState("all");
  const [noteTab, setNoteTab] = useState("all");
  const [resourceTab, setResourceTab] = useState("all");
  const [contactTab, setContactTab] = useState("all");
  const [isNewContactOpen, setIsNewContactOpen] = useState(false);
  const [isEditContactOpen, setIsEditContactOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [createDefaults, setCreateDefaults] = useState<ContactDialogDefaults | undefined>(undefined);
  const [isNewResourceOpen, setIsNewResourceOpen] = useState(false);
  const [editingResource, setEditingResource] = useState<Resource | null>(null);
  const [newResourceGoalId, setNewResourceGoalId] = useState<string | null>(null);
  const [newResourceProjectId, setNewResourceProjectId] = useState<string | null>(null);
  const [isNewGoalOpen, setIsNewGoalOpen] = useState(false);
  const [isNewProjectOpen, setIsNewProjectOpen] = useState(false);
  const [newProjectGoalId, setNewProjectGoalId] = useState<string | null>(null);
  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);
  const [isTaskEditOpen, setIsTaskEditOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [newTaskGoalId, setNewTaskGoalId] = useState<string | null>(null);
  const [newTaskProjectId, setNewTaskProjectId] = useState<string | null>(null);
  const [isLinkGoalOpen, setIsLinkGoalOpen] = useState(false);
  const [isLinkProjectOpen, setIsLinkProjectOpen] = useState(false);
  const [isLinkTaskOpen, setIsLinkTaskOpen] = useState(false);
  const [isLinkNoteOpen, setIsLinkNoteOpen] = useState(false);
  const [isLinkResourceOpen, setIsLinkResourceOpen] = useState(false);
  const [isLinkContactOpen, setIsLinkContactOpen] = useState(false);

  const projectsRef = useRef<HTMLDivElement>(null);
  const tasksRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const resourcesRef = useRef<HTMLDivElement>(null);
  const peopleRef = useRef<HTMLDivElement>(null);

  const { data: areaData, isLoading, isError: areaError, refetch: refetchAreaDetail } = useAreaDetail(areaIdentifier);
  const { data: allAreasList = [] } = useAreas();
  const { data: allContacts = [] } = useContacts();
  const { data: archivedContactsAll = [] } = useContacts({ archive: true });
  const queryClient = useQueryClient();

  const archiveArea = useArchiveArea(userId);
  const restoreArea = useRestoreArea(userId);
  const updateArea = useUpdateArea(userId);
  const deleteArea = useDeleteArea(userId);
  const restoreGoal = useRestoreGoal();
  const archiveGoal = useArchiveGoal();
  const completeTask = useCompleteTaskWithGoalRefresh();
  const updateTask = useUpdateTask();
  const archiveTask = useArchiveTask();
  const restoreTask = useRestoreTask();
  const permanentDeleteTask = usePermanentDeleteTask();
  const focusTask = useFocusTask();
  const linkContactToArea = useLinkContactToArea();
  const createContact = useCreateContact();
  const createResource = useCreateResource();
  const updateResource = useUpdateResource();
  const archiveResource = useArchiveResource();
  const unarchiveResource = useUnarchiveResource();
  const deleteResource = useDeleteResource();
  const toggleFavoriteResource = useToggleFavoriteResource();
  const { data: topics = [] } = useTopics();
  const toggleContactFavorite = useToggleContactFavorite();
  const archiveContact = useArchiveContact();
  const deleteContact = useDeleteContact();
  const updateContact = useUpdateContact();
  const archiveNote = useArchiveNote();
  const restoreNote = useRestoreNote();
  const deleteNote = useDeleteNote();
  const updateNote = useUpdateNote();
  const linkGoalToArea = useLinkGoalToArea();
  const linkProjectToArea = useLinkProjectToArea();
  const archiveProject = useArchiveProject();
  const restoreProject = useRestoreProject();
  const { data: allGoalsGlobal = [] } = useGoals({ status: "all" });
  const { data: allProjectsGlobal = [] } = useProjects({ status: "all" });
  const { data: allTasksGlobal = [] } = useTasks();
  const { data: allNotesGlobal = [] } = useNotes({ status: "all" });
  const { data: allResourcesGlobal = [] } = useResources({ status: "all" });
  const toggleFavoriteNote = useToggleFavoriteNote();
  const togglePinNote = useTogglePinNote();

  const area = areaData?.area;

  // Inline `[area.id]` literals are intentional: the dialogs gate their
  // reset effect on a stable reset key (lastResetKeyRef), so a new array
  // reference on each render no longer wipes the user's in-progress form
  // values.
  const newGoalDefaultAreaIds = area?.id ? [area.id] : [];
  const newProjectDefaultAreaIds = area?.id ? [area.id] : [];

  const areaNamesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of allAreasList) {
      if (a.name) map.set(a.id, a.name);
    }
    if (area?.name) map.set(area.id, area.name);
    return map;
  }, [allAreasList, area]);

  const areaIconsById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const a of allAreasList) {
      map.set(a.id, a.icon ?? null);
    }
    if (area) map.set(area.id, area.icon ?? null);
    return map;
  }, [allAreasList, area]);

  const allGoalsById = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of allGoalsGlobal ?? []) {
      if (g?.name) map.set(g.id, g.name);
    }
    for (const g of areaData?.allGoals ?? []) {
      if (g?.name) map.set(g.id, g.name);
    }
    return map;
  }, [allGoalsGlobal, areaData?.allGoals]);

  const projectsById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of allProjectsGlobal ?? []) {
      if (p?.name) map.set(p.id, p.name);
    }
    for (const p of areaData?.projects ?? []) {
      if (p?.name) map.set(p.id, p.name);
    }
    return map;
  }, [areaData?.projects, allProjectsGlobal]);

  const tasksById = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of allTasksGlobal ?? []) {
      if (t?.name) map.set(t.id, t.name);
    }
    for (const t of areaData?.tasks ?? []) {
      if (t?.name) map.set(t.id, t.name);
    }
    return map;
  }, [allTasksGlobal, areaData?.tasks]);

  const topicNamesMap = useMemo(() => {
    const map = new Map(topics.map((t) => [t.id, t.name]));
    for (const t of areaData?.topicNames ?? []) map.set(t.id, t.name);
    return map;
  }, [topics, areaData?.topicNames]);

  const areaMap = useMemo(() => {
    const map = new Map<string, { name: string; icon?: string | null }>();
    for (const a of allAreasList) {
      map.set(a.id, { name: a.name, icon: a.icon ?? null });
    }
    if (area) map.set(area.id, { name: area.name, icon: area.icon ?? null });
    return map;
  }, [allAreasList, area]);

  const goalMap = useMemo(() => {
    const map = new Map<string, { name: string }>();
    for (const g of areaData?.allGoals ?? []) {
      if (g?.name) map.set(g.id, { name: g.name });
    }
    return map;
  }, [areaData?.allGoals]);

  const projectMap = useMemo(() => {
    const map = new Map<string, { name: string }>();
    for (const p of areaData?.projects ?? []) {
      if (p?.name) map.set(p.id, { name: p.name });
    }
    return map;
  }, [areaData?.projects]);

  const rollups = areaData?.rollups ?? { goalCount: 0, projectCount: 0, taskCount: 0, noteCount: 0, resourceCount: 0 };
  const linkedResources = useMemo(() => areaData?.resources ?? [], [areaData?.resources]);

  // Use the FULL set of tasks/notes/resources (not just area-scoped) so that a
  // project's completion progress reflects every item belonging to the project,
  // Project rollup counts and progress are now hydrated server-side by
  // projectService (hydrateProjectRollupCounts + hydrateProjectProgress) so
  // the project card on every surface reads the same numbers off project.*
  // directly. The only goal rollups still needed are for goal cards rendered
  // here.

  const goalRollups = useMemo(() => {
    const result = new Map<string, { projectCount: number; taskCount: number; noteCount: number; resourceCount: number }>();
    for (const goal of areaData?.goals ?? []) {
      result.set(goal.id, {
        projectCount: goal.projectCount ?? 0,
        taskCount: goal.taskCount ?? 0,
        noteCount: goal.noteCount ?? 0,
        resourceCount: goal.resourceCount ?? 0,
      });
    }
    return result;
  }, [areaData?.goals]);

  const areaStatus = area ? classifyAreaStatus(area) : "active";
  const areaType = area ? normalizeAreaType(area.type) : "Personal";

  useEffect(() => {
    if (area?.name != null) {
      setPageTitle(area.name);
    }
    return () => setPageTitle("");
  }, [area?.name, setPageTitle]);

  const filteredGoals = useMemo(() => {
    const goals = areaData?.goals;
    if (!goals) return [];
    const termMap: Record<string, string | undefined> = { short: "short", mid: "mid", long: "long" };
    const term = termMap[goalTab];
    const isAutoInactive = (g: typeof goals[number]) =>
      !g.is_archived && !g.is_completed &&
      (g.projectCount ?? 0) === 0 && (g.taskCount ?? 0) === 0 &&
      (g.noteCount ?? 0) === 0 && (g.resourceCount ?? 0) === 0;
    const isInactive = (g: typeof goals[number]) => g.is_inactive || isAutoInactive(g);
    return goals.filter((g) => {
      if (goalTab === "archived") return g.is_archived;
      if (g.is_archived) return false;
      if (goalTab === "inactive") return isInactive(g);
      if (g.is_completed) return goalTab === "completed";
      if (goalTab === "completed") return false;
      if (goalTab === "active" && isInactive(g)) return false;
      if (term && g.term !== term) return false;
      return true;
    });
  }, [areaData?.goals, goalTab]);

  const filteredProjects = useMemo(
    () => getFilteredAreaProjects(areaData?.projects ?? [], projectTab as "all" | "inbox" | "planning" | "in_progress" | "on_hold" | "completed" | "archived"),
    [areaData?.projects, projectTab],
  );

  const projectsByGoalGroups = useMemo<ProjectsByGoalGroup[]>(() => {
    const projects = (areaData?.projects ?? []).filter((p) => !p.is_archived);
    const grouped = new Map<string, typeof projects>();
    for (const project of projects) {
      const ids = project.linkedGoalIds ?? [];
      const keys = ids.length > 0 ? ids : ["unassigned"];
      for (const goalId of keys) {
        const current = grouped.get(goalId) ?? [];
        current.push(project);
        grouped.set(goalId, current);
      }
    }
    return Array.from(grouped.entries()).map(([goalId, ps]) => ({
      goalId,
      goalName: goalId === "unassigned" ? t("common.noGoal") : (allGoalsById.get(goalId) ?? goalId),
      projects: ps,
    }));
  }, [areaData?.projects, allGoalsById, t]);

  const activeTasks = useMemo(() => {
    const tasks = areaData?.tasks;
    if (!tasks) return [];
    return tasks.filter((t) => !t.is_archived);
  }, [areaData?.tasks]);

  const filteredTasks = useMemo(() => {
    if (taskTab === "archived") return areaData?.archivedTasks ?? [];
    const nonArchived = activeTasks;
    if (taskTab === "all") return nonArchived;
    if (taskTab === "inbox") return nonArchived.filter((t) => t.status === "inbox" && !t.is_completed);
    if (taskTab === "upcoming")
      return nonArchived.filter((t) => t.status !== "inbox" && t.status !== "completed" && !t.is_completed);
    if (taskTab === "overdue")
      return nonArchived.filter((t) => {
        if (!t.due_date || t.is_completed) return false;
        return new Date(t.due_date) < new Date();
      });
    if (taskTab === "by_goal") return nonArchived;
    if (taskTab === "by_project") return nonArchived;
    if (taskTab === "completed") return nonArchived.filter((t) => t.is_completed);
    return nonArchived;
  }, [activeTasks, areaData?.archivedTasks, taskTab]);

  const taskGroupsByGoal = useMemo(
    () => buildAreaTaskGroupsByGoal(activeTasks, areaData?.allGoals ?? []),
    [activeTasks, areaData?.allGoals],
  );

  const taskGroupsByProject = useMemo(
    () => buildAreaTaskGroupsByProject(activeTasks, areaData?.projects ?? []),
    [activeTasks, areaData?.projects],
  );

  const filteredNotes = useMemo(
    () => getFilteredAreaNotes(areaData?.notes ?? [], noteTab),
    [areaData?.notes, noteTab],
  );

  const noteGroupsByGoal = useMemo<NoteGroup[]>(() => {
    const notes = (areaData?.notes ?? []).filter((n) => !n.is_archived);
    const grouped = new Map<string, typeof notes>();
    for (const note of notes) {
      const ids = getNoteLinkedGoalIds(note);
      const keys = ids.length > 0 ? ids : ["unassigned"];
      for (const goalId of keys) {
        const current = grouped.get(goalId) ?? [];
        current.push(note);
        grouped.set(goalId, current);
      }
    }
    return Array.from(grouped.entries()).map(([goalId, ns]) => ({
      groupId: goalId,
      groupName: goalId === "unassigned" ? t("common.noGoal") : (allGoalsById.get(goalId) ?? goalId),
      notes: ns,
    }));
  }, [areaData?.notes, allGoalsById, t]);

  const noteGroupsByProject = useMemo<NoteGroup[]>(() => {
    const notes = (areaData?.notes ?? []).filter((n) => !n.is_archived);
    const grouped = new Map<string, typeof notes>();
    for (const note of notes) {
      const ids = getNoteLinkedProjectIds(note);
      const keys = ids.length > 0 ? ids : ["unassigned"];
      for (const projectId of keys) {
        const current = grouped.get(projectId) ?? [];
        current.push(note);
        grouped.set(projectId, current);
      }
    }
    return Array.from(grouped.entries()).map(([projectId, ns]) => ({
      groupId: projectId,
      groupName: projectId === "unassigned" ? t("common.noProject") : (projectsById.get(projectId) ?? projectId),
      notes: ns,
    }));
  }, [areaData?.notes, projectsById, t]);

  const filteredResources = useMemo(
    () => getFilteredAreaResources(linkedResources, resourceTab),
    [linkedResources, resourceTab],
  );

  const resourceGroupsByGoal = useMemo<ResourceGroup[]>(() => {
    const resources = linkedResources.filter((r) => !r.is_archived);
    const grouped = new Map<string, typeof resources>();
    for (const resource of resources) {
      const ids = resource.linkedGoalIds ?? [];
      const keys = ids.length > 0 ? ids : ["unassigned"];
      for (const goalId of keys) {
        const current = grouped.get(goalId) ?? [];
        current.push(resource);
        grouped.set(goalId, current);
      }
    }
    return Array.from(grouped.entries()).map(([goalId, rs]) => ({
      groupId: goalId,
      groupName: goalId === "unassigned" ? t("common.noGoal") : (allGoalsById.get(goalId) ?? goalId),
      resources: rs,
    }));
  }, [linkedResources, allGoalsById, t]);

  const resourceGroupsByProject = useMemo<ResourceGroup[]>(() => {
    const resources = linkedResources.filter((r) => !r.is_archived);
    const grouped = new Map<string, typeof resources>();
    for (const resource of resources) {
      const ids = getResourceLinkedProjectIds(resource);
      const keys = ids.length > 0 ? ids : ["unassigned"];
      for (const projectId of keys) {
        const current = grouped.get(projectId) ?? [];
        current.push(resource);
        grouped.set(projectId, current);
      }
    }
    return Array.from(grouped.entries()).map(([projectId, rs]) => ({
      groupId: projectId,
      groupName: projectId === "unassigned" ? t("common.noProject") : (projectsById.get(projectId) ?? projectId),
      resources: rs,
    }));
  }, [linkedResources, projectsById, t]);

  const linkedContacts = useMemo(
    () =>
      area?.id
        ? allContacts.filter((contact) => (contact.linkedAreaIds ?? []).includes(area.id))
        : [],
    [allContacts, area],
  );
  const linkedArchivedContacts = useMemo(
    () =>
      area?.id
        ? archivedContactsAll.filter((contact) => (contact.linkedAreaIds ?? []).includes(area.id))
        : [],
    [archivedContactsAll, area],
  );
  const allLinkedContacts = useMemo(
    () => [...linkedContacts, ...linkedArchivedContacts],
    [linkedContacts, linkedArchivedContacts],
  );
  const activeLinkedContacts = useMemo(
    () => allLinkedContacts.filter((c) => !c.archive),
    [allLinkedContacts],
  );
  const contactTabs = useMemo(
    () => [
      { value: "all", label: "All", count: activeLinkedContacts.length },
      { value: "favorite", label: "Favorite", count: activeLinkedContacts.filter((c) => c.favorite).length },
      { value: "follow_up", label: "Follow-up", count: activeLinkedContacts.filter((c) => !!c.follow_up_interval_days).length },
      { value: "by_group", label: t("areaDetailContent.byGroup"), count: activeLinkedContacts.filter((c) => !!c.group).length },
      { value: "by_goal", label: t("tasks.tabs.byGoal"), count: activeLinkedContacts.filter((c) => (c.linkedGoalIds?.length ?? 0) > 0).length },
      { value: "by_project", label: t("tasks.tabs.byProject"), count: activeLinkedContacts.filter((c) => (c.linkedProjectIds?.length ?? 0) > 0).length },
      { value: "archived", label: "Archive", count: linkedArchivedContacts.length },
    ],
    [activeLinkedContacts, linkedArchivedContacts, t],
  );
  const filteredContacts = useMemo(() => {
    switch (contactTab) {
      case "favorite":
        return activeLinkedContacts.filter((c) => c.favorite);
      case "follow_up":
      case "by_group":
      case "by_goal":
      case "by_project":
        return activeLinkedContacts;
      case "archived":
        return linkedArchivedContacts;
      default:
        return activeLinkedContacts;
    }
  }, [contactTab, activeLinkedContacts, linkedArchivedContacts]);

  const followUpSections = useMemo(
    () => buildAreaContactFollowUpSections(activeLinkedContacts),
    [activeLinkedContacts],
  );
  const groupSections = useMemo(() => {
    const grouped = contactService.getByGroupSync(activeLinkedContacts);
    return buildGroupSections(grouped);
  }, [activeLinkedContacts]);
  const goalSections = useMemo(
    () => buildAreaContactGoalSections(activeLinkedContacts, areaData?.allGoals ?? []),
    [activeLinkedContacts, areaData?.allGoals],
  );
  const projectSections = useMemo(
    () => buildAreaContactProjectSections(activeLinkedContacts, areaData?.projects ?? []),
    [activeLinkedContacts, areaData?.projects],
  );

  const handleCreateInSection = (section: { id: string; label: string; createLabel: string }) => {
    const defaults: ContactDialogDefaults = area ? { area_ids: [area.id] } : {};
    const category = section.id.split(":")[0];
    const entityId = section.id.split(":")[1];

    if (category === "group") {
      defaults.group = entityId;
    } else if (category === "project" && entityId !== "unassigned") {
      defaults.project_ids = [entityId];
    } else if (category === "goal" && entityId !== "unassigned") {
      defaults.goal_ids = [entityId];
    }

    setCreateDefaults(defaults);
    setEditingContact(null);
    setIsNewContactOpen(true);
  };

  const handleCreateContactWithDefaults = (values: {
    name: string;
    role: string;
    organization: string;
    group: string;
    phone: string;
    email: string;
    linkedin: string;
    website: string;
    follow_up_interval_days: string;
    notes: string;
  }) => {
    createContact.mutate(
      {
        name: values.name,
        role: values.role || null,
        organization: values.organization || null,
        group: values.group || null,
        phone: values.phone || null,
        email: values.email || null,
        linkedin: values.linkedin || null,
        website: values.website || null,
        follow_up_interval_days:
          values.follow_up_interval_days && values.follow_up_interval_days !== "none"
            ? parseInt(values.follow_up_interval_days, 10)
            : null,
        notes: values.notes || null,
      },
      {
        onSuccess: (createdContact) => {
          if (area && createdContact) {
            linkContactToArea.mutate({ contactId: createdContact.id, areaId: area.id });
          }
          const projectIds = createDefaults?.project_ids ?? [];
          const goalIds = createDefaults?.goal_ids ?? [];
          if (createdContact && userId && projectIds.length > 0) {
            contactService.linkToProject(userId, createdContact.id, projectIds[0]);
          }
          if (createdContact && userId && goalIds.length > 0) {
            contactService.linkToGoal(userId, createdContact.id, goalIds[0]);
          }
          setIsNewContactOpen(false);
          setCreateDefaults(undefined);
        },
      },
    );
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth" });
  };

  const handleArchiveToggle = async (checked: boolean) => {
    if (!area || checked === area.archive) return;
    if (checked) {
      await archiveArea.mutateAsync(area.id);
      router.push(backHref);
    } else {
      await restoreArea.mutateAsync(area.id);
    }
  };

  const handleInactiveToggle = async (checked: boolean) => {
    if (!area || checked === area.inactive) return;
    await updateArea.mutateAsync({ id: area.id, inactive: checked });
  };

  const handleDeleteArea = async () => {
    if (!area) return;
    await deleteArea.mutateAsync(area.id);
    router.push(backHref);
  };

  const handleTaskCompletion = async (taskId: string, completed: boolean) => {
    if (completed) {
      await completeTask.mutateAsync(taskId);
    } else {
      await updateTask.mutateAsync({
        id: taskId,
        input: { is_completed: false, completed_at: null },
      });
    }
  };

  const handleTaskNameSave = async (taskId: string, name: string) => {
    await updateTask.mutateAsync({ id: taskId, input: { name } });
  };

  const handleTaskArchiveToggle = async (task: Task) => {
    if (task.is_archived) {
      await restoreTask.mutateAsync(task.id);
    } else {
      await archiveTask.mutateAsync(task.id);
    }
  };

  const handlePermanentDelete = (id: string) => {
    permanentDeleteTask.mutate(id);
  };

  const handleTaskFocus = async (taskId: string, focused: boolean) => {
    // Optimistically patch this area-detail query cache for instant UI update.
    // The useFocusTask hook also patches AREA_DETAIL_QUERY_KEY caches globally,
    // but we patch the keyed entry too as a guard against stale cache.
    queryClient.setQueryData([AREA_DETAIL_QUERY_KEY, areaIdentifier], (old: unknown) => {
      if (!old || typeof old !== "object") return old;
      const data = old as { tasks?: Task[]; archivedTasks?: Task[] };
      const patchTask = (t: Task) => (t.id === taskId ? { ...t, is_focused: focused } : t);
      return {
        ...data,
        tasks: data.tasks ? data.tasks.map(patchTask) : data.tasks,
        archivedTasks: data.archivedTasks ? data.archivedTasks.map(patchTask) : data.archivedTasks,
      };
    });
    await focusTask.mutateAsync({ id: taskId, is_focused: focused });
  };

  const handleNewGroupTask = (groupId: string) => {
    setEditingTask(null);
    if (taskTab === "by_goal") {
      setNewTaskGoalId(groupId === "unassigned" ? null : groupId);
      setNewTaskProjectId(null);
    } else if (taskTab === "by_project") {
      setNewTaskGoalId(null);
      setNewTaskProjectId(groupId === "unassigned" ? null : groupId);
    }
    setIsNewTaskOpen(true);
  };

  // Link-existing candidate lists for area sections
  const linkedGoalIdSet = useMemo(
    () => new Set((areaData?.goals ?? []).map((g) => g.id)),
    [areaData?.goals],
  );

  const goalTabCounts = useMemo(() => {
    const goals = areaData?.goals ?? [];
    const isAutoInactive = (g: typeof goals[number]) =>
      !g.is_archived && !g.is_completed &&
      (g.projectCount ?? 0) === 0 && (g.taskCount ?? 0) === 0 &&
      (g.noteCount ?? 0) === 0 && (g.resourceCount ?? 0) === 0;
    const isInactive = (g: typeof goals[number]) => g.is_inactive || isAutoInactive(g);
    const nonArchived = goals.filter((g) => !g.is_archived);
    return {
      active: nonArchived.filter((g) => !g.is_completed && !isInactive(g)).length,
      short: nonArchived.filter((g) => !g.is_completed && g.term === "short").length,
      mid: nonArchived.filter((g) => !g.is_completed && g.term === "mid").length,
      long: nonArchived.filter((g) => !g.is_completed && g.term === "long").length,
      inactive: nonArchived.filter((g) => !g.is_completed && isInactive(g)).length,
      completed: nonArchived.filter((g) => g.is_completed).length,
      archived: goals.filter((g) => g.is_archived).length,
    };
  }, [areaData?.goals]);

  const projectTabCounts = useMemo(() => {
    const projects = areaData?.projects ?? [];
    const active = projects.filter((p) => !p.is_archived);
    return {
      all: active.length,
      planning: active.filter((p) => p.status === "planning").length,
      in_progress: active.filter((p) => p.status === "active").length,
      on_hold: active.filter((p) => p.status === "on_hold").length,
      completed: active.filter((p) => p.status === "completed").length,
      archived: projects.filter((p) => p.is_archived).length,
    };
  }, [areaData?.projects]);

  const taskTabCounts = useMemo(() => {
    const active = activeTasks;
    return {
      all: active.length,
      inbox: active.filter((t) => t.status === "inbox" && !t.is_completed).length,
      upcoming: active.filter((t) => t.status !== "inbox" && t.status !== "completed" && !t.is_completed).length,
      overdue: active.filter((t) => {
        if (!t.due_date || t.is_completed) return false;
        return new Date(t.due_date) < new Date();
      }).length,
      completed: active.filter((t) => t.is_completed).length,
      archived: (areaData?.archivedTasks ?? []).length,
    };
  }, [activeTasks, areaData?.archivedTasks]);

  const noteTabCounts = useMemo(() => {
    const notes = areaData?.notes ?? [];
    const active = notes.filter((n) => !n.is_archived);
    return {
      all: active.length,
      inbox: active.filter((n) => n.status === "inbox").length,
      to_review: active.filter((n) => n.status === "to_review").length,
      active: active.filter((n) => n.status === "active").length,
      completed: active.filter((n) => n.status === "completed").length,
      archived: notes.filter((n) => n.is_archived).length,
    };
  }, [areaData?.notes]);

  const resourceTabCounts = useMemo(() => {
    const active = linkedResources.filter((r) => !r.is_archived);
    return {
      all: active.length,
      inbox: active.filter((r) => r.status === "inbox").length,
      to_review: active.filter((r) => r.status === "to_review").length,
      active: active.filter((r) => r.status === "active").length,
      completed: active.filter((r) => r.status === "completed").length,
      archived: linkedResources.filter((r) => r.is_archived).length,
    };
  }, [linkedResources]);
  const linkGoalCandidates = useMemo(
    () => allGoalsGlobal.filter((g) => !g.is_archived && !linkedGoalIdSet.has(g.id)),
    [allGoalsGlobal, linkedGoalIdSet],
  );
  const linkedProjectIdSet = useMemo(
    () => new Set((areaData?.projects ?? []).map((p) => p.id)),
    [areaData?.projects],
  );
  const linkProjectCandidates = useMemo(
    () => allProjectsGlobal.filter((p) => !p.is_archived && !linkedProjectIdSet.has(p.id)),
    [allProjectsGlobal, linkedProjectIdSet],
  );
  const linkedTaskIdSet = useMemo(
    () => new Set((areaData?.tasks ?? []).map((t) => t.id)),
    [areaData?.tasks],
  );
  const linkTaskCandidates = useMemo(
    () => allTasksGlobal.filter((t) => !t.is_archived && !linkedTaskIdSet.has(t.id)),
    [allTasksGlobal, linkedTaskIdSet],
  );
  const linkedNoteIdSet = useMemo(
    () => new Set((areaData?.notes ?? []).map((n) => n.id)),
    [areaData?.notes],
  );
  const linkNoteCandidates = useMemo(
    () => allNotesGlobal.filter((n) => !n.is_archived && !linkedNoteIdSet.has(n.id)),
    [allNotesGlobal, linkedNoteIdSet],
  );
  const linkedResourceIdSet = useMemo(
    () => new Set(linkedResources.map((r) => r.id)),
    [linkedResources],
  );
  const linkResourceCandidates = useMemo(
    () => allResourcesGlobal.filter((r) => !r.is_archived && !linkedResourceIdSet.has(r.id)),
    [allResourcesGlobal, linkedResourceIdSet],
  );
  const linkedContactIdSet = useMemo(
    () => new Set(allLinkedContacts.map((c) => c.id)),
    [allLinkedContacts],
  );
  const linkContactCandidates = useMemo(
    () => allContacts.filter((c) => !c.archive && !linkedContactIdSet.has(c.id)),
    [allContacts, linkedContactIdSet],
  );

  const handleLinkGoal = (goalId: string) => {
    if (!area) return;
    linkGoalToArea.mutate({ goalId, areaId: area.id });
    setIsLinkGoalOpen(false);
  };
  const handleLinkProject = (projectId: string) => {
    if (!area) return;
    linkProjectToArea.mutate({ projectId, areaId: area.id });
    setIsLinkProjectOpen(false);
  };
  const handleLinkTask = (task: Task) => {
    if (!area) return;
    const nextAreaIds = Array.from(new Set([...getTaskLinkedAreaIds(task), area.id]));
    updateTask.mutate({ id: task.id, input: { area_ids: nextAreaIds } });
    setIsLinkTaskOpen(false);
  };
  const handleLinkNote = (note: { id: string; linkedAreaIds?: string[] | null; area_id?: string | null }) => {
    if (!area) return;
    const nextAreaIds = Array.from(new Set([
      ...(getNoteLinkedAreaIds(note as Note).filter(Boolean) as string[]),
      area.id,
    ]));
    updateNote.mutate({ id: note.id, input: { area_ids: nextAreaIds } });
    setIsLinkNoteOpen(false);
  };
  const handleLinkResource = (resource: { id: string; linkedAreaIds?: string[] | null; area_id?: string | null }) => {
    if (!area) return;
    const nextAreaIds = Array.from(new Set([
      ...((resource.linkedAreaIds ?? (resource.area_id ? [resource.area_id] : [])).filter(Boolean) as string[]),
      area.id,
    ]));
    updateResource.mutate({ id: resource.id, input: { area_ids: nextAreaIds } });
    setIsLinkResourceOpen(false);
  };
  const handleLinkContact = (contactId: string) => {
    if (!area) return;
    linkContactToArea.mutate({ contactId, areaId: area.id });
    setIsLinkContactOpen(false);
  };

  const handleContactEdit = (contact: Contact) => {
    setEditingContact(contact);
    setIsEditContactOpen(true);
  };

  const handleContactDelete = (contactId: string) => {
    deleteContact.mutate(contactId);
  };

  const handleContactToggleFavorite = (id: string, favorite: boolean) => {
    toggleContactFavorite.mutate({ id, favorite });
  };

  const handleContactArchive = (contactId: string, archive: boolean) => {
    archiveContact.mutate({ id: contactId, archive });
  };

  const handleEditContactSubmit = (values: {
    name: string;
    role: string;
    organization: string;
    group: string;
    phone: string;
    email: string;
    linkedin: string;
    website: string;
    follow_up_interval_days: string;
    notes: string;
  }) => {
    if (!editingContact) return;
    updateContact.mutate(
      {
        id: editingContact.id,
        input: {
          name: values.name,
          role: values.role || null,
          organization: values.organization || null,
          group: values.group || null,
          phone: values.phone || null,
          email: values.email || null,
          linkedin: values.linkedin || null,
          website: values.website || null,
          follow_up_interval_days:
            values.follow_up_interval_days && values.follow_up_interval_days !== "none"
              ? parseInt(values.follow_up_interval_days, 10)
              : null,
          notes: values.notes || null,
        },
      },
      {
        onSuccess: () => {
          setIsEditContactOpen(false);
          setEditingContact(null);
        },
      },
    );
  };

  if (areaError) {
    return (
      <div className="flex flex-col items-center justify-center px-4 py-16">
        <ErrorState message={t("areaDetailContent.failedToLoadThisArea")} onRetry={() => refetchAreaDetail()} />
      </div>
    );
  }

  if (isLoading) {
    return <AreaDetailSkeleton />;
  }

  if (!area) {
    return (
      <div className="flex flex-col gap-6 p-6 content-column-grid mx-auto w-full">
        <Button variant="ghost" onClick={() => router.push(backHref)} className="gap-2">
          <ArrowLeft className="size-4" />
          {t("areaDetailContent.backToAreas")}
        </Button>
        <EmptyState
          icon={Target}
          title={t("areaDetailContent.areaNotFound")}
          description={t("areaDetailContent.thisAreaMayHaveBeenDeletedOrYouDoNotHaveAc")}
          actionLabel={t("areaDetailContent.returnToAreas")}
          onAction={() => router.push(backHref)}
        />
      </div>
    );
  }

  return (
    <div className="content-fade-in reveal-stagger flex flex-col gap-6 p-6 content-column-grid mx-auto w-full">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          onClick={() => router.push(backHref)}
        >
          <ArrowLeft className="size-3.5" />
        </Button>
        <span>/</span>
        <span className="text-foreground">{t("nav.areas")}</span>
        <span>/</span>
        <span className="text-foreground">{area.name}</span>
      </div>

      {/* Properties Header */}
      <div className="rounded-xl border bg-card">
        <div className="flex items-start justify-between gap-3 p-4 sm:gap-4 sm:p-6">
          <div className="flex items-start gap-2 sm:gap-4 min-w-0">
            {/* Area Icon — mobile matches AreaCard (w-10/text-lg); desktop keeps detail scale */}
            {area.icon ? (
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center text-lg shrink-0 sm:w-16 sm:h-16 sm:rounded-xl sm:text-2xl"
                style={{ backgroundColor: area.color ? `color-mix(in srgb, ${area.color} 20%, transparent)` : "var(--muted)" }}
              >
                {area.icon}
              </div>
            ) : (
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center text-lg shrink-0 font-bold sm:w-16 sm:h-16 sm:rounded-xl sm:text-2xl"
                style={{
                  backgroundColor: area.color ? `color-mix(in srgb, ${area.color} 20%, transparent)` : "var(--muted)",
                  color: area.color || "var(--foreground)",
                }}
              >
                {area.name.charAt(0).toUpperCase()}
              </div>
            )}

            <div className="min-w-0 space-y-1.5 sm:space-y-2">
              {/* Title — mobile matches AreaCard (font-medium); desktop keeps detail scale */}
              <h1 className="text-base font-medium tracking-tight font-heading truncate sm:text-3xl sm:font-bold sm:overflow-visible sm:whitespace-normal">
                {area.name}
              </h1>

              {/* Badges row */}
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <Badge variant="secondary" className={cn("text-xs", AREA_TYPE_COLORS[areaType.toLowerCase()] ?? AREA_TYPE_FALLBACK)}>
                  {areaType}
                </Badge>
                {area.inactive && (
                  <Badge variant="outline" className="text-xs text-muted-foreground">
                    {t("goals.tabs.inactive")}
                  </Badge>
                )}
                {area.archive && (
                  <Badge variant="outline" className="text-xs">
                    {t("areas.tabs.archived")}
                  </Badge>
                )}
              </div>

              {/* Description */}
              {area.description && (
                <p className="text-xs text-muted-foreground sm:text-sm">{area.description}</p>
              )}
            </div>
          </div>

          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsPropertiesOpen(!isPropertiesOpen)}
            className="gap-1 shrink-0 text-xs sm:text-sm"
          >
            {t("areaDetailContent.properties")}
            {isPropertiesOpen ? (
              <ChevronDownIcon className="size-3.5" />
            ) : (
              <ChevronRightIcon className="size-3.5" />
            )}
          </Button>
        </div>

        {/* Activity Rollups — mobile: icon + count (AreaCard); desktop: bubble chips */}
        <div className="flex flex-wrap items-center gap-4 px-4 pb-4 text-sm text-muted-foreground sm:hidden">
          <button
            type="button"
            onClick={() => scrollToSection("goals")}
            className="flex items-center gap-1 transition-colors hover:text-foreground"
            title={t("nav.goals")}
          >
            <ENTITY_ICONS.goal size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{rollups.goalCount}</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToSection("projects")}
            className="flex items-center gap-1 transition-colors hover:text-foreground"
            title={t("nav.projects")}
          >
            <ENTITY_ICONS.project size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{rollups.projectCount}</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToSection("tasks")}
            className="flex items-center gap-1 transition-colors hover:text-foreground"
            title={t("nav.tasks")}
          >
            <ENTITY_ICONS.task size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{rollups.taskCount}</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToSection("notes")}
            className="flex items-center gap-1 transition-colors hover:text-foreground"
            title={t("nav.notes")}
          >
            <ENTITY_ICONS.note size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{rollups.noteCount}</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToSection("resources")}
            className="flex items-center gap-1 transition-colors hover:text-foreground"
            title={t("nav.resources")}
          >
            <ENTITY_ICONS.resource size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{rollups.resourceCount}</span>
          </button>
        </div>
        <div className="hidden flex-wrap items-center gap-4 px-6 pb-4 sm:flex">
          <button
            type="button"
            onClick={() => scrollToSection("goals")}
            className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors hover:bg-muted/50"
          >
            <span className="tabular-nums text-foreground">
              {rollups.goalCount}
            </span>
            <span className="text-muted-foreground">{t("nav.goals")}</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToSection("projects")}
            className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors hover:bg-muted/50"
          >
            <span className="tabular-nums text-foreground">
              {rollups.projectCount}
            </span>
            <span className="text-muted-foreground">{t("nav.projects")}</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToSection("tasks")}
            className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors hover:bg-muted/50"
          >
            <span className="tabular-nums text-foreground">
              {rollups.taskCount}
            </span>
            <span className="text-muted-foreground">{t("nav.tasks")}</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToSection("notes")}
            className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors hover:bg-muted/50"
          >
            <span className="tabular-nums text-foreground">
              {rollups.noteCount}
            </span>
            <span className="text-muted-foreground">{t("nav.notes")}</span>
          </button>
          <button
            type="button"
            onClick={() => scrollToSection("resources")}
            className="flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors hover:bg-muted/50"
          >
            <span className="tabular-nums text-foreground">
              {rollups.resourceCount}
            </span>
            <span className="text-muted-foreground">{t("nav.resources")}</span>
          </button>
        </div>

        {/* Collapsible Properties Panel */}
        {isPropertiesOpen && (
          <>
            <Separator />
            <div className="space-y-4 p-4 sm:p-6">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-6 md:grid-cols-4">
                {/* Type */}
                <div>
                  <Label className="text-xs text-muted-foreground">{t("areaDetailContent.type")}</Label>
                  <p className="mt-1 text-sm font-medium sm:text-base">{areaType}</p>
                </div>
                {/* Status */}
                <div>
                  <Label className="text-xs text-muted-foreground">{t("areaDetailContent.status")}</Label>
                  <p className="mt-1 text-sm font-medium sm:text-base">{STATUS_LABELS[areaStatus]}</p>
                </div>
                {/* Icon */}
                <div>
                  <Label className="text-xs text-muted-foreground">{t("areaDetailContent.icon")}</Label>
                  <p className="mt-1 text-sm font-medium sm:text-base">{area.icon || "None"}</p>
                </div>
                {/* Color */}
                <div>
                  <Label className="text-xs text-muted-foreground">{t("areaDetailContent.color")}</Label>
                  <div className="mt-1 flex items-center gap-2">
                    {area.color && (
                      <div
                        className="size-4 rounded-full border"
                        style={{ backgroundColor: area.color }}
                      />
                    )}
                    <span className="text-sm font-medium sm:text-base">{area.color || "None"}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => router.push(`/areas/${area.slug || area.id}/edit`)}
                  className="gap-1.5"
                >
                  <Edit className="size-3.5" />
                  {t("areaDetailContent.editArea")}
                </Button>
                <DeleteEntityPopover
                  variant="detail"
                  entityLabel="area"
                  entityName={area.name}
                  requireTypedConfirmation
                  disabled={deleteArea.isPending}
                  onConfirm={() => {
                    void handleDeleteArea();
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-6">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="area-inactive"
                    checked={area.inactive}
                    disabled={updateArea.isPending}
                    onCheckedChange={(checked) => handleInactiveToggle(checked === true)}
                  />
                  <Label htmlFor="area-inactive" className="cursor-pointer text-sm">
                    {t("goals.tabs.inactive")}
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="area-archived"
                    checked={area.archive}
                    disabled={archiveArea.isPending}
                    onCheckedChange={(checked) => handleArchiveToggle(checked === true)}
                  />
                  <Label htmlFor="area-archived" className="cursor-pointer text-sm">
                    {t("areas.tabs.archived")}
                  </Label>
                </div>
              </div>

              {area.description && (
                <div>
                  <Label className="text-xs text-muted-foreground">{t("areaDetailContent.description")}</Label>
                  <p className="mt-1 text-sm">{area.description}</p>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Linked Goals Section */}
      <div ref={projectsRef}>
        <GoalDetailSection
          id="goals"
          entityType="goals"
          tabs={[
            { value: "active", label: "Active", count: goalTabCounts.active },
            { value: "short", label: t("goals.tabs.short"), count: goalTabCounts.short },
            { value: "mid", label: t("goals.tabs.mid"), count: goalTabCounts.mid },
            { value: "long", label: t("goals.tabs.long"), count: goalTabCounts.long },
            { value: "inactive", label: "Inactive", count: goalTabCounts.inactive },
            { value: "completed", label: "Completed", count: goalTabCounts.completed },
            { value: "archived", label: "Archive", count: goalTabCounts.archived },
          ]}
          activeTab={goalTab}
          onTabChange={setGoalTab}
          isLoading={isLoading}
          emptyTitle={t("areaDetailContent.noGoalsLinkedToThisArea")}
          emptyDescription={t("areaDetailContent.createAGoalToTrackObjectivesForThisArea")}
          onCreateNew={() => setIsNewGoalOpen(true)}
          createLabel={t("action.newGoal")}
          onLinkExisting={() => setIsLinkGoalOpen(true)}
          linkLabel={t("areaDetailContent.linkGoal")}
        >
          {filteredGoals.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredGoals.map((goal) => {
                const goalReturnTo = buildReturnTo(`/areas/${area.slug ?? area.id}`);
                const goalAreaIds = getGoalLinkedAreaIds(goal);
                const goalAreaNames = goalAreaIds
                  .map((id) => areaNamesById.get(id))
                  .filter((name): name is string => Boolean(name));
                const goalAreaIcons = goalAreaIds.map(
                  (id) => areaIconsById.get(id) ?? null,
                );
                return (
                  <GoalCard
                    key={goal.id}
                    goal={goal}
                    areaName={area.name}
                    areaNames={goalAreaNames.length > 0 ? goalAreaNames : [area.name]}
                    areaIcons={goalAreaIcons.length > 0 ? goalAreaIcons : [area.icon ?? null]}
                    onEdit={() => router.push(`${buildGoalDetailHref(goal)}?returnTo=${encodeReturnTo(goalReturnTo)}&chain=${areaReturnToChain}`)}
                    onRestore={(g) => restoreGoal.mutate(g.id)}
                    onArchive={(g) => archiveGoal.mutate(g.id)}
                    rollups={goalRollups.get(goal.id)}
                  />
                );
              })}
            </div>
          ) : null}
        </GoalDetailSection>
      </div>

      {/* Linked Projects Section */}
      <div ref={projectsRef}>
        <GoalDetailSection
          id="projects"
          entityType="projects"
          tabs={[
            { value: "all", label: "All", count: rollups.projectCount },
            { value: "inbox", label: "Inbox", count: projectTabCounts.planning },
            { value: "planning", label: "Planning", count: projectTabCounts.planning },
            { value: "in_progress", label: t("projects.tabs.inProgress"), count: projectTabCounts.in_progress },
            { value: "on_hold", label: t("projects.tabs.onHold"), count: projectTabCounts.on_hold },
            { value: "by_status", label: t("projects.tabs.byStatus") },
            { value: "by_goal", label: t("tasks.tabs.byGoal") },
            { value: "completed", label: "Completed", count: projectTabCounts.completed },
            { value: "archived", label: "Archive", count: projectTabCounts.archived },
          ]}
          activeTab={projectTab}
          onTabChange={setProjectTab}
          isLoading={isLoading}
          emptyTitle={t("areaDetailContent.noProjectsLinkedToThisArea")}
          emptyDescription={t("areaDetailContent.createAProjectToTrackWorkInThisArea")}
          onCreateNew={() => setIsNewProjectOpen(true)}
          createLabel={t("action.newProject")}
          onLinkExisting={() => setIsLinkProjectOpen(true)}
          linkLabel={t("goalDetailContent.linkProject")}
        >
          {projectTab === "by_status" ? (
            <KanbanBoard
              projects={(areaData?.projects ?? []).filter((p) => !p.is_archived)}
              areas={allAreasList}
              onProjectClick={(project) => router.push(`/projects/${project.slug ?? project.id}?returnTo=${encodeReturnTo(buildReturnTo(`/areas/${area.slug ?? area.id}`))}&chain=${areaReturnToChain}`)}
            />
          ) : projectTab === "by_goal" ? (
            <ProjectsByGoalView
              groups={projectsByGoalGroups}
              areaNames={areaNamesById}
              areaIcons={areaIconsById}
              duplicateIndices={new Map()}
              isLoading={isLoading}
              onEdit={(project) => router.push(`/projects/${project.slug ?? project.id}?returnTo=${encodeReturnTo(buildReturnTo(`/areas/${area.slug ?? area.id}`))}&chain=${areaReturnToChain}`)}
              onCreateProject={(goalId) => {
                setNewProjectGoalId(goalId === "unassigned" ? null : goalId);
                setIsNewProjectOpen(true);
              }}
              returnTo={buildReturnTo(`/areas/${area.slug ?? area.id}`)}
              returnToChain={areaReturnToChain}
            />
          ) : filteredProjects.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredProjects.map((project) => {
                const projectReturnTo = buildReturnTo(`/areas/${area.slug ?? area.id}`);
                const linkedAreaIds = getProjectLinkedAreaIds(project);
                const projectAreaNames = linkedAreaIds
                  .map((id) => areaNamesById.get(id))
                  .filter((name): name is string => Boolean(name));
                const projectAreaIcons = linkedAreaIds.map(
                  (id) => areaIconsById.get(id) ?? null,
                );
                return (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    areaName={area.name}
                    areaNames={projectAreaNames.length > 0 ? projectAreaNames : [area.name]}
                    areaIcons={
                      projectAreaIcons.length > 0 ? projectAreaIcons : [area.icon ?? null]
                    }
                    returnTo={projectReturnTo}
                    returnToChain={areaReturnToChain}
                    onArchive={(p) => archiveProject.mutate(p.id)}
                    onRestore={(p) => restoreProject.mutate(p.id)}
                  />
                );
              })}
            </div>
          ) : null}
        </GoalDetailSection>
      </div>

      {/* Linked Tasks Section */}
      <div ref={tasksRef}>
        <GoalDetailSection
          id="tasks"
          entityType="tasks"
          tabs={[
            { value: "all", label: "All", count: taskTabCounts.all },
            { value: "inbox", label: "Inbox", count: taskTabCounts.inbox },
            { value: "upcoming", label: "Upcoming", count: taskTabCounts.upcoming },
            { value: "overdue", label: "Overdue", count: taskTabCounts.overdue },
            { value: "by_goal", label: t("tasks.tabs.byGoal") },
            { value: "by_project", label: t("tasks.tabs.byProject") },
            { value: "completed", label: "Completed", count: taskTabCounts.completed },
            { value: "archived", label: "Archived", count: taskTabCounts.archived },
          ]}
          activeTab={taskTab}
          onTabChange={setTaskTab}
          isLoading={isLoading}
          emptyTitle={t("areaDetailContent.noTasksLinkedToThisArea")}
          emptyDescription={t("areaDetailContent.createATaskToTrackWorkInThisArea")}
          onCreateNew={() => setIsNewTaskOpen(true)}
          createLabel={t("action.newTask")}
          onLinkExisting={() => setIsLinkTaskOpen(true)}
          linkLabel={t("goalDetailContent.linkTask")}
        >
          {taskTab === "by_goal" ? (
            <TasksByGroupView
              groups={taskGroupsByGoal}
              areaMap={areaMap}
              goalMap={goalMap}
              projectMap={projectMap}
              onCompletionToggle={handleTaskCompletion}
              onFocusToggle={handleTaskFocus}
              onNameSave={handleTaskNameSave}
              onEdit={(task) => {
                setEditingTask(task);
                setIsTaskEditOpen(true);
              }}
              onArchiveToggle={handleTaskArchiveToggle}
              onPermanentDelete={handlePermanentDelete}
              onNewTask={handleNewGroupTask}
              getLinkedAreaNames={(task) => getTaskLinkedAreaNames(task, areaNamesById)}
              getLinkedAreaIcons={(task) => getTaskLinkedAreaIcons(task, areaIconsById)}
              getLinkedGoalNames={(task) => getTaskLinkedGoalNames(task, allGoalsById)}
              getLinkedProjectNames={(task) => getTaskLinkedProjectNames(task, projectsById)}
              emptyMessage={t("tasks.empty.byGoal")}
            />
          ) : taskTab === "by_project" ? (
            <TasksByGroupView
              groups={taskGroupsByProject}
              areaMap={areaMap}
              goalMap={goalMap}
              projectMap={projectMap}
              onCompletionToggle={handleTaskCompletion}
              onFocusToggle={handleTaskFocus}
              onNameSave={handleTaskNameSave}
              onEdit={(task) => {
                setEditingTask(task);
                setIsTaskEditOpen(true);
              }}
              onArchiveToggle={handleTaskArchiveToggle}
              onPermanentDelete={handlePermanentDelete}
              onNewTask={handleNewGroupTask}
              getLinkedAreaNames={(task) => getTaskLinkedAreaNames(task, areaNamesById)}
              getLinkedAreaIcons={(task) => getTaskLinkedAreaIcons(task, areaIconsById)}
              getLinkedGoalNames={(task) => getTaskLinkedGoalNames(task, allGoalsById)}
              getLinkedProjectNames={(task) => getTaskLinkedProjectNames(task, projectsById)}
              emptyMessage={t("tasks.empty.byProject")}
            />
          ) : filteredTasks.length > 0 ? (
            <TaskList
              tasks={filteredTasks}
              variant="card"
              getLinkedAreaNames={(task) => getTaskLinkedAreaNames(task, areaNamesById)}
              getLinkedAreaIcons={(task) => getTaskLinkedAreaIcons(task, areaIconsById)}
              getLinkedGoalNames={(task) => getTaskLinkedGoalNames(task, allGoalsById)}
              getLinkedProjectNames={(task) => getTaskLinkedProjectNames(task, projectsById)}
              onCompletionToggle={handleTaskCompletion}
              onFocusToggle={handleTaskFocus}
              onNameSave={handleTaskNameSave}
              onEdit={(task) => { setEditingTask(task); setIsTaskEditOpen(true); }}
              onArchiveToggle={handleTaskArchiveToggle}
              onPermanentDelete={handlePermanentDelete}
            />
          ) : null}
        </GoalDetailSection>
      </div>

      {/* Linked Notes Section */}
      <div ref={notesRef}>
        <GoalDetailSection
          id="notes"
          entityType="notes"
          tabs={[
            { value: "all", label: "All", count: noteTabCounts.all },
            { value: "inbox", label: "Inbox", count: noteTabCounts.inbox },
            { value: "to_review", label: t("notes.tabs.toReview"), count: noteTabCounts.to_review },
            { value: "active", label: "Active", count: noteTabCounts.active },
            { value: "by_goal", label: t("tasks.tabs.byGoal") },
            { value: "by_project", label: t("tasks.tabs.byProject") },
            { value: "completed", label: "Completed", count: noteTabCounts.completed },
            { value: "archived", label: "Archive", count: noteTabCounts.archived },
          ]}
          activeTab={noteTab}
          onTabChange={setNoteTab}
          isLoading={isLoading}
          emptyTitle={t("areaDetailContent.noNotesLinkedToThisArea")}
          emptyDescription={t("areaDetailContent.createANoteToCaptureThoughtsForThisArea")}
          onCreateNew={() => area && router.push(`/notes/new?areaId=${area.id}&returnTo=${encodeReturnTo(buildReturnTo(`/areas/${area.slug ?? area.id}`))}&chain=${areaReturnToChain}`)}
          createLabel={t("action.newNote")}
          onLinkExisting={() => setIsLinkNoteOpen(true)}
          linkLabel={t("goalDetailContent.linkNote")}
        >
          {(noteTab === "by_goal" || noteTab === "by_project") ? (
            <NotesByGroupView
              groups={noteTab === "by_goal" ? noteGroupsByGoal : noteGroupsByProject}
              renderNote={(note) => {
                const noteReturnTo = buildReturnTo(`/areas/${area.slug ?? area.id}`);
                const noteAreas = getNoteLinkedAreaIds(note)
                  .map((id) => { const name = areaNamesById.get(id); return name ? { name, icon: areaIconsById.get(id) ?? null } : null; })
                  .filter((a): a is { name: string; icon: string | null } => Boolean(a));
                const noteGoalNames = getNoteLinkedGoalIds(note).map((id) => allGoalsById.get(id)).filter((n): n is string => Boolean(n));
                const noteProjectNames = getNoteLinkedProjectIds(note).map((id) => projectsById.get(id)).filter((n): n is string => Boolean(n));
                const noteTaskNames = getNoteLinkedTaskIds(note).map((id) => tasksById.get(id)).filter((n): n is string => Boolean(n));
                return (
                  <NoteRow
                    note={note}
                    returnTo={noteReturnTo}
                    returnToChain={areaReturnToChain}
                    areas={noteAreas}
                    goalNames={noteGoalNames}
                    projectNames={noteProjectNames}
                    taskNames={noteTaskNames}
                    onPinToggle={(id, pin) => togglePinNote.mutate({ id, pin })}
                    onFavoriteToggle={(id, favorite) => toggleFavoriteNote.mutate({ id, favorite })}
                    onSaveStatusChange={(id, saved) => updateNote.mutate({ id, input: { status: saved ? "completed" : "inbox" } })}
                    onArchive={(id) => archiveNote.mutate(id)}
                    onRestore={(id) => restoreNote.mutate(id)}
                    onDelete={(id) => deleteNote.mutate(id)}
                  />
                );
              }}
              onNewNote={(groupId) => {
                const params = new URLSearchParams();
                params.set("areaId", area.id);
                params.set("returnTo", buildReturnTo(`/areas/${area.slug ?? area.id}`));
                params.set("chain", JSON.stringify(getRawReturnToChain(searchParams)));
                if (noteTab === "by_goal") {
                  params.set("goalId", groupId);
                } else {
                  params.set("projectId", groupId);
                }
                router.push(`/notes/new?${params.toString()}`);
              }}
              emptyMessage={noteTab === "by_goal" ? t("notes.group.byGoal") : t("notes.group.byProject")}
            />
          ) : filteredNotes.length > 0 ? (
            <div className="rounded-lg border bg-card">
              {filteredNotes.map((note) => {
                const noteReturnTo = buildReturnTo(`/areas/${area.slug ?? area.id}`);
                const noteAreas = getNoteLinkedAreaIds(note)
                  .map((id) => { const name = areaNamesById.get(id); return name ? { name, icon: areaIconsById.get(id) ?? null } : null; })
                  .filter((a): a is { name: string; icon: string | null } => Boolean(a));
                const noteGoalNames = getNoteLinkedGoalIds(note).map((id) => allGoalsById.get(id)).filter((n): n is string => Boolean(n));
                const noteProjectNames = getNoteLinkedProjectIds(note).map((id) => projectsById.get(id)).filter((n): n is string => Boolean(n));
                const noteTaskNames = getNoteLinkedTaskIds(note)
                  .map((id) => tasksById.get(id))
                  .filter((n): n is string => Boolean(n));
                return (
                  <NoteRow
                    key={note.id}
                    note={note}
                    returnTo={noteReturnTo}
                    returnToChain={areaReturnToChain}
                    areas={noteAreas}
                    goalNames={noteGoalNames}
                    projectNames={noteProjectNames}
                    taskNames={noteTaskNames}
                    onPinToggle={(id, pin) => togglePinNote.mutate({ id, pin })}
                    onFavoriteToggle={(id, favorite) => toggleFavoriteNote.mutate({ id, favorite })}
                    onSaveStatusChange={(id, saved) => updateNote.mutate({ id, input: { status: saved ? "completed" : "inbox" } })}
                    onArchive={(id) => archiveNote.mutate(id)}
                    onRestore={(id) => restoreNote.mutate(id)}
                    onDelete={(id) => deleteNote.mutate(id)}
                  />
                );
              })}
            </div>
          ) : null}
        </GoalDetailSection>
      </div>

      {/* Linked Resources Section */}
      <div ref={resourcesRef}>
        <GoalDetailSection
          id="resources"
          entityType="resources"
          tabs={[
            { value: "all", label: "All", count: resourceTabCounts.all },
            { value: "inbox", label: "Inbox", count: resourceTabCounts.inbox },
            { value: "to_review", label: t("notes.tabs.toReview"), count: resourceTabCounts.to_review },
            { value: "active", label: "Active", count: resourceTabCounts.active },
            { value: "by_goal", label: t("tasks.tabs.byGoal") },
            { value: "by_project", label: t("tasks.tabs.byProject") },
            { value: "completed", label: "Completed", count: resourceTabCounts.completed },
            { value: "archived", label: "Archive", count: resourceTabCounts.archived },
          ]}
          activeTab={resourceTab}
          onTabChange={setResourceTab}
          isLoading={isLoading}
          emptyTitle={t("areaDetailContent.noResourcesLinkedToThisArea")}
          emptyDescription={t("areaDetailContent.addResourcesToTrackExternalReferencesForTh")}
          onCreateNew={() => setIsNewResourceOpen(true)}
          createLabel={t("areaDetailContent.newResource")}
          onLinkExisting={() => setIsLinkResourceOpen(true)}
          linkLabel={t("goalDetailContent.linkResource")}
        >
          {(resourceTab === "by_goal" || resourceTab === "by_project") ? (
            <ResourcesByGroupView
              groups={resourceTab === "by_goal" ? resourceGroupsByGoal : resourceGroupsByProject}
              getAreas={(resource) => {
                const ids = (resource.linkedAreaIds && resource.linkedAreaIds.length > 0)
                  ? resource.linkedAreaIds
                  : (resource.area_id ? [resource.area_id] : []);
                return ids
                  .map((id) => ({ name: areaNamesById.get(id), icon: areaIconsById.get(id) ?? null }))
                  .filter((e): e is { name: string; icon: string | null } => Boolean(e.name));
              }}
              getGoalNames={(resource) => (resource.linkedGoalIds ?? []).map((id) => allGoalsById.get(id)).filter((n): n is string => Boolean(n))}
              getProjectNames={(resource) => getResourceLinkedProjectIds(resource).map((id) => projectsById.get(id)).filter((n): n is string => Boolean(n))}
              getTaskNames={(resource) => (resource.linkedTaskIds ?? []).map((id) => tasksById.get(id)).filter((n): n is string => Boolean(n))}
              getTopicName={(resource) => resource.topic_id ? topicNamesMap.get(resource.topic_id) : undefined}
              onToggleFavorite={(id, favorite) => toggleFavoriteResource.mutate({ id, favorite })}
              onArchive={(id) => archiveResource.mutate(id)}
              onUnarchive={(id) => unarchiveResource.mutate(id)}
              onDelete={(id) => deleteResource.mutate(id)}
              onEdit={(r) => setEditingResource(r)}
              onSaveStatusChange={(id, saved) => updateResource.mutate({ id, input: { status: saved ? "completed" : "inbox" } })}
              onNewResource={(groupId) => {
                if (resourceTab === "by_goal") {
                  setNewResourceGoalId(groupId === "unassigned" ? null : groupId);
                  setNewResourceProjectId(null);
                } else {
                  setNewResourceGoalId(null);
                  setNewResourceProjectId(groupId === "unassigned" ? null : groupId);
                }
                setIsNewResourceOpen(true);
              }}
              emptyMessage={resourceTab === "by_goal" ? t("areaDetailContent.resourcesWillBeGroupedByGoalHere") : t("areaDetailContent.resourcesWillBeGroupedByProjectHere")}
            />
          ) : filteredResources.length > 0 ? (
            <div className="rounded-lg border border-border">
              {filteredResources.map((resource) => {
                const resourceAreaIds = (resource.linkedAreaIds && resource.linkedAreaIds.length > 0)
                  ? resource.linkedAreaIds
                  : (resource.area_id ? [resource.area_id] : []);
                const resourceAreas = resourceAreaIds
                  .map((id) => ({
                    name: areaNamesById.get(id),
                    icon: areaIconsById.get(id) ?? null,
                  }))
                  .filter(
                    (e): e is { name: string; icon: string | null } => Boolean(e.name),
                  );
                const resourceGoalNames = (resource.linkedGoalIds ?? [])
                  .map((id) => allGoalsById.get(id))
                  .filter((name): name is string => Boolean(name));
                const resourceProjectNames = getResourceLinkedProjectIds(resource)
                  .map((id) => projectsById.get(id))
                  .filter((n): n is string => Boolean(n));
                const resourceTaskNames = (resource.linkedTaskIds ?? [])
                  .map((id) => tasksById.get(id))
                  .filter((name): name is string => Boolean(name));
                return (
                  <ResourceRow
                    key={resource.id}
                    resource={resource}
                    areas={resourceAreas}
                    goalNames={resourceGoalNames}
                    projectNames={resourceProjectNames}
                    taskNames={resourceTaskNames}
                    topicName={resource.topic_id ? topicNamesMap.get(resource.topic_id) : undefined}
                    onToggleFavorite={(id, favorite) =>
                      toggleFavoriteResource.mutate({ id, favorite })
                    }
                    onSaveStatusChange={(id, saved) => updateResource.mutate({ id, input: { status: saved ? "completed" : "inbox" } })}
                    onArchive={(id) => archiveResource.mutate(id)}
                    onUnarchive={(id) => unarchiveResource.mutate(id)}
                    onDelete={(id) => deleteResource.mutate(id)}
                    onEdit={(r) => setEditingResource(r)}
                  />
                );
              })}
            </div>
          ) : null}
        </GoalDetailSection>
      </div>

      {/* People Section */}
      <div ref={peopleRef}>
        <GoalDetailSection
          id="people"
          entityType="people"
          heading={t("nav.contacts")}
          tabs={contactTabs}
          activeTab={contactTab}
          onTabChange={setContactTab}
          isLoading={isLoading}
          emptyTitle={t("areaDetailContent.noPeopleLinkedToThisArea")}
          emptyDescription={t("areaDetailContent.addPeopleToTrackRelationshipsThatContribut")}
          onCreateNew={() => setIsNewContactOpen(true)}
          createLabel={t("areaDetailContent.newContact")}
          onLinkExisting={() => setIsLinkContactOpen(true)}
          linkLabel={t("goalDetailContent.linkContact")}
        >
          {contactTab === "follow_up" ? (
            <ContactsFollowUpView
              sections={followUpSections}
              onEdit={handleContactEdit}
              onDelete={handleContactDelete}
              onToggleFavorite={handleContactToggleFavorite}
              onArchive={handleContactArchive}
            />
          ) : contactTab === "by_group" ? (
            <ContactsByCategoryView
              sections={groupSections}
              onCreateInSection={handleCreateInSection}
              onEdit={handleContactEdit}
              onDelete={handleContactDelete}
              onToggleFavorite={handleContactToggleFavorite}
              onArchive={handleContactArchive}
            />
          ) : contactTab === "by_goal" ? (
            <ContactsByCategoryView
              sections={goalSections}
              onCreateInSection={handleCreateInSection}
              onEdit={handleContactEdit}
              onDelete={handleContactDelete}
              onToggleFavorite={handleContactToggleFavorite}
              onArchive={handleContactArchive}
            />
          ) : contactTab === "by_project" ? (
            <ContactsByCategoryView
              sections={projectSections}
              onCreateInSection={handleCreateInSection}
              onEdit={handleContactEdit}
              onDelete={handleContactDelete}
              onToggleFavorite={handleContactToggleFavorite}
              onArchive={handleContactArchive}
            />
          ) : filteredContacts.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {filteredContacts.map((contact) => (
                <div key={contact.id} className="relative">
                  <ContactCard
                    contact={contact}
                    onEdit={handleContactEdit}
                    onDelete={handleContactDelete}
                    onToggleFavorite={handleContactToggleFavorite}
                    onArchive={handleContactArchive}
                    returnTo={buildReturnTo(`/areas/${area.slug ?? area.id}`)}
                    returnToChain={areaReturnToChain}
                  />
                </div>
              ))}
            </div>
          ) : null}
        </GoalDetailSection>
      </div>

      {/* Inline Goal Creation */}
      <GoalDialog
        open={isNewGoalOpen}
        onOpenChange={setIsNewGoalOpen}
        defaultAreaIds={newGoalDefaultAreaIds}
        onSuccess={() => setIsNewGoalOpen(false)}
      />

      {/* Inline Project Creation */}
      <ProjectDialog
        open={isNewProjectOpen}
        onOpenChange={(open) => {
          setIsNewProjectOpen(open);
          if (!open) setNewProjectGoalId(null);
        }}
        defaultAreaIds={newProjectDefaultAreaIds}
        goalId={newProjectGoalId ?? undefined}
        onSuccess={() => {
          setIsNewProjectOpen(false);
          setNewProjectGoalId(null);
        }}
      />

      {/* Inline Task Creation */}
      <TaskDialog
        open={isNewTaskOpen}
        onOpenChange={setIsNewTaskOpen}
        defaultAreaId={area?.id}
        defaultGoalId={newTaskGoalId ?? undefined}
        defaultProjectId={newTaskProjectId ?? undefined}
        onSuccess={() => {
          setIsNewTaskOpen(false);
          setNewTaskGoalId(null);
          setNewTaskProjectId(null);
        }}
      />

      {/* Task Edit Dialog */}
      <TaskDialog
        open={isTaskEditOpen}
        onOpenChange={(open) => {
          setIsTaskEditOpen(open);
          if (!open) setEditingTask(null);
        }}
        task={editingTask}
        onSuccess={() => refetchAreaDetail()}
        onArchiveToggle={(task) => {
          handleTaskArchiveToggle(task);
          setEditingTask(null);
        }}
        onPermanentDelete={(id) => {
          handlePermanentDelete(id);
          setEditingTask(null);
        }}
      />

      {/* Note creation navigates directly to /notes/new */}

      {/* Inline Contact Creation */}
      <ContactDialog
        open={isNewContactOpen}
        onOpenChange={(open) => {
          setIsNewContactOpen(open);
          if (!open) setCreateDefaults(undefined);
        }}
        contact={null}
        defaults={createDefaults ?? { area_ids: area?.id ? [area.id] : [] }}
        onSubmit={handleCreateContactWithDefaults}
      />

      {/* Contact Edit Dialog */}
      <ContactDialog
        open={isEditContactOpen}
        onOpenChange={(open) => {
          setIsEditContactOpen(open);
          if (!open) setEditingContact(null);
        }}
        contact={editingContact}
        onSubmit={handleEditContactSubmit}
      />

      {/* Inline Resource Creation */}
      <ResourceDialog
        open={isNewResourceOpen}
        onOpenChange={(open) => {
          setIsNewResourceOpen(open);
          if (!open) {
            setNewResourceGoalId(null);
            setNewResourceProjectId(null);
          }
        }}
        initialAreaIds={area?.id ? [area.id] : []}
        initialGoalIds={newResourceGoalId ? [newResourceGoalId] : []}
        initialProjectId={newResourceProjectId ?? undefined}
        onSubmit={async (input) => {
          await createResource.mutateAsync(input as CreateResourceInput);
          setIsNewResourceOpen(false);
          setNewResourceGoalId(null);
          setNewResourceProjectId(null);
        }}
        isPending={createResource.isPending}
      />

      {/* Resource Edit Dialog */}
      <ResourceDialog
        open={!!editingResource}
        onOpenChange={(open) => { if (!open) setEditingResource(null); }}
        resource={editingResource}
        onSubmit={async (input) => {
          if (editingResource) {
            await updateResource.mutateAsync({ id: editingResource.id, input });
          }
          setEditingResource(null);
        }}
        isPending={updateResource.isPending}
      />

      {/* Link existing dialogs */}
      <LinkEntityDialog
        open={isLinkGoalOpen}
        onOpenChange={setIsLinkGoalOpen}
        title={t("areaDetailContent.linkGoal")}
        emptyMessage={t("areaDetailContent.noMoreActiveGoalsAvailableToLink")}
        candidates={linkGoalCandidates}
        getKey={(g) => g.id}
        getSearchText={(g) => g.name}
        renderItem={(g) => <p className="truncate font-medium">{g.name}</p>}
        onLink={(g) => handleLinkGoal(g.id)}
      />
      <LinkEntityDialog
        open={isLinkProjectOpen}
        onOpenChange={setIsLinkProjectOpen}
        title={t("areaDetailContent.linkProject")}
        emptyMessage={t("areaDetailContent.noMoreActiveProjectsAvailableToLink")}
        candidates={linkProjectCandidates}
        getKey={(p) => p.id}
        getSearchText={(p) => p.name}
        renderItem={(p) => <p className="truncate font-medium">{p.name}</p>}
        onLink={(p) => handleLinkProject(p.id)}
      />
      <LinkEntityDialog
        open={isLinkTaskOpen}
        onOpenChange={setIsLinkTaskOpen}
        title={t("areaDetailContent.linkTask")}
        emptyMessage={t("areaDetailContent.noMoreActiveTasksAvailableToLink")}
        candidates={linkTaskCandidates}
        getKey={(t) => t.id}
        getSearchText={(t) => t.name}
        renderItem={(t) => <p className="truncate font-medium">{t.name}</p>}
        onLink={(t) => handleLinkTask(t)}
      />
      <LinkEntityDialog
        open={isLinkNoteOpen}
        onOpenChange={setIsLinkNoteOpen}
        title={t("areaDetailContent.linkNote")}
        emptyMessage={t("areaDetailContent.noMoreActiveNotesAvailableToLink")}
        candidates={linkNoteCandidates}
        getKey={(n) => n.id}
        getSearchText={(n) => n.name}
        renderItem={(n) => <p className="truncate font-medium">{n.name}</p>}
        onLink={(n) => handleLinkNote(n)}
      />
      <LinkEntityDialog
        open={isLinkResourceOpen}
        onOpenChange={setIsLinkResourceOpen}
        title={t("areaDetailContent.linkResource")}
        emptyMessage={t("areaDetailContent.noMoreActiveResourcesAvailableToLink")}
        candidates={linkResourceCandidates}
        getKey={(r) => r.id}
        getSearchText={(r) => r.name}
        renderItem={(r) => <p className="truncate font-medium">{r.name}</p>}
        onLink={(r) => handleLinkResource(r)}
      />
      <LinkEntityDialog
        open={isLinkContactOpen}
        onOpenChange={setIsLinkContactOpen}
        title={t("areaDetailContent.linkContact")}
        emptyMessage={t("areaDetailContent.noMoreActiveContactsAvailableToLink")}
        candidates={linkContactCandidates}
        getKey={(c) => c.id}
        getSearchText={(c) => `${c.name} ${c.organization ?? ""}`}
        renderItem={(c) => (
          <div>
            <p className="truncate font-medium">{c.name}</p>
            {c.organization ? (
              <p className="text-sm text-muted-foreground">{c.organization}</p>
            ) : null}
          </div>
        )}
        onLink={(c) => handleLinkContact(c.id)}
      />
    </div>
  );
}
