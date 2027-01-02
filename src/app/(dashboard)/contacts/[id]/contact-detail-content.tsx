"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  ArrowLeft,
  Edit,
  Link2,
  Mail,
  Phone,
  RotateCcw,
  Star,
  User2,
} from "lucide-react";

import { ContactDialog } from "@/components/entities/contact-dialog";
import { DeleteEntityPopover } from "@/components/entities/delete-entity-popover";
import { ContactDetailRelationshipSections } from "@/components/entities/contact-detail-relationship-sections";
import { ContactLogEntry } from "@/components/entities/contact-log-entry";
import { ContactRelationshipManager } from "@/components/entities/contact-relationship-manager";
import { TaskDialog } from "@/components/entities/task-dialog";
import { EmptyState } from "@/components/views/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ContactDetailSkeleton } from "@/components/entities/detail-skeletons";
import { Textarea } from "@/components/ui/textarea";
import {
  useContactBySlug,
  useContactAreaLinks,
  useContactGoalLinks,
  useContactLogs,
  useContactProjectLinks,
  useContactTaskLinks,
  useCreateContactLog,
  useDeleteContact,
  useToggleContactFavorite,
  useUpdateContact,
  useArchiveContact,
  useUnlinkContactFromTask,
} from "@/lib/hooks/use-contacts";
import { useAreas } from "@/lib/hooks/use-areas";
import { useNotes } from "@/lib/hooks/use-notes";
import { useResources } from "@/lib/hooks/use-resources";
import { relativeTime } from "@/lib/utils/dates";
import { useGoals, useRestoreGoal, useArchiveGoal } from "@/lib/hooks/use-goals";
import { useProjects, useArchiveProject, useRestoreProject } from "@/lib/hooks/use-projects";
import {
  useTasks,
  useArchivedTasks,
  useArchiveTask,
  useCompleteTask,
  useDeleteTask,
  useFocusTask,
  usePermanentDeleteTask,
  useRestoreTask,
  useUpdateTask,
  useUncompleteTask,
} from "@/lib/hooks/use-tasks";
import { useEscapeBack } from "@/lib/hooks/use-escape-back";
import type { Task } from "@/lib/types/domain.types";
import { contactService } from "@/lib/services/contact.service";
import { useUIStore } from "@/lib/stores/ui.store";
import { safeHttpUrl } from "@/lib/utils";
import { mergeProjectQueryResults } from "@/lib/utils/projects";
import { resolveLinkedProjectsAcrossStatuses } from "@/lib/utils/contact-detail-relations";
import { buildReturnToChain, popReturnToHref } from "@/lib/utils/return-to";
import {
  type ContactFormValues,
  buildContactCreateInput,
} from "@/lib/utils/contact-input";


