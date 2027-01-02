"use client";

import { Children, type ReactElement, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TabsList } from "@/components/ui/tabs";

type ViewTab<T extends string> = ReactElement<{ value: T; children: ReactNode }>;

export function ViewTabsList<T extends string>({ value, onViewChange, children }: {
  value: T;
  onViewChange: (view: T) => void;
  children: ViewTab<T>[];
}) {
  const { t } = useI18n();
  const tabs = Children.toArray(children) as ViewTab<T>[];
  // Keep the active tab mounted so its panel retains an accessible label.
  const primary = tabs.slice(0, 3);
  const more = tabs.slice(3);
  const selected = more.find((tab) => tab.props.value === value);
  const layouts = more.filter((tab) => /^(by[-_]|calendar$|smart$)/.test(tab.props.value));
  const states = more.filter((tab) => !layouts.includes(tab));

  function item({ props }: ViewTab<T>) {
    return (
      <DropdownMenuItem
        key={props.value}
        className="min-h-9 gap-2 px-3 pointer-coarse:min-h-11"
        onClick={() => onViewChange(props.value)}
      >
        {props.children}
      </DropdownMenuItem>
    );
  }

  return (
    <div className="flex items-start gap-2">
      <TabsList className="w-fit min-w-0 flex-wrap justify-start bg-muted/50 group-data-horizontal/tabs:h-auto [&_button]:h-9 [&_button]:px-2 [&_button]:sm:px-3 [&_svg]:max-sm:hidden">
        {primary}
        {selected}
      </TabsList>
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" className="min-h-11" />}>
            {t("views.view")} <ChevronDown aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {states.map(item)}
            {states.length > 0 && layouts.length > 0 && <DropdownMenuSeparator />}
            {layouts.map(item)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
