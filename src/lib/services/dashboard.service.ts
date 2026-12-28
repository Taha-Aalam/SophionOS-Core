import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "../supabase/client";
import { serverFetchDashboardToday, serverFetchRecentActivity } from "../queries/dashboard.queries";
import { buildDashboardAnalytics } from "../analytics/dashboard-analytics";
import type { DashboardAnalytics } from "../analytics/dashboard-analytics";
import { serverFetchAreas } from "../queries/areas.queries";
import { serverFetchGoals } from "../queries/goals.queries";
import { serverFetchProjects } from "../queries/projects.queries";
import { serverFetchTasks } from "../queries/tasks.queries";
import { serverFetchNotes } from "../queries/notes.queries";
import { serverFetchResources } from "../queries/resources.queries";
import { serverFetchTopics } from "../queries/topics.queries";
import { serverFetchContacts } from "../queries/contacts.queries";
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

    // Same entity fetch set as the dashboard page prefetch. allSettled so a
    // single failing source degrades to empty arrays instead of failing the
    // whole analytics payload.
    const [areas, goals, projects, tasks, notes, resources, topics, contacts] =
      await Promise.allSettled([
        serverFetchAreas(supabase, userId),
        serverFetchGoals(supabase, userId, { status: "all" }),
        serverFetchProjects(supabase, userId, { status: "all" }),
        serverFetchTasks(supabase, userId),
        serverFetchNotes(supabase, userId, { includeArchived: true }),
        serverFetchResources(supabase, userId),
        serverFetchTopics(supabase, userId),
        serverFetchContacts(supabase, userId),
      ]);

    return buildDashboardAnalytics({
      timeZone,
      areas: areas.status === "fulfilled" ? (areas.value as never) : [],
      goals: goals.status === "fulfilled" ? (goals.value as never) : [],
      projects: projects.status === "fulfilled" ? (projects.value as never) : [],
      tasks: tasks.status === "fulfilled" ? (tasks.value as never) : [],
      notes: notes.status === "fulfilled" ? (notes.value as never) : [],
      resources: resources.status === "fulfilled" ? (resources.value as never) : [],
      topics: topics.status === "fulfilled" ? (topics.value as never) : [],
      contacts: contacts.status === "fulfilled" ? (contacts.value as never) : [],
    });
  },
};
