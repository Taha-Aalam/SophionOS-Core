"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { memo, useCallback, useEffect, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Save } from "lucide-react";

import { NoteMetadataPanel } from "@/components/entities/note-metadata-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

// TipTap (StarterKit + ProseMirror) is heavy (~150KB+ gz). Defer it out of the
// notes route bundle; the editor mounts client-side once the page renders.
const NoteEditor = dynamic(
  () => import("@/components/entities/note-editor").then((m) => m.NoteEditor),
  {
    ssr: false,
    loading: () => <Skeleton className="min-h-[400px] flex-1" />,
  },
);
import { useAreas } from "@/lib/hooks/use-areas";
import { useGoals } from "@/lib/hooks/use-goals";
import { useCreateNote, useNotebooks, useNoteTypes } from "@/lib/hooks/use-notes";
import { useProjects } from "@/lib/hooks/use-projects";
import { useTasks } from "@/lib/hooks/use-tasks";
import { useTopics } from "@/lib/hooks/use-topics";
import { NOTE_STATUS, NOTE_TYPE, type NoteStatus } from "@/lib/utils/constants";
import { decodeReturnTo, popReturnToHref } from "@/lib/utils/return-to";
import { useEscapeBack } from "@/lib/hooks/use-escape-back";

const Metadata = memo(NoteMetadataPanel);
const EMPTY_OPTIONS: never[] = [];

function parseMultiValue(param: string | null): string[] {
  if (!param) return [];
  return param.split(",").filter(Boolean);
}

