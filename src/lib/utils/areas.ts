import type { Area, Goal, Note, Project, Resource, Task } from "@/lib/types/domain.types";
import { NOTE_STATUS, RESOURCE_STATUS } from "@/lib/utils/constants";
import { getGoalLinkedAreaIds, goalMatchesAreaId } from "@/lib/utils/goals";
import { getNoteLinkedAreaIds, noteMatchesAreaId } from "@/lib/utils/notes";
import { getProjectLinkedAreaIds, projectMatchesAreaId } from "@/lib/utils/projects";
import { getResourceLinkedAreaIds } from "@/lib/utils/resources";
import { getTaskLinkedAreaIds, taskMatchesAreaId } from "@/lib/utils/tasks";

export type AreaStatus = "active" | "inactive" | "archived";

export interface GroupedAreas {
  type: string;
  areas: Area[];
}

export interface AreaRollups {
  goalsCount: number;
  projectsCount: number;
  tasksCount: number;
  notesCount: number;
  resourcesCount: number;
}

const ACTIVE_NOTE_STATUSES: Set<string> = new Set([NOTE_STATUS.INBOX, NOTE_STATUS.TO_REVIEW, NOTE_STATUS.ACTIVE]);
const ACTIVE_RESOURCE_STATUSES: Set<string> = new Set([RESOURCE_STATUS.INBOX, RESOURCE_STATUS.TO_REVIEW, RESOURCE_STATUS.ACTIVE]);

export function normalizeAreaType(type: string | null | undefined): string {
  const value = type?.trim();

  if (!value) {
    return "Personal";
  }

  return value
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function classifyAreaStatus(area: Pick<Area, "archive" | "inactive">): AreaStatus {
  if (area.archive) {
    return "archived";
  }

  return area.inactive ? "inactive" : "active";
}

/**
 * Returns true when an area should appear in the inactive tab:
 * either explicitly marked inactive, or all active rollup counts are zero.
 */
export function isAreaEffectivelyInactive(
  area: Pick<Area, "archive" | "inactive">,
  rollups?: AreaRollups,
): boolean {
  if (area.archive) return false;
  if (area.inactive) return true;
  if (!rollups) return false;
  return (
    rollups.goalsCount === 0 &&
    rollups.projectsCount === 0 &&
    rollups.tasksCount === 0 &&
    rollups.notesCount === 0 &&
    rollups.resourcesCount === 0
  );
}

export function sortAreasForDisplay(areas: Area[]): Area[] {
  return [...areas].sort((left, right) => {
    const typeCompare = normalizeAreaType(left.type).localeCompare(normalizeAreaType(right.type));
    if (typeCompare !== 0) return typeCompare;

    const nameCompare = left.name.localeCompare(right.name);
    if (nameCompare !== 0) return nameCompare;

    const createdAtCompare = left.created_at.localeCompare(right.created_at);
    if (createdAtCompare !== 0) return createdAtCompare;

    return left.id.localeCompare(right.id);
  });
}

export function groupAreasByType(areas: Area[]): GroupedAreas[] {
  const sortedAreas = sortAreasForDisplay(areas).filter((area) => !area.archive);
  const groupedAreas = new Map<string, Area[]>();

  for (const area of sortedAreas) {
    const normalizedType = normalizeAreaType(area.type);
    const nextArea = area.type === normalizedType ? area : { ...area, type: normalizedType };
    const existingAreas = groupedAreas.get(normalizedType) ?? [];
    existingAreas.push(nextArea);
    groupedAreas.set(normalizedType, existingAreas);
  }

  return Array.from(groupedAreas.entries())
    .sort(([leftType], [rightType]) => leftType.localeCompare(rightType))
    .map(([type, grouped]) => ({
      type,
      areas: grouped,
    }));
}

export function getSuggestedAreaTypes(areas: Area[]): string[] {
  const defaultTypes = ["Business", "Personal", "Studies"];
  const customTypes = areas.map((area) => normalizeAreaType(area.type));

  return Array.from(new Set([...defaultTypes, ...customTypes])).sort((left, right) =>
    left.localeCompare(right),
  );
}

interface AreaRollupEntities {
  goals: Goal[];
  projects: Project[];
  tasks: Task[];
  notes?: Note[];
  resources?: Resource[];
}

const activeGoal = (g: Goal) => !g.is_archived && !g.is_completed;
const activeProject = (p: Project) => !p.is_archived && p.status !== "completed";
const activeTask = (t: Task) => !t.is_archived && !t.is_completed;
const activeNote = (n: Note) => !n.is_archived && ACTIVE_NOTE_STATUSES.has(n.status);
const activeResource = (r: Resource) => !r.is_archived && ACTIVE_RESOURCE_STATUSES.has(r.status);

export function getAreaRollups(params: AreaRollupEntities & { areaId: string }): AreaRollups {
  const { areaId, goals, projects, tasks, notes = [], resources = [] } = params;
  return {
    goalsCount: goals.filter((g) => activeGoal(g) && goalMatchesAreaId(g, areaId)).length,
    projectsCount: projects.filter((p) => activeProject(p) && projectMatchesAreaId(p, areaId)).length,
    tasksCount: tasks.filter((t) => activeTask(t) && taskMatchesAreaId(t, areaId)).length,
    notesCount: notes.filter((n) => activeNote(n) && noteMatchesAreaId(n, areaId)).length,
    resourcesCount: resources.filter(
      (r) => activeResource(r) && getResourceLinkedAreaIds(r).includes(areaId),
    ).length,
  };
}

/** Visit each entity once instead of rescanning all five lists for every card. */
export function getAreaRollupsById(
  areas: Pick<Area, "id">[],
  entities: AreaRollupEntities,
): Map<string, AreaRollups> {
  const result = new Map<string, AreaRollups>();
  if (!areas.length) return result;
  if (areas.length === 1) {
    const areaId = areas[0].id;
    return result.set(areaId, getAreaRollups({ areaId, ...entities }));
  }

  for (const { id } of areas) {
    result.set(id, { goalsCount: 0, projectsCount: 0, tasksCount: 0, notesCount: 0, resourcesCount: 0 });
  }

  function count(ids: string[], field: keyof AreaRollups) {
    // Like includes(), repeated links on one row count only once.
    for (const id of ids.length > 1 ? new Set(ids) : ids) {
      const rollups = result.get(id);
      if (rollups) rollups[field]++;
    }
  }

  for (const goal of entities.goals) {
    if (activeGoal(goal)) count(getGoalLinkedAreaIds(goal), "goalsCount");
  }
  for (const project of entities.projects) {
    if (activeProject(project)) count(getProjectLinkedAreaIds(project), "projectsCount");
  }
  for (const task of entities.tasks) {
    if (activeTask(task)) count(getTaskLinkedAreaIds(task), "tasksCount");
  }
  for (const note of entities.notes ?? []) {
    if (activeNote(note)) count(getNoteLinkedAreaIds(note), "notesCount");
  }
  for (const resource of entities.resources ?? []) {
    if (activeResource(resource)) count(getResourceLinkedAreaIds(resource), "resourcesCount");
  }
  return result;
}
