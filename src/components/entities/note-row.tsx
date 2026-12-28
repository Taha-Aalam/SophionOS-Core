"use client";

import { Archive, ArchiveRestore, Map as LucideMap, Pin, Star } from "lucide-react";

import { BookTextIcon, CircleCheckIcon, FolderOpenIcon, RocketIcon } from "@/components/icons";
import Link from "next/link";
import { useI18n } from "@/components/providers/i18n-provider";

import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import type { Note } from "@/lib/types/domain.types";
import { cn } from "@/lib/utils";
import { encodeReturnTo } from "@/lib/utils/return-to";
import { STATUS_COLORS } from "@/lib/constants/entity-colors";

import { DeleteEntityPopover } from "./delete-entity-popover";

export interface NoteRowAreaInfo {
  name: string;
  icon?: string | null;
}

interface NoteRowProps {
  note: Note;
  returnTo?: string;
  returnToChain?: string;
  areas?: NoteRowAreaInfo[];
  goalNames?: string[];
  projectNames?: string[];
  taskNames?: string[];
  isSelected?: boolean;
  onPinToggle: (id: string, pin: boolean) => void;
  onFavoriteToggle: (id: string, favorite: boolean) => void;
  onSaveStatusChange?: (id: string, saved: boolean) => void;
  onArchive?: (id: string) => void;
  onRestore?: (id: string) => void;
  onDelete?: (id: string) => void;
}

