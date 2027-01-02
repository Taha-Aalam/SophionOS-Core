"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useAuth } from "@/components/providers/auth-provider";
import { AREAS_QUERY_KEY, AREA_DETAIL_QUERY_KEY } from "@/lib/hooks/use-areas";
import { GOAL_DETAIL_QUERY_KEY } from "@/lib/hooks/use-goal-detail";
import { GOALS_QUERY_KEY } from "@/lib/hooks/use-goals";
import { PROJECTS_QUERY_KEY } from "@/lib/hooks/use-projects";
import { TOPICS_QUERY_KEY } from "@/lib/hooks/use-topics";
import { noteService } from "@/lib/services/note.service";
import { DASHBOARD_QUERY_KEY } from "@/lib/services/dashboard.service";
import { entityLimitToastMessage } from "@/lib/entity-limit";
import type { CreateNoteInput, Note, UpdateNoteInput } from "@/lib/types/domain.types";
import type { NoteStatus } from "@/lib/utils/constants";

export const NOTES_QUERY_KEY = "notes";

/**
 * Note mutations are serialized per note so a fast second click (e.g. complete →
 * reopen) is applied by the server *after* the first, not raced against it —
 * otherwise the older write can land last and the user ends on the wrong state.
 * The sequence counter below additionally stops a late response from an earlier
 * mutation from overwriting the newer optimistic state in the cache.
 */
const noteMutationChains = new Map<string, Promise<unknown>>();
const noteMutationSequence = new Map<string, number>();
const pendingGraphRefresh = new Set<string>();

function enqueueNoteMutation<T>(id: string, task: () => Promise<T>): Promise<T> {
  const previous = noteMutationChains.get(id) ?? Promise.resolve();
  const result = previous.catch(() => undefined).then(task);
  const tail = result.catch(() => undefined);
  noteMutationChains.set(id, tail);
  void tail.then(() => {
    if (noteMutationChains.get(id) === tail) noteMutationChains.delete(id);
  });
  return result;
}

function nextNoteMutationSequence(id: string): number {
  const next = (noteMutationSequence.get(id) ?? 0) + 1;
  noteMutationSequence.set(id, next);
  return next;
}

function isLatestNoteMutation(id: string, sequence: number): boolean {
  return noteMutationSequence.get(id) === sequence;
}

/**
 * Apply a patch to every rendered copy of one note: list/subcollection arrays,
 * the detail object (by id or slug), and the note arrays embedded in the parent
 * detail caches (area-detail, goal-detail). Values that contain no copy of the
 * note are returned unchanged so unrelated caches are not rewritten.
 */
function patchNoteValue(
  value: unknown,
  id: string,
  patch: Partial<Note> | ((row: Note) => Partial<Note>),
): unknown {
  const apply = (row: Note) => ({ ...row, ...(typeof patch === "function" ? patch(row) : patch) });
  const patchEntry = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return entry;
    const candidate = entry as { id?: unknown };
    return candidate.id === id ? apply(entry as Note) : entry;
  };

  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((entry) => {
      const patched = patchEntry(entry);
      if (patched !== entry) changed = true;
      return patched;
    });
    return changed ? next : value;
  }

  if (!value || typeof value !== "object") return value;

  const record = value as Record<string, unknown>;
  if (record.id === id) return apply(value as Note);

  let changed = false;
  const next: Record<string, unknown> = { ...record };
  for (const key of ["notes", "allNotes", "archivedNotes"] as const) {
    const collection = record[key];
    if (!Array.isArray(collection)) continue;
    const patched = collection.map((entry) => {
      const result = patchEntry(entry);
      if (result !== entry) changed = true;
      return result;
    });
    if (changed) next[key] = patched;
  }
  return changed ? next : value;
}

type NoteMutationSnapshot = Array<[readonly unknown[], unknown]>;

