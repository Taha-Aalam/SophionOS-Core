"use client";

import * as React from "react";

import {
  CreditCardIcon,
  FileTextIcon,
  KeyIcon,
  LogoutIcon,
  PlugZapIcon,
  SettingsIcon,
  SunMoonIcon,
  UserIcon,
} from "@/components/icons";

import { CohortMemberBadge } from "@/components/settings/cohort-member-badge";
import { useAuth } from "@/components/providers/auth-provider";
import { useI18n } from "@/components/providers/i18n-provider";
import { UserAvatar, useUserIdentity } from "@/components/user-avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { TranslationKey } from "@/lib/i18n/dictionary";
import { useSubscription } from "@/lib/hooks/use-subscription";
import type { SubscriptionSummary } from "@/lib/api/subscription-summary";
import { isFeatureEnabled } from "@/lib/config/feature-flags";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";

const TIER_LABELS: Record<string, string> = {
  free: "Free",
  pro: "Pro",
  lifetime: "Lifetime",
  max: "Max",
};

interface MenuItem {
  labelKey: TranslationKey;
  value?: string;
  href: string;
  icon: React.ReactNode;
  external?: boolean;
}
/**
 * Topbar profile button + dropdown, per docs/stitch/top-bar-profile: a wide
 * pill trigger showing name/email on the left and the gradient-ring avatar on
 * the right, with a bending indicator line outside its right edge. Menu items
 * are cards with a trailing value chip (Cohort / tier). Sign Out sits below a
 * gradient separator in a red wash.
 */
export function ProfileDropdown({
  className,
  initialSubscription,
}: {
  className?: string;
  initialSubscription?: SubscriptionSummary | null;
}) {
  const [isOpen, setIsOpen] = React.useState(false);
  const { signOut, isInitialUser } = useAuth();
  const { data: liveSubscription } = useSubscription();
  const { resolvedTheme, setTheme } = useTheme();
  const { t } = useI18n();
  // Identity comes from the shared hook so the topbar and the sidebar can
  // never render different avatars/initials for the same user.
  const { displayName, email } = useUserIdentity();
  // Live client data (session-cached by useSubscription) wins once known; the
  // server seed is only the first-paint fallback. Seed-first would pin a
  // stale seed — e.g. one computed during a marketing-site blip — for the
  // whole session even after the client fetch resolves correctly.
  const subscription = liveSubscription ?? (isInitialUser ? initialSubscription : null);

  const tierLabel = subscription ? (TIER_LABELS[subscription.tier] ?? subscription.tier) : undefined;
  const billingEnabled = isFeatureEnabled("sop_cloud");

  const menuItems: MenuItem[] = [
    {
      labelKey: "chrome.profile",
      href: "/settings/profile",
      icon: <UserIcon size={16} />,
    },
    {
      labelKey: "chrome.subscription",
      value: billingEnabled ? (tierLabel ?? "Free") : undefined,
      href: billingEnabled ? "/settings/billing" : "/settings",
      icon: <CreditCardIcon size={16} />,
    },
    {
      labelKey: "chrome.apiKeys",
      href: "/settings/api-keys",
      icon: <KeyIcon size={16} />,
    },
    {
      labelKey: "chrome.mcpServer",
      href: "/settings/mcp",
      icon: <PlugZapIcon size={16} />,
    },
    {
      labelKey: "nav.settings",
      href: "/settings",
      icon: <SettingsIcon size={16} />,
    },
    {
      labelKey: "chrome.termsAndPolicies",
      href: "/terms",
      icon: <FileTextIcon size={16} />,
    },
  ];

  return (
    <div className={cn("relative", className)}>
      <DropdownMenu onOpenChange={setIsOpen}>
        <div className="group relative">
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={t("chrome.userMenu")}
                className="flex items-center gap-2 rounded-xl p-1 pe-2 transition-colors outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent/60"
              >
                <div className="hidden min-w-0 flex-col items-start text-start leading-tight sm:flex">
                  <span className="flex max-w-[16rem] items-center gap-1.5">
                    <span className="truncate text-sm font-medium tracking-tight text-foreground">
                      {displayName}
                    </span>
                    <CohortMemberBadge variant="pill" seed={subscription} />
                  </span>
                  {email ? (
                    <span className="max-w-[16rem] truncate text-xs tracking-tight text-muted-foreground">
                      {email}
                    </span>
                  ) : null}
                </div>
                <span className="relative block size-9 shrink-0 rounded-full border border-border p-0.5">
                  <UserAvatar
                    className="size-full"
                    size="default"
                    fallbackClassName="rounded-full bg-background text-foreground"
                  />
                </span>
              </button>
            }
          />

          {/* Bending line indicator on the right (stitch spec) */}
          <div
            className={cn(
              "pointer-events-none absolute top-1/2 -translate-y-1/2 transition-opacity duration-200",
              "end-0 translate-x-full rtl:-translate-x-full",
              isOpen ? "opacity-100" : "opacity-60 group-hover:opacity-100",
            )}
            aria-hidden
          >
            <svg
              width="12"
              height="24"
              viewBox="0 0 12 24"
              fill="none"
              className={cn(
                "transition-colors duration-200",
                isOpen
                  ? "text-foreground"
                  : "text-muted-foreground/60 group-hover:text-muted-foreground",
              )}
            >
              <path
                d="M2 4C6 8 6 16 2 20"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
          </div>

          <DropdownMenuContent
            align="end"
            sideOffset={4}
            className="w-64 rounded-2xl p-2"
          >
            <div className="mb-1 border-b px-3 py-2 sm:hidden">
              <p className="truncate text-sm font-medium">{displayName}</p>
              <p className="truncate text-xs text-muted-foreground">{email}</p>
            </div>
            <div className="space-y-1">
              {menuItems.map((item) => (
                <DropdownMenuItem
                  key={item.labelKey}
                  className="rounded-xl border border-transparent p-3 transition-colors duration-150 hover:border-border/60 hover:bg-accent/70"
                  render={
                    <a
                      href={item.href}
                      target={item.external ? "_blank" : undefined}
                      rel={item.external ? "noreferrer" : undefined}
                    />
                  }
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    {item.icon}
                    <span className="whitespace-nowrap text-sm font-medium leading-tight tracking-tight">
                      {t(item.labelKey)}
                    </span>
                  </div>
                  {item.value ? (
                    <span
                      className={cn(
                        "ms-auto shrink-0 rounded-md border px-2 py-1 text-xs font-medium tracking-tight",
                        "border-border bg-muted text-muted-foreground",
                      )}
                    >
                      {item.value}
                    </span>
                  ) : null}
                </DropdownMenuItem>
              ))}
            </div>

            <DropdownMenuSeparator className="my-3" />

            <DropdownMenuItem
              variant="destructive"
              className="rounded-xl bg-destructive/10 p-3 hover:bg-destructive/20"
              onClick={() => void signOut()}
            >
              <LogoutIcon size={16} />
              <span className="text-sm font-medium">{t("chrome.signOut")}</span>
            </DropdownMenuItem>

            <button
              type="button"
              className="mt-1 flex w-full items-center gap-3 rounded-xl p-3 text-start transition-colors outline-none hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            >
              <SunMoonIcon size={16} className="text-muted-foreground" />
              <span className="text-sm font-medium">
                {resolvedTheme === "dark"
                  ? t("chrome.switchToLightMode")
                  : t("chrome.switchToDarkMode")}
              </span>
            </button>
          </DropdownMenuContent>
        </div>
      </DropdownMenu>
    </div>
  );
}
