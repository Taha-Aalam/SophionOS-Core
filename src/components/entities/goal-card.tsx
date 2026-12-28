"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import React from 'react';
import { Archive, Calendar, RotateCcw } from 'lucide-react';

import { RocketIcon } from "@/components/icons";
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Goal } from '@/lib/types/domain.types';
import { PRIORITY_COLORS } from '@/lib/constants/entity-colors';
import { ENTITY_ICONS } from '@/lib/constants/entity-icons';
import { formatDate } from '@/lib/format';
import ProgressRing from '@/components/charts/progress-ring';

import { useClickableProps } from '@/components/ui/clickable';

import { DeleteEntityPopover } from './delete-entity-popover';

export interface GoalCardRollups {
  projectCount: number;
  taskCount: number;
  noteCount: number;
  resourceCount: number;
}

interface GoalCardProps {
  goal: Goal;
  areaName?: string;
  /**
   * When provided, renders chips for each linked area name (up to 2, with a
   * `+N` overflow chip). Falls back to `areaName` for backwards compatibility.
   */
  areaNames?: string[];
  areaIcons?: (string | null)[];
  onIntent?: () => void;
  onEdit?: (goal: Goal) => void;
  onRestore?: (goal: Goal) => void;
  onArchive?: (goal: Goal) => void;
  onDelete?: (goal: Goal) => void;
  isDeleting?: boolean;
  duplicateIndex?: number;
  rollups?: GoalCardRollups;
}

const TERM_LABELS: Record<string, string> = {
  short: 'Short Term',
  mid: 'Mid Term',
  long: 'Long Term',
};

const TERM_COLORS: Record<string, string> = {
  short: 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300',
  mid: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300',
  long: 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300',
};

const BADGE_CLS = 'h-5 text-2xs leading-none px-1.5 py-0 items-center';

function parseGoalDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function calculateDueState(targetDate: string | null): { text: string; isOverdue: boolean } {
  if (!targetDate) {
    return { text: 'No due date', isOverdue: false };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const dueDate = parseGoalDate(targetDate);
  const dayDiff = Math.ceil((dueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  const formattedDate = formatDate(dueDate);

  if (dayDiff < 0) {
    return { text: `Overdue • ${formattedDate}`, isOverdue: true };
  }

  if (dayDiff === 0) {
    return { text: `Due today • ${formattedDate}`, isOverdue: false };
  }

  const remainingLabel = dayDiff === 1 ? '1 day left' : `${dayDiff}d left`;
  return {
    text: `Due ${formattedDate} • ${remainingLabel}`,
    isOverdue: false,
  };
}

export function GoalCard({ goal, areaName, areaNames, areaIcons, onIntent, onEdit, onRestore, onArchive, onDelete, isDeleting, duplicateIndex, rollups }: GoalCardProps) {
  const { t } = useI18n();
  const dueState = calculateDueState(goal.target_date);
  const resolvedAreaNames = (() => {
    if (areaNames && areaNames.length > 0) {
      return areaNames.map((n) => n.trim()).filter(Boolean);
    }
    const fallback = areaName?.trim();
    return fallback ? [fallback] : ['Unassigned'];
  })();
  const handleActivate = () => onEdit?.(goal);
  const clickableProps = useClickableProps(handleActivate, onIntent);

  const showDuplicateBadge = duplicateIndex != null && duplicateIndex > 1;

  return (
    <Card
      className={cn(
        "group relative overflow-hidden",
        goal.is_archived && "opacity-60 grayscale"
      )}
    >
      <CardContent className="p-[var(--card-padding-sm)] sm:p-[var(--card-padding)]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <RocketIcon size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <h3 className="font-heading text-base font-semibold truncate">
                {onEdit ? (
                  <button type="button" {...clickableProps} className="inline-block min-h-6 max-w-full truncate align-middle underline decoration-muted-foreground/50 underline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" onClick={handleActivate}>{goal.name}</button>
                ) : goal.name}
              </h3>
              {showDuplicateBadge && (
                <Badge variant="outline" className="text-2xs px-1.5 py-0 bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800">
                  {t("goalCard.copy")} {duplicateIndex}
                </Badge>
              )}
              {rollups && rollups.projectCount === 0 && rollups.taskCount === 0 && rollups.noteCount === 0 && rollups.resourceCount === 0 && !goal.is_archived && (
                <Badge variant="outline" className="text-2xs px-1.5 py-0">
                  {t("goalCard.noActivity")}
                </Badge>
              )}
              {goal.is_inactive && rollups && (rollups.projectCount > 0 || rollups.taskCount > 0 || rollups.noteCount > 0 || rollups.resourceCount > 0) && !goal.is_archived && (
                <Badge variant="outline" className="text-2xs px-1.5 py-0">
                  {t("goalCard.paused")}
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-2">
              {resolvedAreaNames.slice(0, 2).map((name, index) => (
                <Badge
                  key={`${name}-${index}`}
                  variant="outline"
                  className={BADGE_CLS}
                >
                  {areaIcons?.[index] ? `${areaIcons[index]} ` : ''}{name}
                </Badge>
              ))}
              {resolvedAreaNames.length > 2 && (
                <Badge variant="outline" className={BADGE_CLS}>
                  +{resolvedAreaNames.length - 2}
                </Badge>
              )}
              <Badge
                variant="outline"
                className={cn(BADGE_CLS, TERM_COLORS[goal.term] || TERM_COLORS.short)}
              >
                {TERM_LABELS[goal.term] || goal.term}
              </Badge>
              <Badge
                variant="outline"
                className={cn(BADGE_CLS, 'capitalize', PRIORITY_COLORS[goal.priority] || PRIORITY_COLORS.medium)}
              >
                {goal.priority}
              </Badge>
            </div>

            {goal.description && (
              <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
                {goal.description}
              </p>
            )}
          </div>

          <ProgressRing
            percentage={goal.progress}
            size={48}
            strokeWidth={4}
            className="shrink-0"
          />
        </div>

        {rollups && (
          <div className="mt-3 flex items-center gap-4 text-sm text-muted-foreground">
            <span className="flex items-center gap-1 whitespace-nowrap" title={t("nav.projects")}>
              <ENTITY_ICONS.project size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="sr-only">{t("nav.projects")} </span><span>{rollups.projectCount}</span>
            </span>
            <span className="flex items-center gap-1 whitespace-nowrap" title={t("nav.tasks")}>
              <ENTITY_ICONS.task size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="sr-only">{t("nav.tasks")} </span><span>{rollups.taskCount}</span>
            </span>
            <span className="flex items-center gap-1 whitespace-nowrap" title={t("nav.notes")}>
              <ENTITY_ICONS.note size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="sr-only">{t("nav.notes")} </span><span>{rollups.noteCount}</span>
            </span>
            <span className="flex items-center gap-1 whitespace-nowrap" title={t("nav.resources")}>
              <ENTITY_ICONS.resource size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="sr-only">{t("nav.resources")} </span><span>{rollups.resourceCount}</span>
            </span>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between text-2xs text-muted-foreground">
          <div className="flex items-center gap-1">
            <Calendar className="size-3" />
            <span className={cn(dueState.isOverdue && "text-destructive font-medium")}>
              {dueState.text}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {goal.is_completed && (
              <Badge className="bg-green-500/10 text-green-600 hover:bg-green-500/20 border-none">
                {t("tasks.tabs.completed")}
              </Badge>
            )}
            {goal.is_archived ? (
              <>
                <Badge variant="outline">
                  {t("areas.tabs.archived")}
                </Badge>
                {onRestore && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={t("goalCard.restoreGoal")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRestore(goal);
                    }}
                  >
                    <RotateCcw className="size-3" />
                  </Button>
                )}
                {onDelete && (
                  <span onClick={(e) => e.stopPropagation()}>
                    <DeleteEntityPopover
                      variant="row"
                      entityLabel="goal"
                      entityName={goal.name}
                      disabled={isDeleting}
                      onConfirm={() => onDelete(goal)}
                    />
                  </span>
                )}
              </>
            ) : (
              <>
                {onArchive && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-6"
                    aria-label={t("goalCard.archiveGoal")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onArchive(goal);
                    }}
                  >
                    <Archive className="size-3" />
                  </Button>
                )}
                {onDelete && (
                  <span onClick={(e) => e.stopPropagation()}>
                    <DeleteEntityPopover
                      variant="row"
                      entityLabel="goal"
                      entityName={goal.name}
                      disabled={isDeleting}
                      onConfirm={() => onDelete(goal)}
                    />
                  </span>
                )}
              </>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