function snapshotNoteCaches(
  queryClient: ReturnType<typeof useQueryClient>,
): NoteMutationSnapshot {
  return [
    ...queryClient.getQueriesData({ queryKey: [NOTES_QUERY_KEY] }),
    ...queryClient.getQueriesData({ queryKey: [AREA_DETAIL_QUERY_KEY] }),
    ...queryClient.getQueriesData({ queryKey: [GOAL_DETAIL_QUERY_KEY] }),
  ];
}

function applyNotePatch(
  queryClient: ReturnType<typeof useQueryClient>,
  id: string,
  patch: Partial<Note>,
): void {
  for (const queryKey of [
    [NOTES_QUERY_KEY],
    [AREA_DETAIL_QUERY_KEY],
    [GOAL_DETAIL_QUERY_KEY],
  ]) {
    queryClient.setQueriesData({ queryKey }, (current: unknown) =>
      patchNoteValue(current, id, patch),
    );
  }
}

function restoreNoteCaches(
  queryClient: ReturnType<typeof useQueryClient>,
  snapshot: NoteMutationSnapshot | undefined,
  id: string,
  input: Partial<Note>,
): void {
  for (const [key, previous] of snapshot ?? []) {
    const parent = previous as { notes?: Note[]; archivedNotes?: Note[]; allNotes?: Note[] } | undefined;
    const find = (rows?: Note[]) => rows?.find((row) => row?.id === id);
    const before = Array.isArray(previous) ? find(previous)
      : (previous as Note | undefined)?.id === id ? previous as Note
      : find(parent?.notes) ?? find(parent?.archivedNotes) ?? find(parent?.allNotes);
    if (!before) continue;
    queryClient.setQueryData(key, (current: unknown) =>
      patchNoteValue(current, id, (row) => Object.fromEntries(
        Object.entries(input)
          .filter(([field, value]) => Reflect.get(row, field) === value)
          .map(([field]) => [field, Reflect.get(before, field)]),
      )),
    );
  }
}

export function useNotes(
  filters?: {
    status?: NoteStatus | "all";
    favorite?: boolean;
    notebook?: string;
    areaId?: string;
    projectId?: string;
    includeArchived?: boolean;
  },
  options?: { enabled?: boolean },
) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "list", user?.id ?? null, filters ?? {}],
    queryFn: () => noteService.list(user!.id, filters),
    enabled: !!user && (options?.enabled ?? true),
    refetchOnMount: true,
  });
}

export function useNote(id: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "detail", user?.id ?? null, id],
    queryFn: () => noteService.getById(user!.id, id),
    enabled: !!user && !!id,
  });
}

export function useNoteByIdentifier(identifier: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "detail", user?.id ?? null, identifier],
    queryFn: () => noteService.getByIdentifier(user!.id, identifier),
    enabled: !!user && !!identifier,
  });
}

export function useNotesByArea(areaId: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "byArea", user?.id ?? null, areaId],
    queryFn: () => noteService.listByArea(user!.id, areaId),
    enabled: !!user && !!areaId,
  });
}

export function useNotesByProject(projectId: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "byProject", user?.id ?? null, projectId],
    queryFn: () => noteService.listByProject(user!.id, projectId),
    enabled: !!user && !!projectId,
    refetchOnMount: true,
  });
}

export function useNotebooks() {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "notebooks", user?.id ?? null],
    queryFn: () => noteService.listNotebooks(user!.id),
    enabled: !!user,
  });
}

export function useNotesByGoal(goalId: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "byGoal", user?.id ?? null, goalId],
    queryFn: () => noteService.listByGoal(user!.id, goalId),
    enabled: !!user && !!goalId,
  });
}

export function useLinkNoteToGoal() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ noteId, goalId }: { noteId: string; goalId: string }) =>
      noteService.linkToGoal(user!.id, goalId, noteId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: ["goal-detail"] });
      queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY], refetchType: "all" });
      toast.success("Note linked to goal");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to link note to goal");
    },
  });
}

