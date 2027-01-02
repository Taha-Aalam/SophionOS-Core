"use client";

import { Bell, BellDot, ChevronRight, Copy } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { useAuth } from "@/components/providers/auth-provider";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useNotifications } from "@/lib/hooks/use-notifications";

export function NotificationBell() {
  const { user, isSigningOut } = useAuth();
  return user && !isSigningOut ? <Inbox key={user.id} userId={user.id} /> : null;
}

function Inbox({ userId }: { userId: string }) {
  const { t, formatDate } = useI18n();
  const { inbox, update } = useNotifications(userId);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialogHeading = useRef<HTMLHeadingElement>(null);
  const [view, setView] = useState<"closed" | "list" | {
    id: string;
    copy: "idle" | "pending" | "copied" | "failed";
  }>("closed");
  const detail = typeof view === "object" ? view : null;
  const unread = inbox.data?.some(item => !item.read_at);
  const Icon = unread ? BellDot : Bell;
  const current = inbox.data?.find(item => item.id === detail?.id);
  const command = current?.session_kind === "consultation" ? "/sophion-consult" : "/sophion-interview";

  const title = ({ kind, session_kind }: NonNullable<typeof current>) => {
    if (kind === "interview_suggest") return t("bell.suggest");
    if (kind === "consultation_ready") return t("bell.ready");
    return session_kind === "consultation" ? t("bell.resumeConsultation") : t("bell.resumeInterview");
  };
  const verb = current?.kind === "interview_resume_reminder" ? "resume" : "start";
  const reports = (
    <Link href="/interviews" className="w-fit rounded text-sm font-medium text-primary hover:underline"
      onClick={() => setView("closed")}>
      {t("bell.reports")}
    </Link>
  );
  const status = inbox.isFetching || inbox.isPending ? <p role="status">{t("common.loading")}</p>
    : inbox.isError ? (
      <div role="alert" className="space-y-2">
        <p>{t("bell.failed")}</p>
        <Button variant="outline" onClick={() => void inbox.refetch()}>{t("action.retry")}</Button>
      </div>
    ) : null;

  return (
    <>
      <Popover open={view === "list"} onOpenChange={value => {
        setView(previous => value ? "list" : previous === "list" ? "closed" : previous);
        if (value) void inbox.refetch();
      }}>
        <PopoverTrigger ref={trigger} render={<Button variant="ghost" size="icon" />}
          aria-label={unread ? t("bell.unreadLabel") : t("settings.notifications.title")}>
          <Icon aria-hidden className="size-5" />
        </PopoverTrigger>
        <PopoverContent initialFocus={heading} align="end" className="max-h-[75dvh] w-80 max-w-[calc(100vw-1rem)] gap-3 overflow-y-auto p-4">
          <PopoverTitle ref={heading} tabIndex={-1} className="outline-none">{t("settings.notifications.title")}</PopoverTitle>
          {status ?? (inbox.data?.length ? (
            <ul className="divide-y">
              {inbox.data.map(item => (
                <li key={item.id} className="space-y-2 border-t pt-3">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {!item.read_at && <span className="font-semibold text-primary">{t("bell.unread")}</span>}
                    <time dateTime={item.created_at}>{formatDate(item.created_at)}</time>
                  </div>
                  <button className="flex min-h-10 w-full items-center justify-between gap-2 rounded text-start font-medium hover:underline" onClick={() => {
                    setView({ id: item.id, copy: "idle" });
                    void inbox.refetch();
                  }}>
                    {title(item)}<ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
                  </button>
                  <div className="flex gap-2">
                    {!item.read_at && (
                      <Button size="sm" variant="outline" disabled={update.isPending}
                        onClick={() => update.mutate({ id: item.id, action: "read" })}>{t("bell.read")}</Button>
                    )}
                    <Button size="sm" variant="ghost" disabled={update.isPending}
                      onClick={() => update.mutate({ id: item.id, action: "dismiss" })}>{t("bell.dismiss")}</Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">{t("bell.empty")}</p>)}
          {update.isError && <p role="alert">{t("bell.updateFailed")}</p>}
          <div className="border-t pt-3">{reports}</div>
        </PopoverContent>
      </Popover>
      <Dialog open={!!detail} onOpenChange={value => { if (!value) setView("closed"); }}>
        <DialogContent initialFocus={dialogHeading} finalFocus={trigger} className="max-h-[90dvh] overflow-y-auto">
          <DialogTitle ref={dialogHeading} tabIndex={-1} className="pe-6 outline-none">
            {current && !status ? title(current) : t("settings.notifications.title")}
          </DialogTitle>
          {status ?? (current && detail ? (
            <>
              <DialogDescription>{t("bell.instructions")}</DialogDescription>
              <code className="select-all rounded-md bg-muted p-3">{command}</code>
              <Button variant="outline" disabled={detail.copy === "pending"} onClick={async () => {
                const pending = { id: detail.id, copy: "pending" } as const;
                setView(pending);
                try {
                  await navigator.clipboard.writeText(command);
                  setView(active => active === pending ? { ...pending, copy: "copied" } : active);
                } catch {
                  setView(active => active === pending ? { ...pending, copy: "failed" } : active);
                }
              }}><Copy aria-hidden />{t("bell.copy")}</Button>
              {(detail.copy === "copied" || detail.copy === "failed") && <p role="status">{detail.copy === "copied" ? t("bell.copied") : t("apiKeyCreateDialog.couldNotCopySelectAndCopyManually")}</p>}
              <p className="select-text">{t("bell.ask")} <q>{t(`bell.${verb}.${current.session_kind}`)}</q></p>
            </>
          ) : <p>{t("bell.obsolete")}</p>)}
          {reports}
        </DialogContent>
      </Dialog>
    </>
  );
}
