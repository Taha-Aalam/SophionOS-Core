"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  Link2,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Pin,
  X,
} from "lucide-react";

import { NoteArchiveToggle } from "@/components/entities/note-archive-toggle";
import { NoteMetadataPanel } from "@/components/entities/note-metadata-panel";
import { EmptyState } from "@/components/views/empty-state";
import { ErrorState } from "@/components/views/error-state";
import { formatDateLong } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Skeleton } from "@/components/ui/skeleton";
import { NoteDetailSkeleton } from "@/components/entities/detail-skeletons";
import { DeleteEntityPopover } from "@/components/entities/delete-entity-popover";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAreas } from "@/lib/hooks/use-areas";
import { useGoals } from "@/lib/hooks/use-goals";
import {
  useAddNotesToNotebook,
  useArchiveNote,
  useDeleteNote,
  useNoteByIdentifier,
  useNoteTypes,
  useNotebooks,
  useNotes,
  useRelatedNotesByNotebook,
  useRemoveNoteFromNotebook,
  useRestoreNote,
  useUpdateNote,
} from "@/lib/hooks/use-notes";
import { useProjects } from "@/lib/hooks/use-projects";
import { useTasks } from "@/lib/hooks/use-tasks";
import { useEscapeBack } from "@/lib/hooks/use-escape-back";
import type { Note, UpdateNoteInput } from "@/lib/types/domain.types";
import { buildNoteMetadataUpdateInput } from "@/lib/utils/note-detail-metadata";
import { cn } from "@/lib/utils";
import { sectionGap } from "@/components/ui/layout";
import { useUIStore } from "@/lib/stores/ui.store";
import { buildReturnToChain, encodeReturnTo, popReturnToHref } from "@/lib/utils/return-to";
import { getNoteLinkedAreaIds, getNoteLinkedGoalIds, getNoteLinkedProjectIds, getNoteLinkedTaskIds } from "@/lib/utils/notes";
import { STATUS_COLORS } from "@/lib/constants/entity-colors";

// TipTap (StarterKit + ProseMirror) is heavy (~150KB+ gz). Defer it out of the
// note-detail route bundle; it mounts client-side once the note renders.
const NoteEditor = dynamic(
  () => import("@/components/entities/note-editor").then((m) => m.NoteEditor),
  {
    ssr: false,
    loading: () => <Skeleton className="min-h-[400px] w-full flex-1" />,
  },
);

const AUTOSAVE_DELAY_MS = 1000;