export function useTogglePinNote() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ id, pin }: { id: string; pin: boolean }) =>
      noteService.update(user!.id, id, { pin }),
    onMutate: async ({ id, pin }) => {
      await queryClient.cancelQueries({ queryKey: [NOTES_QUERY_KEY] });
      const previous = queryClient.getQueryData<Note>([
        NOTES_QUERY_KEY,
        "detail",
        user?.id ?? null,
        id,
      ]);
      queryClient.setQueriesData<Note[]>({ queryKey: [NOTES_QUERY_KEY, "list"] }, (current) => {
        if (!Array.isArray(current)) return current;
        return current.map((n) => (n.id === id ? { ...n, pin } : n));
      });
      queryClient.setQueryData<Note>(
        [NOTES_QUERY_KEY, "detail", user?.id ?? null, id],
        (current) => (current ? { ...current, pin } : current),
      );
      return { previous };
    },
    onError: (error: Error, variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          [NOTES_QUERY_KEY, "detail", user?.id ?? null, variables.id],
          context.previous,
        );
      }
      queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
      toast.error(error.message || "Failed to update pin");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: ["goal-detail"] });
      queryClient.invalidateQueries({ queryKey: [TOPICS_QUERY_KEY] });
    },
  });
}

export function useUnlinkNoteFromGoal() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ noteId, goalId }: { noteId: string; goalId: string }) =>
      noteService.unlinkFromGoal(user!.id, goalId, noteId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
      toast.success("Note unlinked from goal");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to unlink note from goal");
    },
  });
}

export const NOTE_TYPES_QUERY_KEY = "note_types";

export function useNoteTypes() {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTE_TYPES_QUERY_KEY, user?.id ?? null],
    queryFn: () => noteService.listTypes(user!.id),
    enabled: !!user,
  });
}

function invalidateNoteGraph(
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<unknown[]> {
  // refetchType: "all" matters for the caches the user is NOT looking at right
  // now: an invalidated-but-inactive query would otherwise stay stale until a
  // manual reload, so navigating to the list/detail/dashboard afterwards could
  // resurrect the pre-mutation value. Dashboard is included because note status
  // feeds its completed / active / inbox counts.
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [NOTE_TYPES_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [AREAS_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [PROJECTS_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [TOPICS_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [GOAL_DETAIL_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [GOALS_QUERY_KEY], refetchType: "all" }),
    queryClient.invalidateQueries({ queryKey: [DASHBOARD_QUERY_KEY], refetchType: "all" }),
  ]);
}

export function useCreateNote() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: CreateNoteInput) => noteService.create(user!.id, input),
    onSuccess: (note: Note) => {
      const projectIds = note.linkedProjectIds ?? [];
      for (const projectId of projectIds) {
        queryClient.setQueriesData<Note[]>(
          { queryKey: [NOTES_QUERY_KEY, "byProject", user?.id ?? null, projectId] },
          (current) => {
            if (!Array.isArray(current)) return [note];
            if (current.some((n) => n.id === note.id)) return current;
            return [note, ...current];
          },
        );
      }
      // The write has returned its slug. Refresh related views without delaying navigation.
      void invalidateNoteGraph(queryClient);
      toast.success("Note created");
    },
    onError: (error: Error) => {
      toast.error(entityLimitToastMessage(error, "Failed to create note"));
    },
  });
}

export function useCreateNoteWithGoal(goalId: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (input: CreateNoteInput) =>
      noteService.create(user!.id, { ...input, goal_ids: [goalId] }),
    onSuccess: () => {
      void invalidateNoteGraph(queryClient);
      toast.success("Note created");
    },
    onError: (error: Error) => {
      toast.error(entityLimitToastMessage(error, "Failed to create note"));
    },
  });
}

