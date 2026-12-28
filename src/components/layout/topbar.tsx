"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu as MenuIcon, Search } from "lucide-react";

import { breadcrumbLabelKeys } from "@/components/layout/navigation";
import { useI18n } from "@/components/providers/i18n-provider";
import { ProfileDropdown } from "@/components/layout/profile-dropdown";
import type { SubscriptionSummary } from "@/lib/api/subscription-summary";
import { useUIStore } from "@/lib/stores/ui.store";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUUID = (value: string) => UUID_RE.test(value);

function Breadcrumb() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const { pageTitle } = useUIStore();
  const { t } = useI18n();

  return (
    <nav aria-label={t("chrome.breadcrumb")} className="flex min-w-0 items-center gap-1 text-sm">
      {segments.map((segment, index) => {
        const isLast = index === segments.length - 1;
        const href = `/${segments.slice(0, index + 1).join("/")}`;
        const labelKey = breadcrumbLabelKeys[segment];
        const baseLabel = labelKey ? t(labelKey) : segment;
        let label: React.ReactNode = baseLabel;

        if (isUUID(segment)) {
          label = pageTitle || t("page.details");
        }

        // For /goals/<slug> — use page title set by detail page, fallback to raw slug while loading
        const isGoalsSlugSegment =
          segments[0] === "goals" && index === 1 && !isUUID(segment);
        if (isGoalsSlugSegment) {
          label = pageTitle || segment;
        }

        // For /projects/<slug-or-uuid> — prefer current page title
        if (segments[0] === "projects" && index === 1 && pageTitle) {
          label = pageTitle;
        }

        // For /notes/<slug-or-uuid> — use page title set by detail page, fallback to raw slug while loading
        const isNotesSegment = segments[0] === "notes" && index === 1;
        if (isNotesSegment) {
          label = pageTitle || segment;
        }

        // For /contacts/<slug-or-uuid> — use page title set by detail page
        const isContactsSegment = segments[0] === "contacts" && index === 1;
        if (isContactsSegment) {
          label = pageTitle || segment;
        }

        return (
          <React.Fragment key={href}>
            {!isLast ? (
              <>
                <Link
                  href={href}
                  className="max-w-[40%] shrink-0 truncate rounded-sm py-2 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {label}
                </Link>
                <span aria-hidden="true" className="text-muted-foreground">/</span>
              </>
            ) : (
              <span aria-current="page" className="truncate font-medium">{label}</span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
}

export function Topbar({
  initialSubscription,
}: {
  initialSubscription?: SubscriptionSummary | null;
}) {
  const { openMobileNav, openCommandPalette } = useUIStore();
  const { t } = useI18n();

  return (
    <header className="flex h-12 items-center gap-1 border-b border-border bg-background px-2 sm:gap-4 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-3">
        <button
          type="button"
          onClick={openMobileNav}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground lg:hidden"
          aria-label={t("chrome.openNavigationMenu")}
        >
          <MenuIcon className="size-4" />
        </button>
        <Breadcrumb />
      </div>

      <button
        type="button"
        onClick={openCommandPalette}
        aria-label={t("chrome.search")}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground lg:hidden"
      >
        <Search className="size-4" />
      </button>
      <ProfileDropdown className="me-1 shrink-0" initialSubscription={initialSubscription} />
    </header>
  );
}
