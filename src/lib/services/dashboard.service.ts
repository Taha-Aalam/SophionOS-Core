import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "../supabase/client";
import { serverFetchDashboardToday, serverFetchRecentActivity } from "../queries/dashboard.queries";
import { buildDashboardAnalytics } from "../analytics/dashboard-analytics";
import type { DashboardAnalytics } from "../analytics/dashboard-analytics";
import { serverFetchGoals } from "../queries/goals.queries";
import { serverFetchLinkedProjects } from "../queries/projects.queries";
import { serverFetchTasks } from "../queries/tasks.queries";
import { LIST_SAFETY_CAP } from "../utils/constants";
import { userSettingsService } from "./user-settings.service";

type ServiceOptions = { supabase?: SupabaseClient };

// ─── Activity feed item ────────────────────────────────────────────────────

export type ActivityEntityType = "task" | "goal" | "project" | "area";

export interface ActivityItem {
  id: string;
  entityType: ActivityEntityType;
  entityId: string;
  title: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Dashboard data contract ───────────────────────────────────────────────

export interface TodayStats {
  completedThisWeek: number;
  activeGoalsCount: number;
  overdueCount: number;
}

export interface TodayData {
  greeting: string;
  tasksTodayCount: number;
  todayTasks: Array<{
    id: string;
    title: string;
    description: string | null;
    dueDate: string | null;
    priority: string;
    status: string;
    isOverdue: boolean;
    projectId: string | null;
    projectName: string | null;
    areaId: string | null;
    areaName: string | null;
  }>;
  activeGoals: Array<{
    id: string;
    title: string;
    description: string | null;
    progress: number;
    targetDate: string | null;
    areaName: string | null;
  }>;
  stats: TodayStats;
  recentActivity: ActivityItem[];
}

// ─── Main service ──────────────────────────────────────────────────────────

export const DASHBOARD_QUERY_KEY = "dashboard";

export const dashboardService = {
  /**
   * Returns all dashboard data for a user's home view.
   */
  async getToday(userId: string, options?: ServiceOptions): Promise<TodayData> {
    return serverFetchDashboardToday(options?.supabase ?? createClient(), userId);
  },

  async getRecentActivity(userId: string, options?: ServiceOptions): Promise<ActivityItem[]> {
    return serverFetchRecentActivity(options?.supabase ?? createClient(), userId);
  },

  /**
   * Returns the full dashboard analytics payload (KPIs + graph panels) —
   * the same computed from the dashboard page's entity sets: kpis,
   * executionLoad, workHealth, knowledgePipeline, goalMomentum,
   * relationshipRisk, heatmap (year activity graph), contextNetwork.
   */
  async getAnalytics(
    userId: string,
    options?: ServiceOptions,
  ): Promise<DashboardAnalytics> {
    const supabase = options?.supabase ?? createClient();

    // Resolve the user's timezone so "today" KPIs, capturedToday, and the
    // heatmap align to their calendar date — not server UTC.
    const prefs = await userSettingsService
      .getPreferences(userId, { supabase })
      .catch(() => null);
    const timeZone = prefs?.timezone;

    // The API returns aggregates only. Keep list ordering and archive filters
    // aligned with the dashboard, without hydrating unused content or links.
    const knowledgeFields = "status, is_archived, topic_id, created_at";
    const [areas, goals, projects, tasks, notes, resources, topics, contacts] =
      await Promise.allSettled([
        supabase.from("areas").select("id, name, archive").eq("user_id", userId)
          .order("created_at", { ascending: false }),
        serverFetchGoals(supabase, userId, { status: "all" }),
        serverFetchLinkedProjects(supabase, userId, { status: "all" }),
        serverFetchTasks(supabase, userId),
        supabase.from("notes").select(knowledgeFields).eq("user_id", userId)
          .order("updated_at", { ascending: false }),
        supabase.from("resources").select(knowledgeFields).eq("user_id", userId)
          .eq("is_archived", false).order("created_at", { ascending: false }),
        supabase.from("topics").select("id, name").eq("user_id", userId)
          .eq("is_archived", false).order("name").limit(LIST_SAFETY_CAP),
        supabase.from("contacts")
          .select("id, name, archive, follow_up_interval_days, last_interaction_at, created_at, contact_projects(project_id)")
          .eq("user_id", userId).eq("archive", false).order("created_at", { ascending: false }),
      ]);

    return buildDashboardAnalytics({
      timeZone,
      areas: areas.status === "fulfilled" ? areas.value.data ?? [] : [],
      goals: goals.status === "fulfilled" ? (goals.value as never) : [],
      projects: projects.status === "fulfilled" ? (projects.value as never) : [],
      tasks: tasks.status === "fulfilled" ? (tasks.value as never) : [],
      notes: notes.status === "fulfilled" ? notes.value.data ?? [] : [],
      resources: resources.status === "fulfilled" ? resources.value.data ?? [] : [],
      topics: topics.status === "fulfilled" ? topics.value.data ?? [] : [],
      contacts: contacts.status === "fulfilled" ? (contacts.value.data ?? []).map(contact => ({
        ...contact,
        linkedProjectIds: (contact.contact_projects ?? []).map((link: { project_id: string }) => link.project_id),
      })) : [],
    });
  },
};