export function ContactDetailContent() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const contactSlug = params.id as string;
  const backHref = popReturnToHref(searchParams, "/contacts");
  const returnToChain = buildReturnToChain(searchParams);
  useEscapeBack(backHref);

  const setPageTitle = useUIStore((s) => s.setPageTitle);
  const { data: contact, isLoading, error } = useContactBySlug(contactSlug);

  useEffect(() => {
    if (contact?.name) setPageTitle(contact.name);
    return () => setPageTitle("");
  }, [contact?.name, setPageTitle]);

  const { data: logs = [] } = useContactLogs(contact?.id ?? "");
  const { data: projectLinks = [] } = useContactProjectLinks(contact?.id ?? "");
  const { data: taskLinks = [] } = useContactTaskLinks(contact?.id ?? "");
  const { data: areaLinks = [] } = useContactAreaLinks(contact?.id ?? "");
  const { data: goalLinks = [] } = useContactGoalLinks(contact?.id ?? "");

  const deleteContact = useDeleteContact();
  const updateContact = useUpdateContact(contactSlug);
  const toggleFavorite = useToggleContactFavorite();
  const archiveContact = useArchiveContact();
  const restoreGoal = useRestoreGoal();
  const archiveGoal = useArchiveGoal();
  const createLog = useCreateContactLog(contact?.id ?? "", contactSlug);
  const archiveProject = useArchiveProject();
  const restoreProject = useRestoreProject();
  const unlinkTask = useUnlinkContactFromTask();

  const { data: activeProjects = [] } = useProjects({});
  const { data: archivedProjects = [] } = useProjects({ status: "archived" });
  const { data: allTasks = [] } = useTasks({});
  const { data: allArchivedTasks = [] } = useArchivedTasks();
  const { data: allAreas = [] } = useAreas({});
  const { data: allNotes = [] } = useNotes({ status: "all" });
  const { data: allResources = [] } = useResources({ status: "all" });
  const { data: allGoals = [] } = useGoals({ status: "all" });
  const allProjects = useMemo(
    () => mergeProjectQueryResults(activeProjects, archivedProjects),
    [activeProjects, archivedProjects],
  );

  const completeTask = useCompleteTask();
  const uncompleteTask = useUncompleteTask();
  const focusTask = useFocusTask();
  const updateTask = useUpdateTask();
  const archiveTask = useArchiveTask();
  const restoreTask = useRestoreTask();
  const permanentDeleteTask = usePermanentDeleteTask();
  const deleteTask = useDeleteTask();

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isRelationshipManagerOpen, setIsRelationshipManagerOpen] = useState(false);
  const [logNote, setLogNote] = useState("");
  const [activeTab, setActiveTab] = useState<"details" | "logs">("details");
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [areaTab, setAreaTab] = useState("active");
  const [goalTab, setGoalTab] = useState("active");
  const [projectTab, setProjectTab] = useState("all");
  const [taskTab, setTaskTab] = useState("all");

  const linkedAreas = useMemo(() => {
    const ids = new Set(areaLinks.map((l) => l.area_id));
    return allAreas.filter((a) => ids.has(a.id));
  }, [areaLinks, allAreas]);

  const linkedGoals = useMemo(() => {
    const ids = new Set(goalLinks.map((l) => l.goal_id));
    return allGoals.filter((g) => ids.has(g.id));
  }, [goalLinks, allGoals]);

  const linkedProjects = useMemo(
    () =>
      resolveLinkedProjectsAcrossStatuses(
        projectLinks,
        activeProjects,
        archivedProjects,
      ),
    [projectLinks, activeProjects, archivedProjects],
  );

  const linkedTasks = useMemo(() => {
    const ids = new Set(taskLinks.map((l) => l.task_id));
    return [
      ...allTasks.filter((t) => ids.has(t.id)),
      ...allArchivedTasks.filter((t) => ids.has(t.id)),
    ];
  }, [taskLinks, allTasks, allArchivedTasks]);

  const contactReturnTo = `/contacts/${contactSlug}`;

  const handleTaskCompletion = useCallback(
    async (taskId: string, isCompleted: boolean) => {
      if (isCompleted) {
        await completeTask.mutateAsync(taskId);
      } else {
        await uncompleteTask.mutateAsync(taskId);
      }
    },
    [completeTask, uncompleteTask],
  );

  const handleTaskFocus = useCallback(
    async (taskId: string, isFocused: boolean) => {
      await focusTask.mutateAsync({ id: taskId, is_focused: isFocused });
    },
    [focusTask],
  );

  const handleTaskNameSave = useCallback(
    async (taskId: string, name: string) => {
      await updateTask.mutateAsync({ id: taskId, input: { name } });
    },
    [updateTask],
  );

  const handleTaskDelete = useCallback(
    async (taskId: string) => {
      await deleteTask.mutateAsync(taskId);
    },
    [deleteTask],
  );

  const handleTaskEdit = useCallback((task: Task) => {
    setEditingTask(task);
  }, []);

  const handleTaskArchiveToggle = useCallback(
    async (task: Task) => {
      if (task.is_archived) {
        await restoreTask.mutateAsync(task.id);
      } else {
        await archiveTask.mutateAsync(task.id);
      }
    },
    [archiveTask, restoreTask],
  );

  const handlePermanentDelete = useCallback(
    (id: string) => {
      permanentDeleteTask.mutate(id);
    },
    [permanentDeleteTask],
  );

  if (isLoading) {
    return <ContactDetailSkeleton />;
  }

  if (error || !contact) {
    return (
      <div className="flex flex-col gap-6 p-6 content-column-grid mx-auto w-full">
        <EmptyState
          icon={User2}
          title={t("contactDetailContent.contactNotFound")}
          description={t("contactDetailContent.thisContactMayHaveBeenDeletedOrTheLinkIsIn")}
          actionLabel="Back to Contacts"
          onAction={() => router.push(backHref)}
        />
      </div>
    );
  }

  const handleEdit = () => setIsEditOpen(true);

  const handleEditSubmit = (values: ContactFormValues) => {
    updateContact.mutate(
      { id: contact.id, input: buildContactCreateInput(values) },
      { onSuccess: () => setIsEditOpen(false) },
    );
  };

  const handleDelete = () => {
    deleteContact.mutate(contact.id, {
      onSuccess: () => router.push("/contacts"),
    });
  };

  const handleToggleFavorite = () => {
    toggleFavorite.mutate({ id: contact.id, favorite: !contact.favorite });
  };

  const handleArchive = () => {
    archiveContact.mutate(
      { id: contact.id, archive: !contact.archive },
      {
        onSuccess: () => {
          router.push("/contacts");
        },
      },
    );
  };

  const handleLogInteraction = () => {
    if (!logNote.trim()) return;
    createLog.mutate(
      { message: logNote.trim() },
      { onSuccess: () => setLogNote("") },
    );
  };

  const handleRelationshipSave = (links: {
    area_ids: string[];
    goal_ids: string[];
    project_ids: string[];
    task_ids: string[];
  }) => {
    updateContact.mutate(
      { id: contact.id, input: links },
      { onSuccess: () => setIsRelationshipManagerOpen(false) },
    );
  };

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
          <span>{t("nav.contacts")}</span>
          <span>/</span>
          <span className="text-foreground">{contact.name}</span>
        </div>

        {/* Main card */}
        <div className="rounded-xl border bg-card">
          {/* Header with avatar, name, role, and actions.
              Mobile sizes match ContactCard; sm+ keeps detail scale. */}
          <div className="flex items-start gap-3 p-4 sm:gap-4 sm:p-6">
            {/* Avatar — mobile: ContactCard (w-10); desktop: detail (w-16) */}
            <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted ring-1 ring-border sm:h-16 sm:w-16 sm:ring-2">
              {contact.image_display_url ? (
                <Image src={contact.image_display_url} alt={contact.name} fill className="object-cover" unoptimized />
              ) : (
                <span className="text-sm font-semibold text-muted-foreground sm:text-2xl">
                  {contact.name.charAt(0).toUpperCase()}
                </span>
              )}
            </div>

            {/* Name and role */}
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
                <h1 className="truncate font-heading text-base font-medium tracking-tight sm:text-2xl sm:font-bold">
                  {contact.name}
                </h1>
                {contact.group && (
                  <Badge variant="secondary" className="text-2xs sm:text-xs">
                    {contact.group}
                  </Badge>
                )}
              </div>
              {(contact.role || contact.organization) && (
                <p className="mt-0.5 truncate text-sm text-muted-foreground">
                  {[contact.role, contact.organization].filter(Boolean).join(" · ")}
                </p>
              )}

              {/* Contact info row — mobile: ContactCard text-xs; desktop: text-sm */}
              <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground sm:text-sm">
                {contact.email && (
                  <a href={`mailto:${contact.email}`} className="flex items-center gap-1 hover:text-foreground">
                    <Mail className="size-3 sm:size-3.5" />
                    {contact.email}
                  </a>
                )}
                {contact.phone && (
                  <a href={`tel:${contact.phone}`} className="flex items-center gap-1 hover:text-foreground">
                    <Phone className="size-3 sm:size-3.5" />
                    {contact.phone}
                  </a>
                )}
              </div>
            </div>

            {/* Action buttons — mobile: icon-sm + row delete like ContactCard; desktop unchanged */}
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                className="sm:size-8"
                onClick={handleToggleFavorite}
                title={contact.favorite ? t("contactDetailContent.removeFromFavorites") : t("contactDetailContent.addToFavorites")}
                aria-label={contact.favorite ? t("contactDetailContent.removeFromFavorites2") : t("contactDetailContent.addToFavorites2")}
              >
                <Star className={`size-3.5 sm:size-4 ${contact.favorite ? "fill-yellow-400 text-yellow-400" : ""}`} />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="sm:size-8"
                onClick={handleEdit}
                title={t("contactDetailContent.editContact")}
                aria-label={t("contactDetailContent.editContact2")}
              >
                <Edit className="size-3.5 sm:size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="sm:size-8"
                onClick={handleArchive}
                title={contact.archive ? "Unarchive" : "Archive"}
                aria-label={contact.archive ? "Unarchive" : "Archive"}
              >
                {contact.archive ? (
                  <RotateCcw className="size-3.5 sm:size-4" />
                ) : (
                  <Archive className="size-3.5 sm:size-4" />
                )}
              </Button>
              <div className="sm:hidden">
                <DeleteEntityPopover
                  variant="row"
                  entityLabel="contact"
                  entityName={contact.name}
                  requireTypedConfirmation={false}
                  disabled={deleteContact.isPending}
                  onConfirm={() => handleDelete()}
                />
              </div>
              <div className="hidden sm:block">
                <DeleteEntityPopover
                  variant="detail"
                  entityLabel="contact"
                  entityName={contact.name}
                  requireTypedConfirmation={false}
                  disabled={deleteContact.isPending}
                  onConfirm={() => handleDelete()}
                />
              </div>
            </div>
          </div>

          {/* Stats row — bubble content matches ContactCard; tighter mobile padding */}
          <div className="flex gap-2 border-t px-4 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
            <div className="flex-1 rounded-md border bg-muted/40 px-2.5 py-1.5 sm:px-3 sm:py-2">
              <p className="mb-0.5 text-2xs text-muted-foreground">{t("contactDetailContent.lastLog")}</p>
              <p className="text-xs font-medium">
                {contact.last_interaction_at
                  ? relativeTime(contact.last_interaction_at)
                  : "Never"}
              </p>
            </div>
            <div className="flex-1 rounded-md border bg-muted/40 px-2.5 py-1.5 sm:px-3 sm:py-2">
              <p className="mb-0.5 text-2xs text-muted-foreground">{t("contactDetailContent.followup")}</p>
              {(() => {
                const daysUntil = contactService.computeDaysUntilFollowUp(
                  contact.last_interaction_at,
                  contact.follow_up_interval_days,
                );
                if (daysUntil === null) {
                  return <p className="text-xs font-medium text-muted-foreground">—</p>;
                }
                if (daysUntil >= 0) {
                  return <p className="text-xs font-medium">{daysUntil}{t("contactDetailContent.dLeft")}</p>;
                }
                return <p className="text-xs font-medium text-destructive">{Math.abs(daysUntil)}{t("relationshipRiskPanel.dOverdue")}</p>;
              })()}
            </div>
          </div>

          {/* Tabs */}
          <div className="flex border-t">
            {(["details", "logs"] as const).map((tab) => (
              <button
                key={tab}
                className={`flex-1 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                  activeTab === tab
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => setActiveTab(tab)}
              >
                {tab === "details" ? "Details" : "Log"}
              </button>
            ))}
          </div>
        </div>

        {/* Tab content */}
        {activeTab === "details" && (
          <div className="space-y-6">
            {/* Properties section — always open; mobile type matches card/header scale */}
            <div className="rounded-xl border bg-card">
              <div className="px-4 py-3 sm:px-6 sm:py-4">
                <h2 className="text-sm font-semibold">{t("goalDetailContent.properties")}</h2>
              </div>
              <div className="space-y-3 border-t px-4 py-3 sm:px-6 sm:py-4">
                <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 sm:gap-4 sm:text-sm">
                  {contact.phone && (
                    <div>
                      <p className="text-muted-foreground">{t("contactDetailContent.phone")}</p>
                      <p className="mt-0.5 font-medium">{contact.phone}</p>
                    </div>
                  )}
                  {contact.email && (
                    <div>
                      <p className="text-muted-foreground">{t("page.email")}</p>
                      <p className="mt-0.5 font-medium">{contact.email}</p>
                    </div>
                  )}
                  {contact.organization && (
                    <div>
                      <p className="text-muted-foreground">{t("contactDetailContent.organization")}</p>
                      <p className="mt-0.5 font-medium">{contact.organization}</p>
                    </div>
                  )}
                  {contact.group && (
                    <div>
                      <p className="text-muted-foreground">{t("contactDetailContent.group")}</p>
                      <p className="mt-0.5 font-medium">{contact.group}</p>
                    </div>
                  )}
                  {contact.follow_up_interval_days && (
                    <div>
                      <p className="text-muted-foreground">{t("contactDetailContent.followupInterval")}</p>
                      <p className="mt-0.5 font-medium">{contact.follow_up_interval_days} {t("contactDetailContent.days")}</p>
                    </div>
                  )}
                  {contact.linkedin && safeHttpUrl(contact.linkedin) && (
                    <div>
                      <p className="text-muted-foreground">{t("contactDetailContent.linkedin")}</p>
                      <a href={safeHttpUrl(contact.linkedin)} target="_blank" rel="noopener noreferrer" className="mt-0.5 break-all font-medium hover:underline">
                        {contact.linkedin}
                      </a>
                    </div>
                  )}
                  {contact.website && safeHttpUrl(contact.website) && (
                    <div>
                      <p className="text-muted-foreground">{t("contactDetailContent.website")}</p>
                      <a href={safeHttpUrl(contact.website)} target="_blank" rel="noopener noreferrer" className="mt-0.5 break-all font-medium hover:underline">
                        {contact.website}
                      </a>
                    </div>
                  )}
                </div>
                {contact.notes && (
                  <div className="border-t pt-2">
                    <p className="text-xs text-muted-foreground sm:text-sm">{t("nav.notes")}</p>
                    <p className="mt-0.5 whitespace-pre-wrap text-xs sm:text-sm">{contact.notes}</p>
                  </div>
                )}
              </div>
            </div>

            {/* Relationships — manage only; linked entities listed in sections below */}
            <div className="rounded-xl border bg-card">
              <div className="flex items-center justify-between px-6 py-4">
                <h2 className="text-sm font-semibold">{t("contactDetailContent.relationships")}</h2>
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setIsRelationshipManagerOpen(true)}>
                  <Link2 className="size-3.5" />
                  {t("contactDetailContent.manage")}
                </Button>
              </div>
            </div>

            {/* Relationship sections (shared layout with project/goal detail pages) */}
            <ContactDetailRelationshipSections
              linkedAreas={linkedAreas}
              linkedGoals={linkedGoals}
              linkedProjects={linkedProjects}
              linkedTasks={linkedTasks}
              linkedNotes={allNotes}
              allResources={allResources}
              allAreas={allAreas}
              allGoals={allGoals}
              allProjects={allProjects}
              allTasks={allTasks}
              onArchiveProject={(project) => archiveProject.mutate(project.id)}
              onRestoreProject={(project) => restoreProject.mutate(project.id)}
              onUnlinkTask={(taskId) => unlinkTask.mutate({ contactId: contact.id, taskId })}
              onTaskCompletionToggle={handleTaskCompletion}
              onTaskFocusToggle={handleTaskFocus}
              onTaskNameSave={handleTaskNameSave}
              onTaskEdit={handleTaskEdit}
              onTaskArchiveToggle={handleTaskArchiveToggle}
              onTaskPermanentDelete={handlePermanentDelete}
              onRestoreGoal={(goal) => restoreGoal.mutate(goal.id)}
              onArchiveGoal={(goal) => archiveGoal.mutate(goal.id)}
              returnTo={contactReturnTo}
              returnToChain={returnToChain}
              areaTab={areaTab}
              onAreaTabChange={setAreaTab}
              goalTab={goalTab}
              onGoalTabChange={setGoalTab}
              projectTab={projectTab}
              onProjectTabChange={setProjectTab}
              taskTab={taskTab}
              onTaskTabChange={setTaskTab}
            />
          </div>
        )}

        {activeTab === "logs" && (
          <div className="space-y-6">
            {/* Log interaction input */}
            <div className="rounded-xl border bg-card p-6">
              <h2 className="text-sm font-semibold mb-3">{t("contactDetailContent.logInteraction")}</h2>
              <div className="flex gap-2">
                <Textarea
                  placeholder={t("contactDetailContent.whatWasDiscussed")}
                  value={logNote}
                  onChange={(e) => setLogNote(e.target.value)}
                  rows={2}
                  className="flex-1"
                />
                <Button onClick={handleLogInteraction} disabled={!logNote.trim()} className="self-end">
                  {t("contactDetailContent.log")}
                </Button>
              </div>
            </div>

            {/* Interaction log */}
            <div className="rounded-xl border bg-card">
              <div className="px-6 py-4">
                <h2 className="text-sm font-semibold">{t("contactDetailContent.history")}</h2>
              </div>
              <Separator />
              <div className="px-6 py-4">
                {logs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("contactDetailContent.noInteractionsLoggedYet")}</p>
                ) : (
                  <div className="space-y-3">
                    {logs.map((log) => (
                      <ContactLogEntry key={log.id} log={log} />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

      {/* Edit dialog */}
      <ContactDialog
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        contact={contact}
        onSubmit={handleEditSubmit}
      />

      {/* Relationship manager */}
      <ContactRelationshipManager
        open={isRelationshipManagerOpen}
        onOpenChange={setIsRelationshipManagerOpen}
        contactName={contact.name}
        initialAreaIds={areaLinks.map((l) => l.area_id)}
        initialGoalIds={goalLinks.map((l) => l.goal_id)}
        initialProjectIds={projectLinks.map((l) => l.project_id)}
        initialTaskIds={taskLinks.map((l) => l.task_id)}
        onSave={handleRelationshipSave}
        isSaving={updateContact.isPending}
      />

      {/* Task edit dialog (replaces broken /tasks/<id> navigation) */}
      <TaskDialog
        open={!!editingTask}
        onOpenChange={(open) => {
          if (!open) setEditingTask(null);
        }}
        task={editingTask ?? undefined}
        onArchiveToggle={(task) => {
          handleTaskArchiveToggle(task);
          setEditingTask(null);
        }}
        onPermanentDelete={(id) => {
          handlePermanentDelete(id);
          setEditingTask(null);
        }}
        onDelete={handleTaskDelete}
      />
    </div>
  );
}
