"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { useState } from "react";
import { ChevronRightIcon, Plus, Users } from "lucide-react";

import { ContactCard } from "@/components/entities/contact-card";
import { EmptyState } from "@/components/views/empty-state";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cardGrid } from "@/components/ui/layout";
import type { Contact } from "@/lib/types/domain.types";
import type { ContactCategorySection } from "@/lib/utils/contact-category-sections";

interface ContactsByCategoryViewProps {
  sections: ContactCategorySection[];
  onCreateInSection: (section: ContactCategorySection) => void;
  onEdit: (contact: Contact) => void;
  onDelete: (id: string) => void;
  onToggleFavorite: (id: string, favorite: boolean) => void;
  onArchive: (id: string, archive: boolean) => void;
}

function CollapsibleContactSection({
  section,
  onCreateInSection,
  onEdit,
  onDelete,
  onToggleFavorite,
  onArchive,
}: {
  section: ContactCategorySection;
  onCreateInSection: (section: ContactCategorySection) => void;
  onEdit: (contact: Contact) => void;
  onDelete: (id: string) => void;
  onToggleFavorite: (id: string, favorite: boolean) => void;
  onArchive: (id: string, archive: boolean) => void;
}) {
  const [isOpen, setIsOpen] = useState(true);

  return (
    <div className="mb-6">
      <div className="group mb-3 flex w-full items-center gap-2">
        <h3 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={isOpen}
            onClick={() => setIsOpen((open) => !open)}
            className="group/disclosure flex cursor-pointer items-center gap-2 text-start w-full"
          >
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground group-aria-expanded/disclosure:rotate-90 rtl:group-aria-expanded/disclosure:-rotate-90" />
            <span className="font-semibold">{section.label}</span>{" "}
            <Badge variant="secondary">{section.contacts.length}</Badge>
          </button>
        </h3>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="ml-auto opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => onCreateInSection(section)}
          title={section.createLabel}
        >
          <Plus className="size-4" />
        </Button>
      </div>

      {isOpen && (
        <div className={cardGrid}>
          {section.contacts.map((contact) => (
            <ContactCard
              key={contact.id}
              contact={contact}
              onEdit={onEdit}
              onDelete={onDelete}
              onToggleFavorite={onToggleFavorite}
              onArchive={onArchive}
            />
          ))}
          <button
            type="button"
            onClick={() => onCreateInSection(section)}
            className="flex h-full min-h-48 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border text-muted-foreground transition-colors hover:border-primary/50 hover:bg-muted/50 hover:text-foreground"
          >
            <Plus className="size-8" />
            <span className="text-sm font-medium">{section.createLabel}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function ContactsByCategoryView(props: ContactsByCategoryViewProps) {
  const { t } = useI18n();
  if (props.sections.length === 0) {
    return <EmptyState icon={Users} title={t("contactsByCategoryView.noContacts")} description={t("contactsByCategoryView.addContactsToSeeThemOrganizedByCategory")} />;
  }

  return (
    <div>
      {props.sections.map((section) => (
        <CollapsibleContactSection
          key={section.id}
          section={section}
          onCreateInSection={props.onCreateInSection}
          onEdit={props.onEdit}
          onDelete={props.onDelete}
          onToggleFavorite={props.onToggleFavorite}
          onArchive={props.onArchive}
        />
      ))}
    </div>
  );
}
