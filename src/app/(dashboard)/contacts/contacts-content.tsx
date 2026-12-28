"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { cardGrid, contentColumnGrid, sectionGap } from "@/components/ui/layout";
import { cn } from "@/lib/utils";
import { useMemo, useState } from "react";
import { Archive, Clock, FolderKanban, LayoutGrid, Map as MapIcon, Plus, Star, Target as GoalIcon, Users } from "lucide-react";
import { UsersIcon } from "@/components/icons";

import { ContactCard } from "@/components/entities/contact-card";
import { ContactDialog, type ContactDialogDefaults } from "@/components/entities/contact-dialog";
import { ContactsByCategoryView } from "@/components/views/contacts-by-category-view";
import { ErrorState } from "@/components/views/error-state";
import { ContactsFollowUpView } from "@/components/views/contacts-follow-up-view";
import { EmptyState } from "@/components/views/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAreas } from "@/lib/hooks/use-areas";
import { useContacts, useContactsByArea, useContactsByGoal, useContactsByProject, useCreateContact, useDeleteContact, useToggleContactFavorite, useUpdateContact, useArchiveContact } from "@/lib/hooks/use-contacts";
import { useGoals } from "@/lib/hooks/use-goals";
import { useProjects } from "@/lib/hooks/use-projects";
import type { Contact } from "@/lib/types/domain.types";
import { buildContactCreateInput } from "@/lib/utils/contact-input";
import { contactService } from "@/lib/services/contact.service";
import {
  buildAreaSections,
  buildFollowUpSections,
  buildGoalSections,
  buildGroupSections,
  buildProjectSections,
} from "@/lib/utils/contact-category-sections";
import type { ContactCategorySection } from "@/lib/utils/contact-category-sections";

