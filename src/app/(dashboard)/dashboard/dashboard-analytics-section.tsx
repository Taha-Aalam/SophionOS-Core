"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { DashboardAnalyticsPanels } from "./dashboard-analytics-panels";
import type { DashboardAnalyticsPanelsProps } from "./dashboard-analytics-panels";

export function DashboardAnalyticsSection(props: DashboardAnalyticsPanelsProps) {
  const { t } = useI18n();
  return (
    <section className="min-w-0" aria-label={t("dashboardAnalyticsSection.dashboardAnalytics")}>
      <DashboardAnalyticsPanels {...props} />
    </section>
  );
}
