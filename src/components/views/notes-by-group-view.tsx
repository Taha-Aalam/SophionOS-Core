"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import React, { useState } from "react";
import { ChevronRightIcon, NotebookPen, Plus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/views/empty-state";
import type { Note } from "@/lib/types/domain.types";

export interface NoteGroup {
  groupId: string;
  groupName: string;
  notes: Note[];
}

interface NotesByGroupViewProps {
  groups: NoteGroup[];
  renderNote: (note: Note) => React.ReactNode;
  onNewNote?: (groupId: string) => void;
  emptyMessage?: string;
}

function CollapsibleNoteGroup({
  group,
  renderNote,
  onNewNote,
  defaultOpen = true,
}: {
  group: NoteGroup;
  renderNote: (note: Note) => React.ReactNode;
  onNewNote?: (groupId: string) => void;
  defaultOpen?: boolean;
}) {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div className="mb-6">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        className="group/disclosure flex cursor-pointer items-center gap-2 text-start w-full px-1 py-2"
      >
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-aria-expanded/disclosure:rotate-90 rtl:group-aria-expanded/disclosure:-rotate-90" />
        <Badge variant="outline" className="text-xs font-medium">
          {group.groupName}
        </Badge>
        <span className="text-sm text-muted-foreground">
          {group.notes.length} {group.notes.length === 1 ? "note" : "notes"}
        </span>
      </button>

      {isOpen && (
        <div className="rounded-lg border divide-y">
          {group.notes.map((note) => (
            <React.Fragment key={note.id}>{renderNote(note)}</React.Fragment>
          ))}
          {onNewNote && group.groupId !== "unassigned" && (
            <button
              onClick={(e) => { e.stopPropagation(); onNewNote(group.groupId); }}
              className="flex w-full items-center gap-2 px-4 py-3 text-sm text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              <Plus className="size-4" />
              {t("notesByGroupView.newNote")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function NotesByGroupView({
  groups,
  renderNote,
  onNewNote,
  emptyMessage,
}: NotesByGroupViewProps) {
  const { t } = useI18n();
  const emptyMessageText = emptyMessage ?? t("notesByGroupView.noNotesInThisView");
  if (groups.length === 0 || groups.every((g) => g.notes.length === 0)) {
    return (
      <EmptyState
        icon={NotebookPen}
        title={t("notesByGroupView.noNotesHere")}
        description={emptyMessageText}
      />
    );
  }

  const sorted = [
    ...groups.filter((g) => g.groupId !== "unassigned"),
    ...groups.filter((g) => g.groupId === "unassigned"),
  ];

  return (
    <div className="px-6 py-4">
      {sorted.map((group) => (
        <CollapsibleNoteGroup
          key={group.groupId}
          group={group}
          renderNote={renderNote}
          onNewNote={onNewNote}
          defaultOpen={group.groupId !== "unassigned"}
        />
      ))}
    </div>
  );
}
