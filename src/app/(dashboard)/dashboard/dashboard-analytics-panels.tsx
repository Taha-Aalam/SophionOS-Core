"use client";

import { memo, useMemo, type ReactNode } from "react";
import {
  ActivityHeatmap,
  ContextNetworkMini,
  ExecutionLoadPanel,
  GoalMomentumPanel,
  KpiStrip,
  KnowledgePipeline,
  RelationshipRiskPanel,
  WorkHealthPanel,
} from "@/components/dashboard/analytics";
import { buildDashboardAnalytics } from "@/lib/analytics/dashboard-analytics";
import type {
  Area,
  Contact,
  Goal,
  Note,
  Project,
  Resource,
  Task,
  Topic,
} from "@/lib/types/domain.types";

import { Skeleton } from "@/components/ui/skeleton";

export interface DashboardAnalyticsPanelsProps {
  failed?: string[];
  areas?: Area[];
  goals?: Goal[];
  projects?: Project[];
  tasks?: Task[];
  notes?: Note[];
  resources?: Resource[];
  topics?: Topic[];
  contacts?: Contact[];
}

function DashboardAnalyticsPanelsImpl(props: DashboardAnalyticsPanelsProps) {
  const { areas, goals, projects, tasks, notes, resources, topics, contacts } = props;
  function panel(keys: (Exclude<keyof DashboardAnalyticsPanelsProps, "failed">)[], content: ReactNode) {
    if (keys.some((key) => props.failed?.includes(key))) return null;
    if (keys.some((key) => !props[key])) return <Skeleton className="min-h-28 w-full" />;
    return content;
  }

  const analytics = useMemo(
    () =>
      buildDashboardAnalytics({
        areas: areas ?? [],
        goals: goals ?? [],
        projects: projects ?? [],
        tasks: tasks ?? [],
        notes: notes ?? [],
        resources: resources ?? [],
        topics: topics ?? [],
        contacts: contacts ?? [],
      }),
    [areas, goals, projects, tasks, notes, resources, topics, contacts],
  );

  return (
    <div className="cockpit-stagger flex flex-col gap-4">
      {panel(["tasks", "goals"], <KpiStrip kpis={analytics.kpis} />)}

      {/* Primary: execution + momentum */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {panel(["tasks"], <ExecutionLoadPanel load={analytics.executionLoad} />)}
        {panel(["goals"], <GoalMomentumPanel momentum={analytics.goalMomentum} />)}
      </div>

      {/* Activity map leads; work health sits beside it — equal row height */}
      <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-5">
        <div className="h-full min-h-0 xl:col-span-3">
          {panel(["tasks", "notes", "resources"], <ActivityHeatmap heatmap={analytics.heatmap} />)}
        </div>
        <div className="h-full min-h-0 xl:col-span-2">
          {panel(["tasks", "projects", "goals", "areas"], <WorkHealthPanel health={analytics.workHealth} />)}
        </div>
      </div>

      {/* Secondary: knowledge + context */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {panel(["notes", "resources", "topics"], <KnowledgePipeline pipeline={analytics.knowledgePipeline} />)}
        {panel(["tasks", "areas", "goals", "projects"], <ContextNetworkMini network={analytics.contextNetwork} />)}
      </div>

      {panel(["contacts", "projects"], <RelationshipRiskPanel risk={analytics.relationshipRisk} />)}
    </div>
  );
}

/** Skip re-renders when parent dialogs/mutations re-render without entity changes. */
export const DashboardAnalyticsPanels = memo(DashboardAnalyticsPanelsImpl);