export function useUpdateNote() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation<
    Note,
    Error,
    { id: string; input: UpdateNoteInput },
    { previous: NoteMutationSnapshot; sequence: number }
  >({
    // Serialize per note: the second toggle of a rapid pair reaches the server
    // after the first, so the last click wins authoritatively.
    mutationFn: ({ id, input }) =>
      enqueueNoteMutation(id, () => noteService.update(user!.id, id, input)),
    onMutate: async ({ id, input }) => {
      const sequence = nextNoteMutationSequence(id);
      if (Object.keys(input).length !== 1 || input.content === undefined) pendingGraphRefresh.add(id);
      // Never cancel initial reads. A content-only edit doesn't schedule a
      // replacement fetch, and unrelated lookups must continue to resolve.
      await queryClient.cancelQueries({
        queryKey: [NOTES_QUERY_KEY],
        predicate: ({ state }) => {
          const value = state.data as Note[] | Note | undefined;
          return Array.isArray(value) ? value.some((note) => note?.id === id) : value?.id === id;
        },
      });
      // A preceding metadata save may have started a graph refresh whose
      // response predates this content. Cancel only populated parents that
      // contain the note and restore their refresh after the latest write.
      for (const parent of [AREA_DETAIL_QUERY_KEY, GOAL_DETAIL_QUERY_KEY]) {
        const filter = {
          queryKey: [parent],
          fetchStatus: "fetching" as const,
          predicate: ({ state }: { state: { data: unknown } }) => {
            const data = state.data as { notes?: Note[]; allNotes?: Note[]; archivedNotes?: Note[] } | undefined;
            return [data?.notes, data?.allNotes, data?.archivedNotes].some((rows) => rows?.some((n) => n.id === id));
          },
        };
        if (queryClient.isFetching(filter)) {
          pendingGraphRefresh.add(id);
          await queryClient.cancelQueries(filter);
        }
      }
      const previous = snapshotNoteCaches(queryClient);
      // Status/pin/favorite/name/relations all live on the note object, so the
      // same patch path keeps list, detail and parent-page copies in step.
      applyNotePatch(queryClient, id, input as Partial<Note>);
      return { previous, sequence };
    },
    onSuccess: (updated: Note, variables, context) => {
      if (context && !isLatestNoteMutation(variables.id, context.sequence)) {
        return;
      }
      // Keep independent pending fields such as pin and favorite intact.
      const confirmed = Object.fromEntries(
        Object.keys(variables.input)
          .filter((key) => key in updated)
          .map((key) => [key, Reflect.get(updated, key)]),
      );
      applyNotePatch(queryClient, updated.id, { ...confirmed, updated_at: updated.updated_at });
    },
    onError: (error: Error, variables, context) => {
      // Roll back only our own optimistic patch, and only while it is still the
      // newest intent — a newer toggle keeps its state. The settle refetch then
      // reconciles with server truth.
      if (!context || isLatestNoteMutation(variables.id, context.sequence)) {
        restoreNoteCaches(queryClient, context?.previous, variables.id, variables.input as Partial<Note>);
      }
      toast.error(error.message || "Failed to save note");
    },
    onSettled: (_, error, { id }, context) => {
      if (error) pendingGraphRefresh.add(id);
      if (context && !isLatestNoteMutation(id, context.sequence)) return;
      noteMutationSequence.delete(id);
      // A trailing autosave must still reconcile an earlier metadata edit.
      if (pendingGraphRefresh.delete(id)) void invalidateNoteGraph(queryClient);
    },
  });
}

export function useArchiveNote() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => noteService.archive(user!.id, id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: [NOTES_QUERY_KEY] });
      const previous = snapshotNoteCaches(queryClient);
      // The row leaves every active list immediately (filters read
      // `is_archived`); the settle refetch reconciles with server truth.
      applyNotePatch(queryClient, id, { is_archived: true } as Partial<Note>);
      return { previous };
    },
    onSuccess: () => {
      void invalidateNoteGraph(queryClient);
      toast.success("Note archived");
    },
    onError: (error: Error, _id, context) => {
      restoreNoteCaches(queryClient, context?.previous, _id, { is_archived: true });
      toast.error(error.message || "Failed to archive note");
    },
  });
}

