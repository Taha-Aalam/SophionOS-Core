"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import React, { memo } from "react";
import Link from "next/link";
import { Archive, Pencil, RotateCcw } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Area } from "@/lib/types/domain.types";
import { normalizeAreaType } from "@/lib/utils/areas";
import { AREA_TYPE_COLORS, AREA_TYPE_FALLBACK } from "@/lib/constants/entity-colors";
import { ENTITY_ICONS } from "@/lib/constants/entity-icons";

import { DeleteEntityPopover } from "./delete-entity-popover";

interface AreaCardProps {
  area: Area;
  goalsCount?: number;
  projectsCount?: number;
  tasksCount?: number;
  notesCount?: number;
  resourcesCount?: number;
  duplicateIndex?: number;
  onEdit?: (area: Area) => void;
  onArchive?: (area: Area) => void;
  isArchiving?: boolean;
  onRestore?: (area: Area) => void;
  isRestoring?: boolean;
  onDelete?: (area: Area) => void;
  isDeleting?: boolean;
  /** When provided, appended as ?returnTo= to the area detail navigation. */
  returnTo?: string | null;
  /** When provided, appended as ?chain= to preserve the return-to chain. */
  returnToChain?: string | null;
}

const AreaCardComponent = ({
  area,
  goalsCount = 0,
  projectsCount = 0,
  tasksCount = 0,
  notesCount = 0,
  resourcesCount = 0,
  duplicateIndex,
  onEdit,
  onArchive,
  isArchiving = false,
  onRestore,
  isRestoring = false,
  onDelete,
  isDeleting = false,
  returnTo,
  returnToChain,
}: AreaCardProps) => {
  const { t } = useI18n();
  const isArchived = area.archive;

  const areaHref = (() => {
    const base = `/areas/${area.slug || area.id}`;
    if (returnTo) {
      const chain = returnToChain ? `&chain=${returnToChain}` : "";
      return `${base}?returnTo=${encodeURIComponent(returnTo)}${chain}`;
    }
    return base;
  })();
  const isInactive = area.inactive;
  const areaType = normalizeAreaType(area.type);

  return (
    <Card
      className={cn(
        "group",
        isArchived && "opacity-60 grayscale"
      )}
    >
      <CardHeader className="grid-cols-1 pb-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {area.icon ? (
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center text-lg shrink-0"
                style={{ backgroundColor: area.color ? `color-mix(in srgb, ${area.color} 20%, transparent)` : "var(--muted)" }}
              >
                {area.icon}
              </div>
            ) : (
              <div
                className="w-10 h-10 rounded-lg flex items-center justify-center text-lg shrink-0 font-bold"
                style={{ backgroundColor: area.color ? `color-mix(in srgb, ${area.color} 20%, transparent)` : "var(--muted)", color: area.color || "var(--foreground)" }}
              >
                {area.name.charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="font-heading text-base font-semibold truncate">
                {isArchived ? area.name : (
                  <Link href={areaHref} className="inline-block min-h-6 max-w-full truncate align-middle underline decoration-muted-foreground/50 underline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">{area.name}</Link>
                )}
                {duplicateIndex != null && duplicateIndex > 1 && (
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {t("areaCard.copy")} {duplicateIndex}
                  </span>
                )}
              </h3>
              <div className="flex flex-wrap items-center gap-1 mt-1">
                <Badge
                  variant="secondary"
                  className={cn("text-xs", AREA_TYPE_COLORS[areaType.toLowerCase()] ?? AREA_TYPE_FALLBACK)}
                >
                  {areaType}
                </Badge>
                {!isArchived && goalsCount === 0 && projectsCount === 0 && tasksCount === 0 && notesCount === 0 && resourcesCount === 0 && (
                  <Badge variant="outline" className="text-xs text-muted-foreground">
                    {t("areaCard.noActivity")}
                  </Badge>
                )}
                {isInactive && !isArchived && (goalsCount > 0 || projectsCount > 0 || tasksCount > 0 || notesCount > 0 || resourcesCount > 0) && (
                  <Badge variant="outline" className="text-xs text-muted-foreground">
                    {t("areaCard.paused")}
                  </Badge>
                )}
                {isArchived && (
                  <Badge variant="outline" className="text-xs">
                    <Archive className="size-3 mr-1" />
                    {t("areas.tabs.archived")}
                  </Badge>
                )}
              </div>
            </div>
          </div>

          {!isArchived && (
            <div className="flex items-center gap-1">
              {onEdit && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit(area);
                  }}
                  aria-label={t("areaCard.editArea")}
                >
                  <Pencil className="size-4" />
                </Button>
              )}
              {onArchive && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onArchive(area);
                  }}
                  disabled={isArchiving}
                  aria-label={t("areaCard.archiveArea")}
                >
                  <Archive className="size-4" />
                </Button>
              )}
            </div>
          )}

          {isArchived && (
            <div className="flex items-center gap-1">
              {onRestore && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRestore(area);
                  }}
                  disabled={isRestoring}
                  aria-label={t("areaCard.restoreArea")}
                >
                  <RotateCcw className="size-4" />
                </Button>
              )}
              {onDelete && (
                <span onClick={(e) => e.stopPropagation()}>
                  <DeleteEntityPopover
                    variant="row"
                    entityLabel="area"
                    entityName={area.name}
                    disabled={isDeleting}
                    onConfirm={() => onDelete(area)}
                  />
                </span>
              )}
            </div>
          )}
        </div>

        {area.description && (
          <p className="text-sm text-muted-foreground line-clamp-2 mt-2">
            {area.description}
          </p>
        )}
      </CardHeader>

      <CardContent>
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
          <div className="flex items-center gap-1" title={t("nav.goals")}>
            <ENTITY_ICONS.goal size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">{t("nav.goals")} </span><span>{goalsCount}</span>
          </div>
          <div className="flex items-center gap-1" title={t("nav.projects")}>
            <ENTITY_ICONS.project size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">{t("nav.projects")} </span><span>{projectsCount}</span>
          </div>
          <div className="flex items-center gap-1" title={t("nav.tasks")}>
            <ENTITY_ICONS.task size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">{t("nav.tasks")} </span><span>{tasksCount}</span>
          </div>
          <div className="flex items-center gap-1" title={t("nav.notes")}>
            <ENTITY_ICONS.note size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">{t("nav.notes")} </span><span>{notesCount}</span>
          </div>
          <div className="flex items-center gap-1" title={t("nav.resources")}>
            <ENTITY_ICONS.resource size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">{t("nav.resources")} </span><span>{resourcesCount}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

