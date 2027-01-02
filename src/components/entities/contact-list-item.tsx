"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import { Mail, Phone, Star, User2 } from "lucide-react";

import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useClickableProps } from "@/components/ui/clickable";
import { cn } from "@/lib/utils";
import type { Contact } from "@/lib/types/domain.types";
import { contactService } from "@/lib/services/contact.service";
import { relativeTime } from "@/lib/utils/dates";
import { CONTACT_GROUP_COLORS } from "@/lib/constants/entity-colors";

import { DeleteEntityPopover } from "./delete-entity-popover";

interface ContactListItemProps {
  contact: Contact;
  onEdit?: (contact: Contact) => void;
  onDelete?: (id: string) => void;
  onLogInteraction?: (id: string) => void;
  onToggleFavorite?: (id: string, favorite: boolean) => void;
}

export function ContactListItem({
  contact,
  onEdit,
  onDelete,
  onLogInteraction,
  onToggleFavorite,
}: ContactListItemProps) {
  const { t } = useI18n();
  const router = useRouter();
  const status = contactService.computeFollowUpStatus(
    contact.last_interaction_at,
    contact.follow_up_interval_days,
  );
  const groupColor = contact.group ? CONTACT_GROUP_COLORS[contact.group] : "";

  const href = `/contacts/${contact.slug ?? contact.id}`;
  const clickable = useClickableProps(() => router.push(href), () => router.prefetch(href));

  return (
    <div
      {...clickable}
      onClick={(event) => {
        if (!(event.target as Element).closest("a,button")) router.push(href);
      }}
      className="flex items-start justify-between gap-3 rounded-lg border p-4 transition-colors hover:bg-muted/30 cursor-pointer"
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="mt-0.5 shrink-0">
          <User2 className="size-5 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium truncate">{contact.name}</span>
            {contact.favorite && (
              <Star className="size-3 shrink-0 fill-yellow-400 text-yellow-400" />
            )}
            {contact.group && (
              <Badge variant="secondary" className={cn("text-2xs", groupColor)}>
                {contact.group}
              </Badge>
            )}
          </div>
          {(contact.role || contact.organization) && (
            <p className="mt-0.5 text-sm text-muted-foreground truncate">
              {[contact.role, contact.organization].filter(Boolean).join(" · ")}
            </p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {contact.phone && (
              <a href={`tel:${contact.phone}`} className="hover:text-foreground">
                <Phone className="size-3 inline mr-1" />
                {contact.phone}
              </a>
            )}
            {contact.email && (
              <a href={`mailto:${contact.email}`} className="hover:text-foreground">
                <Mail className="size-3 inline mr-1" />
                {contact.email}
              </a>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <Badge
              variant={status === t("contactListItem.onTrack") ? "outline" : "destructive"}
              className="text-2xs"
            >
              {status === t("contactListItem.onTrack2") ? t("contactListItem.onTrack3") : t("contactListItem.followUp")}
            </Badge>
            {contact.last_interaction_at ? (
              <span className="text-xs text-muted-foreground">
                {relativeTime(contact.last_interaction_at)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onLogInteraction?.(contact.id)}
          aria-label={t("contactListItem.logInteraction")}
          className="text-xs"
        >
          {t("contactListItem.log")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onToggleFavorite?.(contact.id, !contact.favorite)}
          aria-label={contact.favorite ? t("contactListItem.removeFromFavorites") : t("contactListItem.addToFavorites")}
        >
          <Star className={cn("size-3.5", contact.favorite && "fill-yellow-400 text-yellow-400")} />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onEdit?.(contact)}
          aria-label={t("contactListItem.editContact")}
        >
          {t("action.edit")}
        </Button>
        <DeleteEntityPopover
          variant="row"
          entityLabel="contact"
          entityName={contact.name}
          requireTypedConfirmation={false}
          onConfirm={() => onDelete?.(contact.id)}
        />
      </div>
    </div>
  );
}