export function NoteDetailContent() {
  const { t } = useI18n();
  const params = useParams();
  const router = useRouter();
  const noteId = params.id as string;
  const setPageTitle = useUIStore((s) => s.setPageTitle);

  const searchParams = useSearchParams();
  const noteBackHref = popReturnToHref(searchParams, "/notes");
  useEscapeBack(noteBackHref);

  const [localIsArchived, setLocalIsArchived] = useState(false);
  const [optimisticArchivedTarget, setOptimisticArchivedTarget] = useState<boolean | null>(null);
  const [localTitle, setLocalTitle] = useState("");
  const [localNotebooks, setLocalNotebooks] = useState<string[]>([]);
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [isMetadataOpen, setIsMetadataOpen] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");

  const [localAreaIds, setLocalAreaIds] = useState<string[]>([]);
  const [localGoalIds, setLocalGoalIds] = useState<string[]>([]);
  const [localProjectIds, setLocalProjectIds] = useState<string[]>([]);
  const [localTaskIds, setLocalTaskIds] = useState<string[]>([]);

  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingContent = useRef<string | null>(null);
  const syncedNoteIdRef = useRef<string | null>(null);

  const { data: note, isLoading, isError: noteError, refetch: refetchNote } = useNoteByIdentifier(noteId);
  const { data: areas = [] } = useAreas();
  const { data: goals = [] } = useGoals({ status: "all" });
  const { data: projects = [] } = useProjects({ status: "all" });
  const { data: tasks = [] } = useTasks();
  const { data: noteTypes = [] } = useNoteTypes();
  const { data: allNotes = [] } = useNotes({ status: "all" });
  const { data: relatedGroups = [] } = useRelatedNotesByNotebook(note?.id ?? "");
  const { data: notebookOptions = [] } = useNotebooks();
  const addToNotebook = useAddNotesToNotebook();
  const removeFromNotebook = useRemoveNoteFromNotebook();
  const archiveNote = useArchiveNote();
  const restoreNote = useRestoreNote();
  const updateNote = useUpdateNote();
  const deleteNote = useDeleteNote();
  const isArchiveMutationPending = archiveNote.isPending || restoreNote.isPending;

  useEffect(() => {
    if (note) {
      const isFirstSync = syncedNoteIdRef.current !== note.id;
      syncedNoteIdRef.current = note.id;

      startTransition(() => {
        if (optimisticArchivedTarget === null) {
          setLocalIsArchived(note.is_archived);
        } else if (note.is_archived === optimisticArchivedTarget) {
          setLocalIsArchived(note.is_archived);
          setOptimisticArchivedTarget(null);
        }
        setPageTitle(note.name);

        // Only sync editable local state on first load — not on refetches triggered by saves,
        // which would overwrite in-flight local edits with potentially stale server data.
        if (isFirstSync) {
          setLocalTitle(note.name);
          setLocalNotebooks(note.notebooks ?? []);
          setLocalAreaIds(getNoteLinkedAreaIds(note));
          setLocalGoalIds(getNoteLinkedGoalIds(note));
          setLocalProjectIds(getNoteLinkedProjectIds(note));
          setLocalTaskIds(getNoteLinkedTaskIds(note));
        }
      });
    }
    return () => setPageTitle("");
  }, [note, optimisticArchivedTarget, setPageTitle]);

  const save = useCallback(
    async (input: UpdateNoteInput) => {
      if (!note) return;
      setSaveState("saving");
      try {
        await updateNote.mutateAsync({ id: note.id, input });
        setSaveState("saved");
        setTimeout(() => setSaveState("idle"), 2000);
      } catch {
        setSaveState("idle");
      }
    },
    [note, updateNote],
  );

  const handleContentChange = useCallback(
    (content: string) => {
      pendingContent.current = content;
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      autosaveTimer.current = setTimeout(() => {
        if (pendingContent.current !== null) {
          save({ content: pendingContent.current });
          pendingContent.current = null;
        }
      }, AUTOSAVE_DELAY_MS);
    },
    [save],
  );

  const handleTitleBlur = () => {
    if (note && localTitle !== note.name && localTitle.trim()) {
      save({ name: localTitle.trim() });
    }
  };

  const buildMetadataInput = useCallback(
    (overrides: UpdateNoteInput) => {
      if (!note) return overrides;

      return buildNoteMetadataUpdateInput(
        {
          status: note.status,
          type: note.type,
          notebooks: localNotebooks,
          areaIds: localAreaIds,
          goalIds: localGoalIds,
          projectIds: localProjectIds,
          taskIds: localTaskIds,
          favorite: note.favorite,
          pin: note.pin,
        },
        overrides,
      );
    },
    [localAreaIds, localGoalIds, localNotebooks, localProjectIds, localTaskIds, note],
  );

  const handleMetaChange = (input: UpdateNoteInput) => {
    save(buildMetadataInput(input));
  };

  const handleDelete = async () => {
    if (!note) return;
    await deleteNote.mutateAsync(note.id);
    router.push("/notes");
  };

  const handleArchiveToggle = async () => {
    if (!note) return;

    const nextArchived = !localIsArchived;
    setLocalIsArchived(nextArchived);
    setOptimisticArchivedTarget(nextArchived);

    try {
      if (nextArchived) {
        await archiveNote.mutateAsync(note.id);
        return;
      }

      await restoreNote.mutateAsync(note.id);
    } catch {
      setLocalIsArchived(!nextArchived);
      setOptimisticArchivedTarget(null);
    }
  };

  useEffect(() => {
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    };
  }, []);

  if (noteError) {
    return (
      <div className="flex flex-col items-center justify-center px-4 py-16">
        <ErrorState message={t("noteDetailContent.failedToLoadThisNote")} onRetry={() => refetchNote()} />
      </div>
    );
  }

  if (isLoading) {
    return <NoteDetailSkeleton />;
  }

  if (!note) {
    return (
      <div className="flex flex-col gap-6 p-6 content-column-grid mx-auto w-full">
        <EmptyState
          icon={NotebookPen}
          title={t("noteDetailContent.noteNotFound")}
          description={t("noteDetailContent.thisNoteMayHaveBeenDeletedOrYouDontHaveAcc")}
          actionLabel={t("noteDetailContent.backToNotes")}
          onAction={() => router.push("/notes")}
        />
      </div>
    );
  }

  const renderMetadataPanel = () => (
    <NoteMetadataPanel
      areas={areas}
      goals={goals}
      projects={projects}
      tasks={tasks}
      noteTypes={noteTypes}
      status={note.status}
      type={note.type}
      notebooks={localNotebooks}
      notebookOptions={notebookOptions}
      areaIds={localAreaIds}
      goalIds={localGoalIds}
      projectIds={localProjectIds}
      taskIds={localTaskIds}
      favorite={note.favorite}
      pin={note.pin}
      onStatusChange={(status) => handleMetaChange({ status })}
      onTypeChange={(type) => handleMetaChange({ type })}
      onNotebooksChange={(notebooks) => { setLocalNotebooks(notebooks); handleMetaChange({ notebooks }); }}
      onAreaIdsChange={(ids) => { setLocalAreaIds(ids); handleMetaChange({ area_ids: ids }); }}
      onGoalIdsChange={(ids) => { setLocalGoalIds(ids); handleMetaChange({ goal_ids: ids }); }}
      onProjectIdsChange={(ids) => { setLocalProjectIds(ids); handleMetaChange({ project_ids: ids }); }}
      onTaskIdsChange={(ids) => { setLocalTaskIds(ids); handleMetaChange({ task_ids: ids }); }}
      onFavoriteChange={(favorite) => handleMetaChange({ favorite })}
      onPinChange={(pin) => handleMetaChange({ pin })}
      disabled={updateNote.isPending}
    />
  );

  const renderMetadataTimestamps = () => (
    <div className="mt-auto space-y-1 border-t border-border pt-4 text-xs text-muted-foreground">
      <p>
        {t("noteDetailContent.created")}{" "}
        {formatDateLong(note.created_at)}
      </p>
      <p>
        {t("noteDetailContent.updated")}{" "}
        {formatDateLong(note.updated_at)}
      </p>
    </div>
  );

  return (
    <div className={cn("content-fade-in reveal-stagger flex flex-col gap-6 p-6 content-column-grid mx-auto w-full", sectionGap)}>
      {/* Header: wraps so long breadcrumb pushes status + actions onto the next line */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <Button variant="ghost" size="icon-sm" onClick={() => router.push(noteBackHref)} aria-label={t("noteDetailContent.backToNotes")}>
            <ArrowLeft className="size-4" />
          </Button>
          <span className="min-w-0 truncate text-sm text-muted-foreground" title={t("noteDetailContent.notesV0", { v0: note.name })}>
            {t("noteDetailContent.notes")} {note.name}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground ml-auto">
          <Badge variant="secondary" className={cn("text-xs", STATUS_COLORS[note.status])}>
            {note.status === "completed" ? "Done" : note.status.replace("_", " ")}
          </Badge>

          {/* Desktop: pinned bubble when pinned. Mobile: pin toggle matching notes list row */}
          {note.pin && (
            <Badge variant="outline" className="hidden text-xs gap-1 md:inline-flex">
              <Pin className="size-2.5" /> {t("notes.tabs.pinned")}
            </Badge>
          )}
          <button
            type="button"
            onClick={() => handleMetaChange({ pin: !note.pin })}
            disabled={updateNote.isPending}
            className={cn(
              "rounded p-1 transition-colors md:hidden",
              note.pin
                ? "text-primary"
                : "text-muted-foreground/40 hover:text-primary",
            )}
            aria-label={note.pin ? "Unpin" : "Pin"}
            title={note.pin ? "Unpin" : "Pin"}
          >
            <Pin className={cn("size-3.5", note.pin && "fill-current")} />
          </button>

          {saveState === "saving" && <span className="text-xs" role="status" aria-live="polite">{t("preferences.saving")}</span>}
          {saveState === "saved" && <span className="text-xs text-green-600 dark:text-green-400" role="status" aria-live="polite">{t("noteDetailContent.saved")}</span>}

          {/* Mobile: edit icon opens bottom metadata. Desktop: panel toggle for side rail */}
          <Button
            variant="ghost"
            size="icon-sm"
            className="md:hidden"
            onClick={() => setIsMetadataOpen((open) => !open)}
            aria-label={isMetadataOpen ? t("noteDetailContent.hideMetadata") : t("noteDetailContent.editMetadata")}
            title={isMetadataOpen ? t("noteDetailContent.hideMetadata2") : t("noteDetailContent.editMetadata2")}
            aria-expanded={isMetadataOpen}
          >
            <Pencil className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="hidden md:inline-flex"
            onClick={() => setIsMetadataOpen((open) => !open)}
            aria-label={isMetadataOpen ? t("noteDetailContent.hideMetadata3") : t("noteDetailContent.showMetadata")}
            title={isMetadataOpen ? t("noteDetailContent.hideMetadata4") : t("noteDetailContent.showMetadata2")}
          >
            {isMetadataOpen ? (
              <PanelRightClose className="size-4" />
            ) : (
              <PanelRightOpen className="size-4" />
            )}
          </Button>

          {/* Mobile: icon-only archive matching notes row. Desktop: labelled detail toggle */}
          <button
            type="button"
            onClick={() => {
              void handleArchiveToggle();
            }}
            disabled={isArchiveMutationPending}
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-red-500 disabled:pointer-events-none disabled:opacity-50 md:hidden"
            aria-label={localIsArchived ? "Restore" : "Archive"}
          >
            {localIsArchived ? (
              <ArchiveRestore className="size-3.5" />
            ) : (
              <Archive className="size-3.5" />
            )}
          </button>
          <div className="hidden md:block">
            <NoteArchiveToggle
              isArchived={localIsArchived}
              mode="detail"
              disabled={isArchiveMutationPending}
              onClick={handleArchiveToggle}
            />
          </div>

          {/* Mobile: row trash icon. Desktop: labelled delete button */}
          <div className="md:hidden">
            <DeleteEntityPopover
              variant="row"
              entityLabel="note"
              entityName={note.name}
              requireTypedConfirmation={false}
              disabled={deleteNote.isPending}
              onConfirm={() => {
                void handleDelete();
              }}
            />
          </div>
          <div className="hidden md:block">
            <DeleteEntityPopover
              variant="detail"
              entityLabel="note"
              entityName={note.name}
              requireTypedConfirmation={false}
              disabled={deleteNote.isPending}
              onConfirm={() => {
                void handleDelete();
              }}
            />
          </div>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-x-auto">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6">
          <input
            value={localTitle}
            onChange={(e) => setLocalTitle(e.target.value)}
            onBlur={handleTitleBlur}
            placeholder={t("noteDetailContent.noteTitle")}
            className="mb-4 w-full bg-transparent text-2xl font-bold tracking-tight font-heading outline-none placeholder:text-muted-foreground/50"
          />
          <NoteEditor
            content={note.content}
            onChange={handleContentChange}
            placeholder={t("noteDetailContent.startWritingYourNote")}
            className="flex-1"
          />

          <div className="mt-8 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t("noteDetailContent.relatedNotes")}</h3>
              <Button variant="outline" size="sm" onClick={() => setLinkDialogOpen(true)}>
                <Link2 className="mr-1.5 size-3.5" />{t("noteDetailContent.linkToNotebook")}
              </Button>
            </div>
            {relatedGroups.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("noteDetailContent.noRelatedNotesYet")}</p>
            ) : (
              relatedGroups.map((group) => (
                <div key={group.notebook} className="space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <BookOpen className="size-3.5" />
                    {group.notebook}
                  </div>
                  <div className="grid gap-2 max-h-[200px] overflow-y-auto sm:grid-cols-2 md:max-h-[108px]">
                    {group.notes.map((rn) => (
                      <div
                        key={rn.id}
                        className="group flex items-center justify-between rounded-lg border p-3 hover:bg-muted/50 cursor-pointer"
                        onClick={() => {
                          const sourcePath = `/notes/${note.slug ?? note.id}`;
                          const params = new URLSearchParams();
                          params.set("returnTo", encodeReturnTo(sourcePath));
                          params.set("chain", buildReturnToChain(searchParams));
                          const destination = `/notes/${rn.slug ?? rn.id}`;
                          router.push(`${destination}?${params.toString()}`);
                        }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <NotebookPen className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate text-sm font-medium">{rn.name}</span>
                          <Badge variant="secondary" className="text-2xs h-4 px-1 shrink-0">{rn.type}</Badge>
                        </div>
                        <button
                          type="button"
                          className="rounded p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive transition-opacity"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeFromNotebook.mutate({ noteId: rn.id, notebook: group.notebook });
                          }}
                          title={t("noteDetailContent.removeFromV0", { v0: group.notebook })}
                          aria-label={t("noteDetailContent.removeFromV02", { v0: group.notebook })}
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Mobile: metadata stacks below content (same pattern as new note page) */}
          {isMetadataOpen && (
            <aside className="mt-8 rounded-lg border p-4 md:hidden" aria-label={t("noteDetailContent.noteMetadata")}>
              <p className="mb-4 text-xs font-semibold text-muted-foreground">
                {t("noteDetailContent.metadata")}
              </p>
              {renderMetadataPanel()}
              {renderMetadataTimestamps()}
            </aside>
          )}
        </div>

        <aside
          className={cn(
            "hidden md:block md:shrink-0 md:overflow-hidden",
            isMetadataOpen ? "md:w-72 md:border-l md:border-border" : "md:w-0",
          )}
          aria-hidden={!isMetadataOpen}
        >
          <div className="flex h-full w-72 flex-col gap-5 overflow-y-auto p-4">
            <p className="text-xs font-semibold text-muted-foreground">
              {t("noteDetailContent.metadata2")}
            </p>

            {renderMetadataPanel()}

            {renderMetadataTimestamps()}
          </div>
        </aside>
      </div>

      <LinkToNotebookDialog
        open={linkDialogOpen}
        onOpenChange={setLinkDialogOpen}
        notebookOptions={notebookOptions}
        currentNotebooks={note.notebooks ?? []}
        candidateNotes={allNotes.filter((n) => n.id !== note.id)}
        onSubmit={(notebook, noteIds) => {
          addToNotebook.mutate({ notebook, noteIds: [note.id, ...noteIds] });
          if (!localNotebooks.includes(notebook)) {
            setLocalNotebooks((prev) => [...prev, notebook].sort());
          }
          setLinkDialogOpen(false);
        }}
      />

    </div>
  );
}

function LinkToNotebookDialog({
  open,
  onOpenChange,
  notebookOptions,
  currentNotebooks,
  candidateNotes,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notebookOptions: string[];
  currentNotebooks: string[];
  candidateNotes: Note[];
  onSubmit: (notebook: string, noteIds: string[]) => void;
}) {
  const { t } = useI18n();
  const [notebook, setNotebook] = useState<string>("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setNotebook(currentNotebooks[0] ?? notebookOptions[0] ?? "");
      setPicked(new Set());
      setQuery("");
    }
    wasOpenRef.current = open;
  }, [open, currentNotebooks, notebookOptions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return candidateNotes
      .filter((n) => !notebook || !(n.notebooks ?? []).includes(notebook))
      .filter((n) => !q || n.name.toLowerCase().includes(q))
      .slice(0, 50);
  }, [candidateNotes, query, notebook]);

  const togglePick = (id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("noteDetailContent.linkNotesToANotebook")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">{t("noteDetailContent.notebook")}</Label>
            <Select value={notebook} onValueChange={(v) => setNotebook(v ?? "")}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder={t("noteDetailContent.selectANotebook")} />
              </SelectTrigger>
              <SelectContent>
                {notebookOptions.map((nb) => (
                  <SelectItem key={nb} value={nb}>{nb}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">{t("noteDetailContent.notesToAdd")}</Label>
            <Command shouldFilter={false} className="rounded-md border">
              <CommandInput placeholder={t("noteDetailContent.searchNotes")} value={query} onValueChange={setQuery} />
              <CommandList className="max-h-72">
                <CommandEmpty>{t("noteDetailContent.noNotesFound")}</CommandEmpty>
                <CommandGroup>
                  {filtered.map((n) => (
                    <CommandItem key={n.id} value={n.id} onSelect={() => togglePick(n.id)} className="flex items-center gap-2">
                      <Checkbox checked={picked.has(n.id)} />
                      <span className="truncate text-sm">{n.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </div>
        </div>
        <DialogFooter>
          <Button
            disabled={!notebook || picked.size === 0}
            onClick={() => onSubmit(notebook, Array.from(picked))}
          >
            Add {picked.size > 0 ? `(${picked.size})` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