export default function NewNotePage() {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [navigating, startTransition] = useTransition();
  const createNote = useCreateNote();

  const prefilledAreaId = searchParams.get("areaId");
  const prefilledGoalId = searchParams.get("goalId");
  const prefilledAreaIds = searchParams.get("areaIds");
  const prefilledGoalIds = searchParams.get("goalIds");
  const prefilledProjectId = searchParams.get("projectId");
  const prefilledTopicId = searchParams.get("topicId");
  const prefilledNotebook = searchParams.get("notebook");
  const noteReturnTo = decodeReturnTo(searchParams.get("returnTo") || "");
  const noteBackHref = popReturnToHref(searchParams, "/notes");
  useEscapeBack(noteBackHref);

  const areas = useAreas();
  const goals = useGoals({ status: "all" });
  const projects = useProjects({ status: "all" });
  const tasks = useTasks();
  const noteTypes = useNoteTypes();
  const topics = useTopics();
  const notebookOptions = useNotebooks();
  const lookups = [
    { label: t("nav.areas"), query: areas },
    { label: t("nav.goals"), query: goals },
    { label: t("nav.projects"), query: projects },
    { label: t("nav.tasks"), query: tasks },
    { label: t("noteMetadataPanel.type"), query: noteTypes },
    { label: t("nav.topics"), query: topics },
    { label: t("noteMetadataPanel.notebooks"), query: notebookOptions },
  ];
  const loading = lookups.filter(({ query }) => query.isLoading);
  const failed = lookups.filter(({ query }) => query.isError);
  const saving = createNote.isPending || navigating;

  const [name, setName] = useState("");
  const [content, setContent] = useState("");
  const [status, setStatus] = useState<NoteStatus>(NOTE_STATUS.INBOX);
  const [type, setType] = useState<string>(NOTE_TYPE.NOTE);
  const [notebooks, setNotebooks] = useState<string[]>([]);
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [goalIds, setGoalIds] = useState<string[]>([]);
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [taskIds, setTaskIds] = useState<string[]>([]);
  const [topicId, setTopicId] = useState<string>("");
  const [favorite, setFavorite] = useState(false);
  const [pin, setPin] = useState(false);

  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const url = new URL(window.location.href);

    const newAreaIds: string[] = [];
    const newGoalIds: string[] = [];
    const newProjectIds: string[] = [];

    if (prefilledAreaId) {
      newAreaIds.push(prefilledAreaId);
      url.searchParams.delete("areaId");
    }
    if (prefilledGoalId) {
      newGoalIds.push(prefilledGoalId);
      url.searchParams.delete("goalId");
    }
    if (prefilledAreaIds) {
      newAreaIds.push(...parseMultiValue(prefilledAreaIds));
      url.searchParams.delete("areaIds");
    }
    if (prefilledGoalIds) {
      newGoalIds.push(...parseMultiValue(prefilledGoalIds));
      url.searchParams.delete("goalIds");
    }
    if (prefilledProjectId) {
      newProjectIds.push(prefilledProjectId);
      url.searchParams.delete("projectId");
    }
    if (prefilledTopicId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTopicId(prefilledTopicId);
      url.searchParams.delete("topicId");
    }
    if (prefilledNotebook) {
      setNotebooks([prefilledNotebook]);
      url.searchParams.delete("notebook");
    }

    if (newAreaIds.length > 0) {
      setAreaIds([...newAreaIds]);
    }
    if (newGoalIds.length > 0) {
      setGoalIds([...newGoalIds]);
    }
    if (newProjectIds.length > 0) {
      setProjectIds([...newProjectIds]);
    }

    if (prefilledAreaId || prefilledGoalId || prefilledAreaIds || prefilledGoalIds || prefilledProjectId || prefilledTopicId || prefilledNotebook) {
      window.history.replaceState({}, "", url.toString());
    }
  }, [prefilledAreaId, prefilledGoalId, prefilledAreaIds, prefilledGoalIds, prefilledProjectId, prefilledTopicId, prefilledNotebook]);

  const changeTopic = useCallback((id: string | null) => setTopicId(id ?? ""), []);

  const handleSave = () => {
    createNote.mutate({
      name: name.trim() || t("page.untitledNote"),
      content: content || null,
      status,
      type,
      notebooks,
      area_ids: areaIds,
      goal_ids: goalIds,
      project_ids: projectIds,
      task_ids: taskIds,
      favorite,
      pin,
      topic_id: topicId || null,
    }, {
      onSuccess: (note) => {
        const href = `/notes/${note.slug ?? note.id}`;
        startTransition(() => {
          router.push(noteReturnTo ? `${href}?returnTo=${encodeURIComponent(noteReturnTo)}` : href);
        });
      },
    });
  };

  return (
    <div className="flex flex-col gap-6 p-6 content-column-grid mx-auto w-full">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon-sm" aria-label={t("action.back")} onClick={() => router.push(noteBackHref)}>
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="text-xl font-bold tracking-tight font-heading">{t("action.newNote")}</h1>
        </div>
        <Button onClick={handleSave} disabled={saving} className="gap-2">
          <Save className="size-4" />
          {t("page.saveNote")}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          <Input
            value={name}
            readOnly={saving}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("page.noteTitle")}
            className="h-10 text-lg font-semibold"
          />
          <NoteEditor
            readOnly={saving}
            content={content}
            onChange={setContent}
            placeholder={t("page.startWritingYourNote")}
            className="min-h-[400px] flex-1"
          />
        </div>

        <aside className="rounded-lg border p-4">
          {failed.length > 0 && (
            <div role="alert" className="mb-3 text-sm text-destructive">
              {t("error.title")} · {failed.map(({ label }) => label).join(", ")}{" "}
              <Button size="sm" variant="outline" onClick={() => failed.forEach(({ query }) => void query.refetch())}>
                {t("action.retry")}
              </Button>
            </div>
          )}
          {loading.length > 0 && (
            <p role="status" className="mb-3 text-sm text-muted-foreground">
              {t("action.loading")} {loading.map(({ label }) => label).join(", ")}
            </p>
          )}
          <Metadata
            pendingAreas={!areas.data}
            pendingGoals={!goals.data}
            pendingProjects={!projects.data}
            pendingTasks={!tasks.data}
            pendingTypes={!noteTypes.data}
            pendingNotebooks={!notebookOptions.data}
            areas={areas.data ?? EMPTY_OPTIONS}
            goals={goals.data ?? EMPTY_OPTIONS}
            projects={projects.data ?? EMPTY_OPTIONS}
            tasks={tasks.data ?? EMPTY_OPTIONS}
            noteTypes={noteTypes.data ?? EMPTY_OPTIONS}
            topics={topics.data ?? EMPTY_OPTIONS}
            topicId={topicId}
            onTopicIdChange={changeTopic}
            status={status}
            type={type}
            notebooks={notebooks}
            notebookOptions={notebookOptions.data ?? EMPTY_OPTIONS}
            areaIds={areaIds}
            goalIds={goalIds}
            projectIds={projectIds}
            taskIds={taskIds}
            favorite={favorite}
            pin={pin}
            onStatusChange={setStatus}
            onTypeChange={setType}
            onNotebooksChange={setNotebooks}
            onAreaIdsChange={setAreaIds}
            onGoalIdsChange={setGoalIds}
            onProjectIdsChange={setProjectIds}
            onTaskIdsChange={setTaskIds}
            onFavoriteChange={setFavorite}
            onPinChange={setPin}
            disabled={saving}
          />
        </aside>
      </div>
    </div>
  );
}
