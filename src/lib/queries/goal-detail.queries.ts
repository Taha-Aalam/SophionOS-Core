import { loadProjectItems, goalProgress } from "./project-progress";
import type { SupabaseClient } from "@supabase/supabase-js"
import { hydrateProjectRollupCounts } from "@/lib/queries/projects.queries"

const GOAL_SELECT =
  "id, user_id, area_id, name, description, term, priority, target_date, progress, is_completed, is_archived, slug, created_at, updated_at"

function isUuid(v: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)
}

function dedupe(ids: Array<string | null | undefined>): string[] {
  return Array.from(new Set(ids.filter((x): x is string => Boolean(x))))
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function hydrateProjectAreaIds(supabase: SupabaseClient, projects: any[]): Promise<any[]> {
  if (projects.length === 0) return projects
  const projectIds = projects.map((p) => p.id as string)
  const { data } = await supabase
    .from("project_areas")
    .select("project_id, area_id")
    .in("project_id", projectIds)
  if (!data || data.length === 0) {
    return projects.map((p) => ({ ...p, linkedAreaIds: dedupe([p.area_id]) }))
  }
  const areasByProject = new Map<string, string[]>()
  for (const link of data) {
    const list = areasByProject.get(link.project_id) ?? []
    list.push(link.area_id)
    areasByProject.set(link.project_id, list)
  }
  return projects.map((p) => ({
    ...p,
    linkedAreaIds: dedupe([p.area_id, ...(areasByProject.get(p.id) ?? [])]),
  }))
}

// Groups junction rows (`{ [idKey]: parentId, [valueKey]: value }`) into a
// Map<parentId, value[]>. Errors (including a missing junction table, 42P01)
// degrade to an empty map so a not-yet-migrated junction never blocks the page.
async function groupJunction(
  supabase: SupabaseClient,
  table: string,
  selectCols: string,
  idKey: string,
  ids: string[],
  valueKey: string,
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>()
  if (ids.length === 0) return map
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await supabase.from(table).select(selectCols).in(idKey, ids) as { data: any[] | null }
  for (const row of data ?? []) {
    const list = map.get(row[idKey]) ?? []
    list.push(row[valueKey])
    map.set(row[idKey], list)
  }
  return map
}

// Hydrate goal-detail notes to the SAME shape as noteService.listByGoal so the
// SSR prefetch payload and the client refetch are byte-for-byte equivalent and
// no relationship bubble pops in after the forced refetch.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function hydrateGoalDetailNotes(supabase: SupabaseClient, notes: any[]): Promise<any[]> {
  if (notes.length === 0) return notes
  const noteIds = notes.map((n) => n.id as string)
  const [areas, goals, projects, tasks, notebooks] = await Promise.all([
    groupJunction(supabase, "note_areas", "note_id, area_id", "note_id", noteIds, "area_id"),
    groupJunction(supabase, "goal_notes", "note_id, goal_id", "note_id", noteIds, "goal_id"),
    groupJunction(supabase, "note_projects", "note_id, project_id", "note_id", noteIds, "project_id"),
    groupJunction(supabase, "task_notes", "note_id, task_id", "note_id", noteIds, "task_id"),
    groupJunction(supabase, "note_notebooks", "note_id, notebook", "note_id", noteIds, "notebook"),
  ])
  return notes.map((n) => ({
    ...n,
    linkedAreaIds: dedupe([n.area_id, ...(areas.get(n.id) ?? [])]),
    linkedGoalIds: dedupe(goals.get(n.id) ?? []),
    linkedProjectIds: dedupe([n.project_id, ...(projects.get(n.id) ?? [])]),
    linkedTaskIds: dedupe(tasks.get(n.id) ?? []),
    notebooks: (notebooks.get(n.id) ?? []).sort(),
  }))
}

// Hydrate goal-detail resources to match resourceService.listByGoal.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function hydrateGoalDetailResources(supabase: SupabaseClient, resources: any[]): Promise<any[]> {
  if (resources.length === 0) return resources
  const resourceIds = resources.map((r) => r.id as string)
  const [areas, goals, projects, tasks] = await Promise.all([
    groupJunction(supabase, "resource_areas", "resource_id, area_id", "resource_id", resourceIds, "area_id"),
    groupJunction(supabase, "goal_resources", "resource_id, goal_id", "resource_id", resourceIds, "goal_id"),
    groupJunction(supabase, "resource_projects", "resource_id, project_id", "resource_id", resourceIds, "project_id"),
    groupJunction(supabase, "task_resources", "resource_id, task_id", "resource_id", resourceIds, "task_id"),
  ])
  return resources.map((r) => ({
    ...r,
    linkedAreaIds: dedupe([r.area_id, ...(areas.get(r.id) ?? [])]),
    linkedGoalIds: dedupe(goals.get(r.id) ?? []),
    linkedProjectIds: dedupe(projects.get(r.id) ?? []),
    linkedTaskIds: dedupe(tasks.get(r.id) ?? []),
  }))
}