export function useDeleteNote() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => noteService.delete(user!.id, id),
    onSuccess: async () => {
      await invalidateNoteGraph(queryClient);
      toast.success("Note deleted");
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to delete note");
    },
  });
}

export function useToggleFavoriteNote() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) =>
      noteService.update(user!.id, id, { favorite }),
    onMutate: async ({ id, favorite }) => {
      await queryClient.cancelQueries({ queryKey: [NOTES_QUERY_KEY] });
      const previous = queryClient.getQueryData<Note>([
        NOTES_QUERY_KEY,
        "detail",
        user?.id ?? null,
        id,
      ]);
      queryClient.setQueriesData<Note[]>({ queryKey: [NOTES_QUERY_KEY, "list"] }, (current) => {
        if (!Array.isArray(current)) return current;
        return current.map((n) => (n.id === id ? { ...n, favorite } : n));
      });
      queryClient.setQueryData<Note>(
        [NOTES_QUERY_KEY, "detail", user?.id ?? null, id],
        (current) => (current ? { ...current, favorite } : current),
      );

      // Also patch area-detail and goal-detail caches so the favorite star updates
      // immediately on area and goal detail pages without a manual refresh.
      queryClient.setQueriesData<{ notes: Note[] }>({ queryKey: [AREA_DETAIL_QUERY_KEY] }, (current) => {
        if (!current) return current;
        return {
          ...current,
          notes: current.notes.map((n) => (n.id === id ? { ...n, favorite } : n)),
        };
      });
      queryClient.setQueriesData<{ notes: Note[] }>({ queryKey: [GOAL_DETAIL_QUERY_KEY] }, (current) => {
        if (!current) return current;
        return {
          ...current,
          notes: current.notes.map((n) => (n.id === id ? { ...n, favorite } : n)),
        };
      });

      return { previous };
    },
    onError: (error: Error, variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(
          [NOTES_QUERY_KEY, "detail", user?.id ?? null, variables.id],
          context.previous,
        );
      }
      queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
      toast.error(error.message || "Failed to update favorite");
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: [AREA_DETAIL_QUERY_KEY] });
      queryClient.invalidateQueries({ queryKey: ["goal-detail"] });
      queryClient.invalidateQueries({ queryKey: [TOPICS_QUERY_KEY] });
    },
  });
}

export function useNotesByNotebook(notebook: string) {
  const { user } = useAuth();

  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "byNotebook", user?.id ?? null, notebook],
    queryFn: () => noteService.getByNotebook(user!.id, notebook),
    enabled: !!user && !!notebook,
  });
}

export function useRelatedNotesByNotebook(noteId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [NOTES_QUERY_KEY, "relatedByNotebook", user?.id ?? null, noteId],
    queryFn: () => noteService.getRelatedByNotebook(user!.id, noteId),
    enabled: !!user && !!noteId,
  });
}

export function useAddNotesToNotebook() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: ({ notebook, noteIds }: { notebook: string; noteIds: string[] }) =>
      noteService.addNotesToNotebook(user!.id, notebook, noteIds),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
      toast.success("Added to notebook");
    },
    onError: (error: Error) => toast.error(error.message || "Failed to add to notebook"),
  });
}

export function useRemoveNoteFromNotebook() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: ({ noteId, notebook }: { noteId: string; notebook: string }) =>
      noteService.removeNoteFromNotebook(user!.id, noteId, notebook),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
      toast.success("Removed from notebook");
    },
    onError: (error: Error) => toast.error(error.message || "Failed to remove from notebook"),
  });
}

