"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { useMemo, useState } from "react";
import { BookOpen, Check, ChevronDownIcon, Map, Pin, Star, Target, X } from "lucide-react";

import { BookTextIcon } from "@/components/icons";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Area, Goal, Project, Task } from "@/lib/types/domain.types";
import type { TopicWithCounts } from "@/lib/services/topic.service";
import { NOTE_STATUS, type NoteStatus } from "@/lib/utils/constants";
import { cn } from "@/lib/utils";

import { NoteTaskSelector } from "./note-task-selector";
import { NoteTypeCombobox } from "./note-type-combobox";

function filterByIntersection<T extends { id: string }>(
  candidates: T[],
  sets: Set<string>[],
): T[] {
  const applicable = sets.filter((s) => s.size > 0);
  if (applicable.length === 0) return candidates;
  return candidates.filter((item) => applicable.every((s) => s.has(item.id)));
}

const STATUS_OPTIONS = [
  { value: NOTE_STATUS.INBOX, label: "Inbox" },
  { value: NOTE_STATUS.TO_REVIEW, label: "To Review" },
  { value: NOTE_STATUS.ACTIVE, label: "Active" },
  { value: NOTE_STATUS.COMPLETED, label: "Completed" },
];

interface NoteMetadataPanelProps {
  areas: Area[];
  goals: Goal[];
  projects: Project[];
  tasks: Task[];
  noteTypes: { id: string; name: string; slug: string }[];
  topics?: TopicWithCounts[];
  topicId?: string;
  onTopicIdChange?: (id: string | null) => void;

  status: NoteStatus;
  type: string;
  notebooks: string[];
  notebookOptions: string[];
  areaIds: string[];
  goalIds: string[];
  projectIds: string[];
  taskIds: string[];
  favorite: boolean;
  pin: boolean;

  onStatusChange: (status: NoteStatus) => void;
  onTypeChange: (type: string) => void;
  onNotebooksChange: (notebooks: string[]) => void;
  onAreaIdsChange: (areaIds: string[]) => void;
  onGoalIdsChange: (goalIds: string[]) => void;
  onProjectIdsChange: (projectIds: string[]) => void;
  onTaskIdsChange: (taskIds: string[]) => void;
  onFavoriteChange: (favorite: boolean) => void;
  onPinChange: (pin: boolean) => void;

  pendingAreas?: boolean;
  pendingGoals?: boolean;
  pendingProjects?: boolean;
  pendingTasks?: boolean;
  pendingTypes?: boolean;
  pendingNotebooks?: boolean;
  disabled?: boolean;
}