export function ContactsContent() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<
    "all" | "favorite" | "follow-up" | "by-group" | "by-project" | "by-area" | "by-goal" | "archive"
  >("all");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [createDefaults, setCreateDefaults] = useState<ContactDialogDefaults | undefined>(undefined);

  const { data: allContacts = [], isLoading, isError, refetch } = useContacts();
  const { data: archivedContacts = [], isLoading: isLoadingArchived } = useContacts(
    { archive: true },
    { enabled: activeTab === "archive" },
  );
  const { data: byProject = [], isLoading: isLoadingByProject } = useContactsByProject({
    enabled: activeTab === "by-project",
  });
  const { data: byArea = [], isLoading: isLoadingByArea } = useContactsByArea({
    enabled: activeTab === "by-area",
  });
  const { data: byGoal = [], isLoading: isLoadingByGoal } = useContactsByGoal({
    enabled: activeTab === "by-goal",
  });

  const { data: areas = [] } = useAreas();
  const { data: goals = [] } = useGoals({});
  const { data: projects = [] } = useProjects({});

  const createContact = useCreateContact();
  const updateContact = useUpdateContact();
  const deleteContact = useDeleteContact();
  const toggleFavorite = useToggleContactFavorite();
  const archiveContact = useArchiveContact();

  const favContacts = useMemo(
    () => allContacts.filter((c) => c.favorite),
    [allContacts],
  );

  const groupedContacts = useMemo(() => contactService.getByGroupSync(allContacts), [allContacts]);

  const followUpSections = useMemo(
    () => buildFollowUpSections(allContacts),
    [allContacts],
  );

  const groupSections = useMemo(() => buildGroupSections(groupedContacts), [groupedContacts]);
  const projectSections = useMemo(() => buildProjectSections(projects, byProject), [projects, byProject]);
  const areaSections = useMemo(() => buildAreaSections(areas, byArea), [areas, byArea]);
  const goalSections = useMemo(() => buildGoalSections(goals, byGoal), [goals, byGoal]);

  const handleSubmit = (values: {
    name: string;
    role: string;
    organization: string;
    group: string;
    phone: string;
    email: string;
    linkedin: string;
    website: string;
    image_url: string;
    follow_up_interval_days: string;
    notes: string;
    area_ids: string[];
    goal_ids: string[];
    project_ids: string[];
    task_ids: string[];
  }) => {
    const input = buildContactCreateInput(values);
    if (editingContact) {
      updateContact.mutate({ id: editingContact.id, input });
    } else {
      createContact.mutate(input);
    }
    setEditingContact(null);
  };

  const handleEdit = (contact: Contact) => {
    setEditingContact(contact);
    setIsDialogOpen(true);
  };

  const handleDelete = (id: string) => {
    deleteContact.mutate(id);
  };

  const handleToggleFavorite = (id: string, favorite: boolean) => {
    toggleFavorite.mutate({ id, favorite });
  };

  const handleArchive = (id: string, archive: boolean) => {
    archiveContact.mutate({ id, archive });
  };

  const handleCreateInSection = (section: ContactCategorySection) => {
    const defaults: ContactDialogDefaults = {};
    const category = section.id.split(":")[0];
    const entityId = section.id.split(":")[1];

    if (category === "group") {
      defaults.group = entityId;
    } else if (category === "project") {
      defaults.project_ids = [entityId];
    } else if (category === "area") {
      defaults.area_ids = [entityId];
    } else if (category === "goal") {
      defaults.goal_ids = [entityId];
    }

    setCreateDefaults(defaults);
    setEditingContact(null);
    setIsDialogOpen(true);
  };

  if (isError) {
    return (
      <div className="flex flex-col items-center justify-center px-4 py-16">
        <ErrorState message="Failed to load contacts." onRetry={() => refetch()} />
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className={cn("flex flex-col", contentColumnGrid, sectionGap)}>
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className={cn("content-fade-in reveal-stagger flex flex-col", contentColumnGrid, sectionGap)}>
      <div className="flex items-start justify-between border-b border-border/50 py-5">
        <div className="flex items-center gap-3">
          <UsersIcon size={24} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{t("nav.contacts")}</h1>
            <p className="text-sm text-muted-foreground">
              {allContacts.length === 0
                ? "No contacts yet. Add your first one to start tracking relationships"
                : `${allContacts.length} contact${allContacts.length !== 1 ? "s" : ""} in your network`}
            </p>
          </div>
        </div>
        <Button
          onClick={() => {
            setEditingContact(null);
            setIsDialogOpen(true);
          }}
        >
          <Plus className="mr-2 size-4" />
          {t("contactsContent.addContact")}
        </Button>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
        <TabsList className="mb-6 w-full justify-start overflow-x-auto bg-muted/50 p-1 max-[1023px]:snap-x max-[1023px]:snap-mandatory max-[1023px]:touch-pan-x max-[1023px]:overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <TabsTrigger value="all">
            <LayoutGrid className="mr-1.5 size-3.5" />
            {t("notes.tabs.all")}
          </TabsTrigger>
          <TabsTrigger value="favorite">
            <Star className="mr-1.5 size-3.5" />
            {t("notes.tabs.favorite")}
          </TabsTrigger>
          <TabsTrigger value="follow-up">
            <Clock className="mr-1.5 size-3.5" />
            {t("contactsContent.followup")}
          </TabsTrigger>
          <TabsTrigger value="by-group">
            <Users className="mr-1.5 size-3.5" />
            {t("goalDetailContent.byGroup")}
          </TabsTrigger>
          <TabsTrigger value="by-project">
            <FolderKanban className="mr-1.5 size-3.5" />
            {t("tasks.tabs.byProject")}
          </TabsTrigger>
          <TabsTrigger value="by-area">
            <MapIcon className="mr-1.5 size-3.5" />
            {t("tasks.tabs.byArea")}
          </TabsTrigger>
          <TabsTrigger value="by-goal">
            <GoalIcon className="mr-1.5 size-3.5" />
            {t("tasks.tabs.byGoal")}
          </TabsTrigger>
          <TabsTrigger value="archive">
            <Archive className="mr-1.5 size-3.5" />
            {t("action.archive")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all" className="mt-4">
          {allContacts.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t("contactsContent.noContactsYet")}
              description={t("contactsContent.addYourFirstProfessionalContactToStartTrac")}
              actionLabel="Add Contact"
              onAction={() => {
                setEditingContact(null);
                setIsDialogOpen(true);
              }}
            />
          ) : (
            <div className={cardGrid}>
              {allContacts.map((contact) => (
                <ContactCard
                  key={contact.id}
                  contact={contact}
                  onEdit={handleEdit}
                  onDelete={handleDelete}
                  onToggleFavorite={handleToggleFavorite}
                  onArchive={handleArchive}
                />
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="favorite" className="mt-4">
          {favContacts.length === 0 ? (
            <EmptyState
              icon={Star}
              title={t("contactsContent.noFavorites")}
              description={t("contactsContent.starContactsToSeeThemHere")}
            />
          ) : (
            <div className={cardGrid}>
              {favContacts.map((contact) => (
                <ContactCard
                  key={contact.id}
                  contact={contact}
                  onEdit={handleEdit}
                  onDelete={handleDelete}
                  onToggleFavorite={handleToggleFavorite}
                  onArchive={handleArchive}
                />
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="follow-up" className="mt-4">
          {followUpSections.length === 0 ? (
            <EmptyState
              icon={Clock}
              title={t("contactsContent.allCaughtUp")}
              description={t("contactsContent.noContactsNeedFollowupRightNow")}
            />
          ) : (
            <ContactsFollowUpView
              sections={followUpSections}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onToggleFavorite={handleToggleFavorite}
              onArchive={handleArchive}
            />
          )}
        </TabsContent>

        <TabsContent value="by-group" className="mt-4">
          <ContactsByCategoryView
            sections={groupSections}
            onCreateInSection={handleCreateInSection}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onToggleFavorite={handleToggleFavorite}
            onArchive={handleArchive}
          />
        </TabsContent>

        <TabsContent value="by-project" className="mt-4">
          {isLoadingByProject ? (
            <div className={cardGrid}>
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-40 w-full" />
              ))}
            </div>
          ) : (
            <ContactsByCategoryView
              sections={projectSections}
              onCreateInSection={handleCreateInSection}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onToggleFavorite={handleToggleFavorite}
              onArchive={handleArchive}
            />
          )}
        </TabsContent>

        <TabsContent value="by-area" className="mt-4">
          {isLoadingByArea ? (
            <div className={cardGrid}>
              {[1, 2, 3].map((i) => <Skeleton key={i} className="h-40 w-full" />)}
            </div>
          ) : (
            <ContactsByCategoryView
              sections={areaSections}
              onCreateInSection={handleCreateInSection}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onToggleFavorite={handleToggleFavorite}
              onArchive={handleArchive}
            />
          )}
        </TabsContent>

        <TabsContent value="by-goal" className="mt-4">
          {isLoadingByGoal ? (
            <div className={cardGrid}>
              {[1, 2, 3].map((i) => <Skeleton key={i} className="h-40 w-full" />)}
            </div>
          ) : (
            <ContactsByCategoryView
              sections={goalSections}
              onCreateInSection={handleCreateInSection}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onToggleFavorite={handleToggleFavorite}
              onArchive={handleArchive}
            />
          )}
        </TabsContent>

        <TabsContent value="archive" className="mt-4">
          {isLoadingArchived ? (
            <div className={cardGrid}>
              {[1, 2, 3].map((i) => <Skeleton key={i} className="h-40 w-full" />)}
            </div>
          ) : archivedContacts.length === 0 ? (
            <EmptyState
              icon={Archive}
              title={t("contactsContent.noArchivedContacts")}
              description={t("contactsContent.archivedContactsWillAppearHere")}
            />
          ) : (
            <div className={cardGrid}>
              {archivedContacts.map((contact) => (
                <ContactCard
                  key={contact.id}
                  contact={contact}
                  onEdit={handleEdit}
                  onDelete={handleDelete}
                  onToggleFavorite={handleToggleFavorite}
                  onArchive={handleArchive}
                />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <ContactDialog
        open={isDialogOpen}
        onOpenChange={(open) => {
          setIsDialogOpen(open);
          if (!open) {
            setEditingContact(null);
            setCreateDefaults(undefined);
          }
        }}
        contact={editingContact}
        defaults={createDefaults}
        onSubmit={handleSubmit}
      />
    </div>
  );
}