export async function serverFetchGoalDetail(
  supabase: SupabaseClient,
  userId: string,
  goalIdentifier: string,
) {
  // Fetch goal: try slug first, then UUID
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let goal: any = null
  const { data: slugData } = await supabase
    .from("goals")
    .select(GOAL_SELECT)
    .eq("user_id", userId)
    .eq("slug", goalIdentifier)
    .maybeSingle()
  if (slugData) {
    goal = slugData
  } else if (isUuid(goalIdentifier)) {
    const { data: uuidData } = await supabase
      .from("goals")
      .select(GOAL_SELECT)
      .eq("user_id", userId)
      .eq("id", goalIdentifier)
      .maybeSingle()
    goal = uuidData
  }

  if (!goal) throw new Error(`Goal not found: ${goalIdentifier}`)
  const goalId: string = goal.id

  // Parallel: goal area links + all linked entities via junction tables.
  // These five sources are independent (all keyed by goalId), so degrade with
  // allSettled — a single rejected junction read renders that section empty
  // instead of throwing and blanking the entire goal detail page.
  const [
    goalAreasResult,
    goalProjectsResult,
    goalTasksResult,
    goalNotesResult,
    goalResourcesResult,
  ] = await Promise.allSettled([
    supabase.from("goal_areas").select("area_id").eq("goal_id", goalId),
    supabase.from("goal_projects").select("project:projects(*)").eq("goal_id", goalId),
    supabase.from("goal_tasks").select("task:tasks(*)").eq("goal_id", goalId),
    supabase.from("goal_notes").select("note:notes(*)").eq("goal_id", goalId),
    supabase.from("goal_resources").select("resource:resources(*)").eq("goal_id", goalId),
  ])

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const goalAreaRows: any[] =
    goalAreasResult.status === "fulfilled" ? (goalAreasResult.value.data ?? []) : []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const goalProjectRows: any[] =
    goalProjectsResult.status === "fulfilled" ? (goalProjectsResult.value.data ?? []) : []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const goalTaskRows: any[] =
    goalTasksResult.status === "fulfilled" ? (goalTasksResult.value.data ?? []) : []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const goalNoteRows: any[] =
    goalNotesResult.status === "fulfilled" ? (goalNotesResult.value.data ?? []) : []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const goalResourceRows: any[] =
    goalResourcesResult.status === "fulfilled" ? (goalResourcesResult.value.data ?? []) : []

  // Hydrate goal with linked area IDs
  const goalAreaIds = goalAreaRows.map((r: { area_id: string }) => r.area_id)

  // Extract raw linked entities
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawProjects: any[] = goalProjectRows.map((r: any) => r.project).filter(Boolean)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawTasks: any[] = goalTaskRows.map((r: any) => r.task).filter(Boolean)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawNotes: any[] = goalNoteRows.map((r: any) => r.note).filter(Boolean)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawResources: any[] = goalResourceRows.map((r: any) => r.resource).filter(Boolean)

  // Hydrate goal with the same shape as goalService.list/getByIdentifier:
  // linkedAreaIds + recomputed progress + rollup counts. Mirrors
  // hydrateGoalRollupCounts + hydrateGoalProgress in goal.service.ts so the
  // goal detail page header (which reads goal.progress / goal.projectCount /
  // goal.taskCount / goal.noteCount / goal.resourceCount) renders the same
  // numbers as goal cards on every other surface.
  const goalProjectIds = new Set<string>(rawProjects.map((p) => p.id as string))

  const items = await loadProjectItems(supabase, [...goalProjectIds])
  const liveProgress = goalProgress(goal, items, rawProjects, rawTasks, rawNotes, rawResources)

  // Active rollup counts (mirrors hydrateGoalRollupCounts in goal.service.ts).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeProjectCount = rawProjects.filter((p: any) => !p.is_archived && p.status !== "completed").length
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeTaskCount = rawTasks.filter((t: any) => !t.is_archived && !t.is_completed).length
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeNoteCount = rawNotes.filter((n: any) => !n.is_archived && n.status !== "archive" && n.status !== "completed").length
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeResourceCount = rawResources.filter((r: any) => !r.is_archived && r.status !== "completed").length

  const hydratedGoal = {
    ...goal,
    progress: liveProgress,
    linkedAreaIds: dedupe([goal.area_id, ...goalAreaIds]),
    projectCount: activeProjectCount,
    taskCount: activeTaskCount,
    noteCount: activeNoteCount,
    resourceCount: activeResourceCount,
  }

  // Hydrate projects with linkedAreaIds (from project_areas) + ALL linkedGoalIds
  // (the full set of goals each project is linked to globally, NOT just the
  // current goal). This is required for the project card "goals" rollup on the
  // goal detail page to show the correct cross-goal correlation count.
  const projectIds = rawProjects.map((p) => p.id as string)
  const { data: allProjectGoalLinks } =
    projectIds.length > 0
      ? await supabase
          .from("goal_projects")
          .select("project_id, goal_id")
          .in("project_id", projectIds)
      : { data: [] }
  const goalsByProjectId = new Map<string, string[]>()
  for (const link of (allProjectGoalLinks ?? []) as Array<{
    project_id: string
    goal_id: string
  }>) {
    const list = goalsByProjectId.get(link.project_id) ?? []
    list.push(link.goal_id)
    goalsByProjectId.set(link.project_id, list)
  }
  const projectsWithLinkedGoals = rawProjects.map((p) => ({
    ...p,
    linkedGoalIds: goalsByProjectId.get(p.id) ?? [goalId],
  }))
  const projectsWithAreas = await hydrateProjectAreaIds(supabase, projectsWithLinkedGoals)
  const projects = await hydrateProjectRollupCounts(supabase, projectsWithAreas, items)

  // Hydrate notes + resources to the same shape as the client services so the
  // SSR first paint matches the forced client refetch (no bubbles popping in).
  const [notes, resources] = await Promise.all([
    hydrateGoalDetailNotes(supabase, rawNotes),
    hydrateGoalDetailResources(supabase, rawResources),
  ])

  // Tasks: attach linkedGoalIds + basic linkedAreaIds from area_id
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tasks = rawTasks.map((t: any) => ({
    ...t,
    linkedGoalIds: [goalId],
    linkedAreaIds: dedupe([t.area_id]),
  }))

  // Names for goals/tasks linked to notes/resources but not already known, plus
  // topic names for resource topic_ids — mirrors the extra-name resolution in
  // useGoalDetail so goal/task/topic bubbles render names on the first paint.
  const knownGoalIds = new Set<string>([goalId])
  const knownTaskIds = new Set<string>(rawTasks.map((t) => t.id as string))
  const extraGoalIdSet = new Set<string>()
  const extraTaskIdSet = new Set<string>()
  const topicIdSet = new Set<string>()
  for (const item of [...notes, ...resources]) {
    for (const id of (item.linkedGoalIds ?? []) as string[]) {
      if (!knownGoalIds.has(id)) extraGoalIdSet.add(id)
    }
    for (const id of (item.linkedTaskIds ?? []) as string[]) {
      if (!knownTaskIds.has(id)) extraTaskIdSet.add(id)
    }
  }
  for (const r of resources) {
    if (r.topic_id) topicIdSet.add(r.topic_id as string)
  }

  const [extraGoalNames, extraTaskNames, topicNames] = await Promise.all([
    extraGoalIdSet.size > 0
      ? supabase
          .from("goals")
          .select("id, name")
          .eq("user_id", userId)
          .in("id", [...extraGoalIdSet])
          .then(({ data }) => (data ?? []).map((g) => ({ id: g.id as string, name: g.name as string })))
      : Promise.resolve<{ id: string; name: string }[]>([]),
    extraTaskIdSet.size > 0
      ? supabase
          .from("tasks")
          .select("id, name")
          .eq("user_id", userId)
          .in("id", [...extraTaskIdSet])
          .then(({ data }) => (data ?? []).map((t) => ({ id: t.id as string, name: t.name as string })))
      : Promise.resolve<{ id: string; name: string }[]>([]),
    topicIdSet.size > 0
      ? supabase
          .from("topics")
          .select("id, name")
          .eq("user_id", userId)
          .in("id", [...topicIdSet])
          .then(({ data }) => (data ?? []).map((t) => ({ id: t.id as string, name: t.name as string })))
      : Promise.resolve<{ id: string; name: string }[]>([]),
  ])

  const NOTE_ACTIVE = new Set(["inbox", "to_review", "active"])
  const RESOURCE_ACTIVE = new Set(["inbox", "to_review", "active"])

  return {
    goal: hydratedGoal,
    projects,
    tasks,
    notes,
    resources,
    extraGoalNames,
    extraTaskNames,
    topicNames,
    rollups: {
      projectCount: projects.length,
      taskCount: tasks.length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      completedTaskCount: tasks.filter((t: any) => t.is_completed).length,
      noteCount: notes.length,
      resourceCount: resources.length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      activeProjectCount: projects.filter((p: any) => !p.is_archived && p.status !== "completed").length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      activeTaskCount: tasks.filter((t: any) => !t.is_archived && !t.is_completed).length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      activeNoteCount: notes.filter((n: any) => !n.is_archived && NOTE_ACTIVE.has(n.status)).length,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      activeResourceCount: resources.filter((r: any) => !r.is_archived && RESOURCE_ACTIVE.has(r.status)).length,
    },
  }
}