export function useBulkUpdateNotes() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return {
    archive: useMutation({
      mutationFn: (noteIds: string[]) => noteService.bulkArchive(user!.id, noteIds),
      onSuccess: async () => {
        await invalidateNoteGraph(queryClient);
        toast.success("Notes archived");
      },
      onError: (error: Error) => {
        toast.error(error.message || "Failed to archive notes");
      },
    }),
    updateStatus: useMutation({
      mutationFn: ({ noteIds, status }: { noteIds: string[]; status: NoteStatus }) =>
        noteService.bulkUpdateStatus(user!.id, noteIds, status),
      onSuccess: async () => {
        await invalidateNoteGraph(queryClient);
        toast.success("Status updated");
      },
      onError: (error: Error) => {
        toast.error(error.message || "Failed to update status");
      },
    }),
    updateNotebook: useMutation({
      mutationFn: ({ noteIds, notebook }: { noteIds: string[]; notebook: string }) =>
        noteService.addNotesToNotebook(user!.id, notebook, noteIds),
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: [NOTES_QUERY_KEY] });
        toast.success("Added to notebook");
      },
    }),
    delete: useMutation({
      mutationFn: (noteIds: string[]) => noteService.bulkDelete(user!.id, noteIds),
      onSuccess: async () => {
        await invalidateNoteGraph(queryClient);
        toast.success("Notes deleted");
      },
      onError: (error: Error) => {
        toast.error(error.message || "Failed to delete notes");
      },
    }),
  };
}

export function useArchiveNoteWithUndo() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => noteService.archive(user!.id, id),
    onSuccess: (_, id) => {
      applyNotePatch(queryClient, id, { is_archived: true });
      void invalidateNoteGraph(queryClient);
      toast.success("Note archived", {
        action: {
          label: "Undo",
          onClick: async () => {
            try {
              await noteService.restore(user!.id, id);
              applyNotePatch(queryClient, id, { is_archived: false });
              void invalidateNoteGraph(queryClient);
              toast.success("Note restored");
            } catch {
              toast.error("Failed to undo");
            }
          },
        },
      });
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to archive note");
    },
  });
}

export function useNoteSelection() {
  const client = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({ ids, action }: {
      ids: string[]; action: "restore" | "archive" | "delete";
    }) => {
      const confirmed = new Set<string>();
      // Bound the PostgREST URL. Stop on transport failure and leave the
      // rest selected. A successful response can itself omit inaccessible IDs.
      for (let start = 0; start < ids.length; start += 100) {
        try {
          const changed = await noteService.changeSelection(user!.id, ids.slice(start, start + 100), action);
          for (const id of changed) confirmed.add(id);
        } catch {
          break;
        }
      }
      return confirmed;
    },
    onSuccess: (confirmed, { ids, action }) => {
      for (const [key, value] of client.getQueriesData<Note[] | Note>({ queryKey: [NOTES_QUERY_KEY] })) {
        if (Array.isArray(value)) {
          if (!value.some((row) => confirmed.has(row?.id))) continue;
          client.setQueryData(key, action === "delete"
            ? value.filter((row) => !confirmed.has(row.id))
            : value.map((row) => confirmed.has(row.id) ? { ...row, is_archived: action === "archive" } : row));
        } else if (value && confirmed.has(value.id)) {
          if (action === "delete") client.removeQueries({ queryKey: key, exact: true });
          else client.setQueryData(key, { ...value, is_archived: action === "archive" });
        }
      }
      void invalidateNoteGraph(client);
      if (confirmed.size !== ids.length) {
        toast.error(`Changed ${confirmed.size} of ${ids.length} notes. Try the remaining selection again.`);
      } else {
        toast.success({ delete: "Notes deleted", archive: "Notes archived", restore: "Notes restored" }[action]);
      }
    },
  });
}

export function useRestoreNote() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: (id: string) => noteService.restore(user!.id, id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: [NOTES_QUERY_KEY] });
      const previous = snapshotNoteCaches(queryClient);
      applyNotePatch(queryClient, id, { is_archived: false } as Partial<Note>);
      return { previous };
    },
    onSuccess: () => {
      void invalidateNoteGraph(queryClient);
      toast.success("Note restored");
    },
    onError: (error: Error, _id, context) => {
      restoreNoteCaches(queryClient, context?.previous, _id, { is_archived: false });
      toast.error(error.message || "Failed to restore note");
    },
  });
}