export function NoteMetadataPanel({
  areas,
  goals,
  projects,
  tasks,
  noteTypes,
  topics = [],
  topicId,
  onTopicIdChange,
  status,
  type,
  notebooks,
  notebookOptions,
  areaIds,
  goalIds,
  projectIds,
  taskIds,
  favorite,
  pin,
  onStatusChange,
  onTypeChange,
  onNotebooksChange,
  onAreaIdsChange,
  onGoalIdsChange,
  onProjectIdsChange,
  onTaskIdsChange,
  onFavoriteChange,
  onPinChange,
  pendingAreas,
  pendingGoals,
  pendingProjects,
  pendingTasks,
  pendingTypes,
  pendingNotebooks,
  disabled,
}: NoteMetadataPanelProps) {
  const { t } = useI18n();
  const activeAreas = useMemo(() => areas.filter((a) => !a.archive), [areas]);
  const activeGoals = useMemo(
    () => goals.filter((g) => !g.is_archived).sort((a, b) => a.name.localeCompare(b.name)),
    [goals],
  );
  const activeProjects = useMemo(
    () => projects.filter((p) => !p.is_archived).sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );

  const selectedAreaLabels = useMemo(
    () =>
      areaIds
        .map((id) => activeAreas.find((a) => a.id === id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a)),
    [areaIds, activeAreas],
  );

  const selectedGoalLabels = useMemo(
    () =>
      goalIds
        .map((id) => activeGoals.find((g) => g.id === id))
        .filter((g): g is NonNullable<typeof g> => Boolean(g)),
    [goalIds, activeGoals],
  );

  const filteredAreas = useMemo(() => {
    const hasConstraints = goalIds.length > 0 || projectIds.length > 0 || taskIds.length > 0;
    if (!hasConstraints) return activeAreas;
    const fromGoals = new Set<string>();
    for (const gId of goalIds) {
      const goal = goals.find((g) => g.id === gId);
      for (const aId of goal?.linkedAreaIds ?? []) fromGoals.add(aId);
    }
    const fromProjects = new Set<string>();
    for (const pId of projectIds) {
      const proj = activeProjects.find((p) => p.id === pId);
      for (const aId of proj?.linkedAreaIds ?? []) fromProjects.add(aId);
    }
    const fromTasks = new Set<string>();
    for (const tId of taskIds) {
      const task = tasks.find((t) => t.id === tId);
      if (task?.project_id) {
        const proj = activeProjects.find((p) => p.id === task.project_id);
        for (const aId of proj?.linkedAreaIds ?? []) fromTasks.add(aId);
      }
    }
    return filterByIntersection(activeAreas, [fromGoals, fromProjects, fromTasks]);
  }, [activeAreas, goalIds, projectIds, taskIds, goals, activeProjects, tasks]);

  const filteredGoals = useMemo(() => {
    const hasConstraints = areaIds.length > 0 || projectIds.length > 0 || taskIds.length > 0;
    if (!hasConstraints) return activeGoals;
    const fromAreas = new Set<string>();
    for (const aId of areaIds) {
      for (const g of activeGoals) {
        if (g.linkedAreaIds?.includes(aId)) fromAreas.add(g.id);
      }
    }
    if (areaIds.length > 0) {
      for (const g of activeGoals) {
        if ((g.linkedAreaIds ?? []).length === 0) fromAreas.add(g.id);
      }
    }
    const fromProjects = new Set<string>();
    for (const pId of projectIds) {
      const proj = activeProjects.find((p) => p.id === pId);
      for (const gId of proj?.linkedGoalIds ?? []) fromProjects.add(gId);
    }
    const fromTasks = new Set<string>();
    for (const tId of taskIds) {
      const task = tasks.find((t) => t.id === tId);
      if (task?.project_id) {
        const proj = activeProjects.find((p) => p.id === task.project_id);
        for (const gId of proj?.linkedGoalIds ?? []) fromTasks.add(gId);
      }
    }
    const intersected = new Set(
      filterByIntersection(activeGoals, [fromAreas, fromProjects, fromTasks]).map((g) => g.id),
    );
    // Fallback: when the intersection collapses to empty (e.g. the selected
    // project has no linked goals yet), surface the full active-goal list so
    // the user can still link a goal instead of seeing "No goals found".
    if (intersected.size === 0) return activeGoals;
    if (areaIds.length === 0) return activeGoals.filter((g) => intersected.has(g.id));
    // When area constraint is active, unassigned goals (no linkedAreaIds) stay visible
    // even when project/task constraints would otherwise exclude them.
    return activeGoals.filter(
      (g) => intersected.has(g.id) || (g.linkedAreaIds ?? []).length === 0,
    );
  }, [activeGoals, areaIds, projectIds, taskIds, activeProjects, tasks]);

  const filteredProjects = useMemo(() => {
    const hasConstraints = areaIds.length > 0 || goalIds.length > 0 || taskIds.length > 0;
    if (!hasConstraints) return activeProjects;
    const fromAreas = new Set<string>();
    for (const aId of areaIds) {
      for (const p of activeProjects) {
        if (p.linkedAreaIds?.includes(aId)) fromAreas.add(p.id);
      }
    }
    if (areaIds.length > 0) {
      for (const p of activeProjects) {
        if ((p.linkedAreaIds ?? []).length === 0) fromAreas.add(p.id);
      }
    }
    const fromGoals = new Set<string>();
    for (const gId of goalIds) {
      for (const p of activeProjects) {
        if (p.linkedGoalIds?.includes(gId)) fromGoals.add(p.id);
      }
    }
    const fromTasks = new Set<string>();
    for (const tId of taskIds) {
      const task = tasks.find((t) => t.id === tId);
      if (task?.project_id) fromTasks.add(task.project_id);
    }
    const intersected = new Set(
      filterByIntersection(activeProjects, [fromAreas, fromGoals, fromTasks]).map((p) => p.id),
    );
    // Fallback: when the intersection collapses to empty, surface the full
    // active-project list so the user can still link a project.
    if (intersected.size === 0) return activeProjects;
    if (areaIds.length === 0) return activeProjects.filter((p) => intersected.has(p.id));
    // When area constraint is active, unassigned projects (no linkedAreaIds) stay visible
    // even when goal/task constraints would otherwise exclude them.
    return activeProjects.filter(
      (p) => intersected.has(p.id) || (p.linkedAreaIds ?? []).length === 0,
    );
  }, [activeProjects, areaIds, goalIds, taskIds, tasks]);

  const filteredTasks = useMemo(() => {
    const hasConstraints = areaIds.length > 0 || goalIds.length > 0 || projectIds.length > 0;
    if (!hasConstraints) return tasks;
    const fromAreas = new Set<string>();
    for (const aId of areaIds) {
      for (const p of activeProjects) {
        if (p.linkedAreaIds?.includes(aId)) fromAreas.add(p.id);
      }
    }
    if (areaIds.length > 0) {
      for (const p of activeProjects) {
        if ((p.linkedAreaIds ?? []).length === 0) fromAreas.add(p.id);
      }
    }
    const fromGoals = new Set<string>();
    for (const gId of goalIds) {
      for (const p of activeProjects) {
        if (p.linkedGoalIds?.includes(gId)) fromGoals.add(p.id);
      }
    }
    const fromProjects = new Set<string>(projectIds);
    const applicable = [fromAreas, fromGoals, fromProjects].filter((s) => s.size > 0);
    if (applicable.length === 0) return tasks;
    const intersectedProjectIds = new Set(
      activeProjects.filter((p) => applicable.every((s) => s.has(p.id))).map((p) => p.id),
    );
    if (areaIds.length === 0) {
      return tasks.filter(
        (t) => t.project_id !== null && intersectedProjectIds.has(t.project_id!),
      );
    }
    // When area constraint is active, tasks belonging to unassigned projects
    // (no linkedAreaIds) stay visible even when goal/project constraints would exclude them.
    const unassignedProjectIds = new Set(
      activeProjects.filter((p) => (p.linkedAreaIds ?? []).length === 0).map((p) => p.id),
    );
    return tasks.filter(
      (t) =>
        t.project_id !== null &&
        (intersectedProjectIds.has(t.project_id!) || unassignedProjectIds.has(t.project_id!)),
    );
  }, [tasks, areaIds, goalIds, projectIds, activeProjects]);

  const toggleArea = (areaId: string) => {
    onAreaIdsChange(
      areaIds.includes(areaId) ? areaIds.filter((id) => id !== areaId) : [...areaIds, areaId],
    );
  };

  const toggleGoal = (goalId: string) => {
    onGoalIdsChange(
      goalIds.includes(goalId) ? goalIds.filter((id) => id !== goalId) : [...goalIds, goalId],
    );
  };

  const toggleProject = (projectId: string) => {
    onProjectIdsChange(
      projectIds.includes(projectId)
        ? projectIds.filter((id) => id !== projectId)
        : [...projectIds, projectId],
    );
  };

  const selectedProjectLabels = useMemo(
    () =>
      projectIds
        .map((id) => activeProjects.find((p) => p.id === id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p)),
    [projectIds, activeProjects],
  );

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">{t("noteMetadataPanel.status")}</Label>
        <Select items={STATUS_OPTIONS} value={status} onValueChange={(v) => onStatusChange(v as NoteStatus)} disabled={disabled}>
          <SelectTrigger aria-label={t("noteMetadataPanel.status")} className="h-8 w-full text-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">{t("noteMetadataPanel.type")}</Label>
        <NoteTypeCombobox
          value={type}
          options={noteTypes}
          onChange={onTypeChange}
          disabled={disabled || pendingTypes}
        />
      </div>

      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant={favorite ? "default" : "outline"}
          size="sm"
          className="flex-1 gap-1.5 text-xs"
          onClick={() => onFavoriteChange(!favorite)}
          disabled={disabled}
        >
          <Star className={cn("size-3.5", favorite && "fill-current")} />
          {favorite ? "Favorited" : "Favorite"}
        </Button>
        <Button
          type="button"
          variant={pin ? "default" : "outline"}
          size="sm"
          className="flex-1 gap-1.5 text-xs"
          onClick={() => onPinChange(!pin)}
          disabled={disabled}
        >
          <Pin className={cn("size-3.5", pin && "fill-current")} />
          {pin ? "Pinned" : "Pin"}
        </Button>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">
          <BookOpen className="mr-1 inline size-3" />
          {t("noteMetadataPanel.notebooks")}
        </Label>
        <NotebookSelector
          options={notebookOptions}
          selected={notebooks}
          onChange={onNotebooksChange}
          disabled={disabled || pendingNotebooks}
        />
        {notebooks.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {notebooks.map((nb) => (
              <Badge key={nb} variant="secondary" className="flex items-center gap-1">
                <BookTextIcon size={12} aria-hidden="true" />
                <span className="max-w-[120px] truncate">{nb}</span>
                <button
                  type="button"
                  onClick={() => onNotebooksChange(notebooks.filter((n) => n !== nb))}
                  className="rounded-full p-0.5 hover:bg-muted"
                  aria-label={t("noteMetadataPanel.removeNotebookV0", { v0: nb })}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">
          <Map className="mr-1 inline size-3" />
          {t("nav.areas")}
        </Label>
        <AreaSelector
          areas={filteredAreas}
          selectedIds={areaIds}
          onToggle={toggleArea}
          disabled={disabled || pendingAreas}
        />
        {selectedAreaLabels.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {selectedAreaLabels.map((area) => (
              <Badge key={area.id} variant="secondary" className="flex items-center gap-1">
                {area.icon ? `${area.icon} ` : ""}
                <span className="max-w-[120px] truncate">{area.name}</span>
                <button
                  type="button"
                  onClick={() => toggleArea(area.id)}
                  className="rounded-full p-0.5 hover:bg-muted"
                  aria-label={t("noteMetadataPanel.removeAreaV0", { v0: area.name })}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">
          <Target className="mr-1 inline size-3" />
          {t("nav.goals")}
        </Label>
        <GoalSelector
          goals={filteredGoals}
          selectedIds={goalIds}
          onToggle={toggleGoal}
          disabled={disabled || pendingGoals}
        />
        {selectedGoalLabels.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {selectedGoalLabels.map((goal) => (
              <Badge key={goal.id} variant="secondary" className="flex items-center gap-1">
                <span className="max-w-[120px] truncate">{goal.name}</span>
                <button
                  type="button"
                  onClick={() => toggleGoal(goal.id)}
                  className="rounded-full p-0.5 hover:bg-muted"
                  aria-label={t("noteMetadataPanel.removeGoalV0", { v0: goal.name })}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">{t("nav.projects")}</Label>
        <ProjectSelector
          projects={filteredProjects}
          selectedIds={projectIds}
          onToggle={toggleProject}
          disabled={disabled || pendingProjects}
        />
        {selectedProjectLabels.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {selectedProjectLabels.map((project) => (
              <Badge key={project.id} variant="secondary" className="flex items-center gap-1">
                <span className="max-w-[120px] truncate">{project.name}</span>
                <button
                  type="button"
                  onClick={() => toggleProject(project.id)}
                  className="rounded-full p-0.5 hover:bg-muted"
                  aria-label={t("noteMetadataPanel.removeProjectV0", { v0: project.name })}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">{t("nav.tasks")}</Label>
        <NoteTaskSelector
          tasks={filteredTasks}
          selectedIds={taskIds}
          onChange={onTaskIdsChange}
          disabled={disabled || pendingTasks}
        />
      </div>

      {topics.length > 0 && onTopicIdChange && (
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">{t("noteMetadataPanel.topic")}</Label>
          <TopicSelector
            topics={topics}
            selectedId={topicId ?? null}
            onChange={onTopicIdChange}
            disabled={disabled}
          />
          {topicId && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {(() => {
                const selected = topics.find((t) => t.id === topicId);
                if (!selected) return null;
                return (
                  <Badge variant="secondary" className="flex items-center gap-1">
                    <span className="max-w-[120px] truncate">{selected.name}</span>
                    <button
                      type="button"
                      onClick={() => onTopicIdChange(null)}
                      className="rounded-full p-0.5 hover:bg-muted"
                      aria-label={t("noteMetadataPanel.removeTopicV0", { v0: selected.name })}
                    >
                      <X className="size-3" />
                    </button>
                  </Badge>
                );
              })()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AreaSelector({
  areas,
  selectedIds,
  onToggle,
  disabled,
}: {
  areas: Area[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filtered = useMemo(() => {
    if (!query.trim()) return areas;
    return areas.filter((a) => a.name.toLowerCase().includes(query.toLowerCase()));
  }, [areas, query]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        role="combobox"
        aria-label={t("nav.areas")}
        aria-expanded={open}
        disabled={disabled}
        className={cn(buttonVariants({ variant: "outline" }), "w-full justify-between text-sm font-normal")}
      >
        <span className="truncate">
          {selectedIds.length === 0 ? t("noteMetadataPanel.selectAreas") : `${selectedIds.length} selected`}
        </span>
        <ChevronDownIcon className="ml-2 size-3.5 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={t("noteMetadataPanel.searchAreas")} value={query} onValueChange={setQuery} />
          <CommandList className="max-h-56 overflow-y-auto">
            <CommandEmpty>{t("noteMetadataPanel.noAreasFound")}</CommandEmpty>
            <CommandGroup>
              {filtered.map((area) => (
                <CommandItem
                  key={area.id}
                  value={area.id}
                  onSelect={() => onToggle(area.id)}
                  className="flex items-center gap-2"
                >
                  <Checkbox checked={selectedSet.has(area.id)} />
                  <span className="text-sm">
                    {area.icon ? `${area.icon} ` : ""}
                    {area.name}
                  </span>
                  {selectedSet.has(area.id) && <Check className="ml-auto size-3.5" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function GoalSelector({
  goals,
  selectedIds,
  onToggle,
  disabled,
}: {
  goals: Goal[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filtered = useMemo(() => {
    if (!query.trim()) return goals;
    return goals.filter((g) => g.name.toLowerCase().includes(query.toLowerCase()));
  }, [goals, query]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        role="combobox"
        aria-label={t("nav.goals")}
        aria-expanded={open}
        disabled={disabled}
        className={cn(buttonVariants({ variant: "outline" }), "w-full justify-between text-sm font-normal")}
      >
        <span className="truncate">
          {selectedIds.length === 0 ? t("noteMetadataPanel.selectGoals") : `${selectedIds.length} selected`}
        </span>
        <ChevronDownIcon className="ml-2 size-3.5 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={t("noteMetadataPanel.searchGoals")} value={query} onValueChange={setQuery} />
          <CommandList className="max-h-56 overflow-y-auto">
            <CommandEmpty>{t("noteMetadataPanel.noGoalsFound")}</CommandEmpty>
            <CommandGroup>
              {filtered.map((goal) => (
                <CommandItem
                  key={goal.id}
                  value={goal.id}
                  onSelect={() => onToggle(goal.id)}
                  className="flex items-center gap-2"
                >
                  <Checkbox checked={selectedSet.has(goal.id)} />
                  <span className="flex-1 truncate text-sm">{goal.name}</span>
                  <Badge variant="outline" className="text-2xs capitalize">
                    {goal.term}
                  </Badge>
                  {selectedSet.has(goal.id) && <Check className="size-3.5" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function TopicSelector({
  topics,
  selectedId,
  onChange,
  disabled,
}: {
  topics: TopicWithCounts[];
  selectedId: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    if (!query.trim()) return topics;
    return topics.filter((t) => t.name.toLowerCase().includes(query.toLowerCase()));
  }, [topics, query]);

  const handleSelect = (id: string) => {
    onChange(selectedId === id ? null : id);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        role="combobox"
        aria-label={t("noteMetadataPanel.topic")}
        aria-expanded={open}
        disabled={disabled}
        className={cn(buttonVariants({ variant: "outline" }), "w-full justify-between text-sm font-normal")}
      >
        <span className="truncate">
          {!selectedId
            ? t("noteMetadataPanel.selectTopic")
            : (topics.find((t) => t.id === selectedId)?.name ?? t("noteMetadataPanel.selectTopic2"))}
        </span>
        <ChevronDownIcon className="ml-2 size-3.5 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={t("noteMetadataPanel.searchTopics")} value={query} onValueChange={setQuery} />
          <CommandList className="max-h-56 overflow-y-auto">
            <CommandEmpty>{t("noteMetadataPanel.noTopicsFound")}</CommandEmpty>
            <CommandGroup>
              {filtered.map((topic) => (
                <CommandItem
                  key={topic.id}
                  value={topic.id}
                  onSelect={() => handleSelect(topic.id)}
                  className="flex items-center gap-2"
                >
                  <Checkbox checked={selectedId === topic.id} />
                  <span className="flex-1 truncate text-sm">{topic.name}</span>
                  {selectedId === topic.id && <Check className="size-3.5" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function ProjectSelector({
  projects,
  selectedIds,
  onToggle,
  disabled,
}: {
  projects: Project[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filtered = useMemo(() => {
    if (!query.trim()) return projects;
    return projects.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));
  }, [projects, query]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        role="combobox"
        aria-label={t("nav.projects")}
        aria-expanded={open}
        disabled={disabled}
        className={cn(buttonVariants({ variant: "outline" }), "w-full justify-between text-sm font-normal")}
      >
        <span className="truncate">
          {selectedIds.length === 0 ? t("noteMetadataPanel.selectProjects") : `${selectedIds.length} selected`}
        </span>
        <ChevronDownIcon className="ml-2 size-3.5 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={t("noteMetadataPanel.searchProjects")} value={query} onValueChange={setQuery} />
          <CommandList className="max-h-56 overflow-y-auto">
            <CommandEmpty>{t("noteMetadataPanel.noProjectsFound")}</CommandEmpty>
            <CommandGroup>
              {filtered.map((project) => (
                <CommandItem
                  key={project.id}
                  value={project.id}
                  onSelect={() => onToggle(project.id)}
                  className="flex items-center gap-2"
                >
                  <Checkbox checked={selectedSet.has(project.id)} />
                  <span className="flex-1 truncate text-sm">{project.name}</span>
                  {selectedSet.has(project.id) && <Check className="size-3.5" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function NotebookSelector({
  options,
  selected,
  onChange,
  disabled,
}: {
  options: string[];
  selected: string[];
  onChange: (notebooks: string[]) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.toLowerCase().includes(q));
  }, [options, query]);

  const toggle = (notebook: string) => {
    onChange(
      selectedSet.has(notebook)
        ? selected.filter((n) => n !== notebook)
        : [...selected, notebook],
    );
  };

  const trimmed = query.trim();
  const canCreate =
    trimmed.length > 0 && !options.some((o) => o.toLowerCase() === trimmed.toLowerCase());

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        role="combobox"
        aria-label={t("noteMetadataPanel.notebooks")}
        aria-expanded={open}
        disabled={disabled}
        className={cn(buttonVariants({ variant: "outline" }), "w-full justify-between text-sm font-normal")}
      >
        <span className="truncate">
          {selected.length === 0 ? t("noteMetadataPanel.selectOrCreateNotebook") : `${selected.length} selected`}
        </span>
        <ChevronDownIcon className="ml-2 size-3.5 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder={t("noteMetadataPanel.searchOrCreate")} value={query} onValueChange={setQuery} />
          <CommandList className="max-h-56 overflow-y-auto">
            {canCreate && (
              <CommandGroup>
                <CommandItem
                  value={`__create__${trimmed}`}
                  onSelect={() => {
                    toggle(trimmed);
                    setQuery("");
                  }}
                >
                  <BookOpen className="mr-2 size-3.5" />
                  {t("noteMetadataPanel.createLdquo")}{trimmed}{t("noteMetadataPanel.rdquo")}
                </CommandItem>
              </CommandGroup>
            )}
            <CommandEmpty>{t("noteMetadataPanel.noNotebooksFound")}</CommandEmpty>
            <CommandGroup>
              {filtered.map((nb) => (
                <CommandItem key={nb} value={nb} onSelect={() => toggle(nb)} className="flex items-center gap-2">
                  <Checkbox checked={selectedSet.has(nb)} />
                  <span className="flex-1 truncate text-sm">{nb}</span>
                  {selectedSet.has(nb) && <Check className="ml-auto size-3.5" />}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