// Memoize the component to prevent unnecessary re-renders
export const AreaCard = memo(AreaCardComponent, (prevProps, nextProps) => {
  // Custom comparison function to determine if props are equal
  return (
    prevProps.area.id === nextProps.area.id &&
    prevProps.area.name === nextProps.area.name &&
    prevProps.area.description === nextProps.area.description &&
    prevProps.area.color === nextProps.area.color &&
    prevProps.area.icon === nextProps.area.icon &&
    prevProps.area.type === nextProps.area.type &&
    prevProps.area.archive === nextProps.area.archive &&
    prevProps.area.inactive === nextProps.area.inactive &&
    prevProps.goalsCount === nextProps.goalsCount &&
    prevProps.projectsCount === nextProps.projectsCount &&
    prevProps.tasksCount === nextProps.tasksCount &&
    prevProps.notesCount === nextProps.notesCount &&
    prevProps.resourcesCount === nextProps.resourcesCount &&
    prevProps.duplicateIndex === nextProps.duplicateIndex &&
    prevProps.isArchiving === nextProps.isArchiving &&
    prevProps.isRestoring === nextProps.isRestoring &&
    prevProps.isDeleting === nextProps.isDeleting &&
    prevProps.returnTo === nextProps.returnTo &&
    prevProps.returnToChain === nextProps.returnToChain
  );
});