export function NoteRow({
  note,
  returnTo,
  returnToChain,
  areas = [],
  goalNames = [],
  projectNames = [],
  taskNames = [],
  isSelected,
  onPinToggle,
  onFavoriteToggle,
  onSaveStatusChange,
  onArchive,
  onRestore,
  onDelete,
}: NoteRowProps) {
  const { t } = useI18n();
  const href = returnTo
    ? `/notes/${note.slug ?? note.id}?returnTo=${encodeReturnTo(returnTo)}${
        returnToChain ? `&chain=${returnToChain}` : ""
      }`
    : `/notes/${note.slug ?? note.id}`;

  return (
    <div
      className={cn(
        "group flex items-center gap-2 border-b border-border/40 px-2 sm:gap-3 sm:px-4 py-3 sm:py-3.5 transition-colors hover:bg-muted/30",
        isSelected && "bg-muted/50",
      )}
    >
      {/* Save checkbox */}
      {onSaveStatusChange && (
        <Checkbox
          aria-label={`${t("notes.tabs.completed")} · ${note.name}`}
          checked={note.status === "completed"}
          onCheckedChange={(checked) => onSaveStatusChange(note.id, checked === true)}
          className="size-6 shrink-0 after:-inset-2"
        />
      )}

      {/* Pin */}
      <div className="shrink-0">
        <button
          type="button"
          onClick={() => onPinToggle(note.id, !note.pin)}
          className={cn(
            "rounded p-1.5 transition-colors",
            note.pin
              ? "text-primary"
              : "text-muted-foreground hover:text-primary",
          )}
          aria-label={note.pin ? "Unpin" : "Pin"}
        >
          <Pin className={cn("size-3.5", note.pin && "fill-current")} />
        </button>
      </div>

      {/* Status + Type — left of name */}
      <div className="hidden shrink-0 items-center gap-1 md:flex">
        <Badge
          variant="outline"
          className={cn("text-2xs uppercase", STATUS_COLORS[note.status])}
        >
          {note.status === "completed" ? "Done" : note.status.replace("_", " ")}
        </Badge>
        <Badge variant="secondary" className="text-xs">
          {note.type}
        </Badge>
      </div>

      {/* Name + metadata */}
      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
        <span className="block text-base font-medium max-md:leading-tight wrap-anywhere md:truncate">
          <Link href={href} className="inline-block min-h-6 max-w-full truncate max-md:whitespace-normal underline decoration-muted-foreground/50 underline-offset-4 hover:text-primary focus-visible:outline-ring">{note.name}</Link>
        </span>

        {/* Metadata cluster — max 2 per category, +N overflow per category, smaller */}
        <div className="hidden flex-wrap items-center gap-1 md:flex">
        {(note.notebooks ?? []).slice(0, 2).map((nb) => (
          <Badge key={nb} variant="outline" className="gap-1 text-2xs leading-none font-normal">
            <BookTextIcon size={12} aria-hidden="true" />
            {nb}
          </Badge>
        ))}
        {(note.notebooks ?? []).length > 2 && (
          <Badge variant="secondary" className="text-2xs leading-none font-normal">
            +{(note.notebooks ?? []).length - 2}
          </Badge>
        )}
        {areas.slice(0, 2).map((area, i) => (
          <Badge key={i} variant="outline" className="gap-1 text-2xs leading-none font-normal">
            {area.icon ? (
              <span className="text-2xs leading-none">{area.icon}</span>
            ) : (
              <LucideMap className="size-2.5" />
            )}
            {area.name}
          </Badge>
        ))}
        {areas.length > 2 && (
          <Badge variant="secondary" className="text-2xs leading-none font-normal">
            +{areas.length - 2}
          </Badge>
        )}
        {goalNames.slice(0, 2).map((name) => (
          <Badge key={name} variant="outline" className="gap-1 text-2xs leading-none font-normal">
            <RocketIcon size={12} aria-hidden="true" />
            {name}
          </Badge>
        ))}
        {goalNames.length > 2 && (
          <Badge variant="secondary" className="text-2xs leading-none font-normal">
            +{goalNames.length - 2}
          </Badge>
        )}
        {projectNames.slice(0, 2).map((name) => (
          <Badge key={name} variant="outline" className="gap-1 text-2xs leading-none font-normal">
            <FolderOpenIcon size={12} aria-hidden="true" />
            {name}
          </Badge>
        ))}
        {projectNames.length > 2 && (
          <Badge variant="secondary" className="text-2xs leading-none font-normal">
            +{projectNames.length - 2}
          </Badge>
        )}
        {taskNames.slice(0, 2).map((name) => (
          <Badge key={name} variant="outline" className="gap-1 text-2xs leading-none font-normal">
            <CircleCheckIcon size={12} aria-hidden="true" />
            {name}
          </Badge>
        ))}
        {taskNames.length > 2 && (
          <Badge variant="secondary" className="text-2xs leading-none font-normal">
            +{taskNames.length - 2}
          </Badge>
        )}
        </div>
      </div>

      {/* Favorite */}
      <button
        type="button"
        onClick={() => {
          onFavoriteToggle(note.id, !note.favorite);
        }}
        className={cn(
          "shrink-0 rounded-md p-1.5 transition-colors",
          note.favorite
            ? "text-amber-500"
            : "text-muted-foreground hover:text-amber-400",
        )}
        aria-label={note.favorite ? "Unfavorite" : "Favorite"}
      >
        <Star className={cn("size-3.5", note.favorite && "fill-current")} />
      </button>

      {/* Archive / Restore + Delete */}
      {(onArchive || onRestore || onDelete) && (
        <div
          className="flex shrink-0 items-center gap-0.5"
        >
          {(onArchive || onRestore) && (
            <button
              type="button"
              onClick={() => {
                if (note.is_archived) onRestore?.(note.id);
                else onArchive?.(note.id);
              }}
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-red-500"
              aria-label={note.is_archived ? "Restore" : "Archive"}
            >
              {note.is_archived ? (
                <ArchiveRestore className="size-3.5" />
              ) : (
                <Archive className="size-3.5" />
              )}
            </button>
          )}
          {onDelete && (
            <DeleteEntityPopover
              variant="row"
              entityLabel="note"
              entityName={note.name}
              requireTypedConfirmation={false}
              onConfirm={() => onDelete(note.id)}
            />
          )}
        </div>
      )}
    </div>
  );
}
