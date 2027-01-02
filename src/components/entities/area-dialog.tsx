"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch, type Resolver, type SubmitHandler } from "react-hook-form";
import { Check, ChevronDownIcon, Plus } from "lucide-react";
import { z } from "zod/v4";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { createAreaSchema } from "@/lib/validators/area.schema";
import { Area, CreateAreaInput } from "@/lib/types/domain.types";
import { cn } from "@/lib/utils";
import { normalizeAreaType } from "@/lib/utils/areas";
import { EmojiPickerPopover } from "@/components/ui/emoji-picker-popover";

interface AreaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  area?: Area;
  defaultType?: string;
  suggestedTypes?: string[];
  onSubmit: (data: CreateAreaInput) => Promise<void>;
  isLoading?: boolean;
}

const AREA_COLORS = [
  { value: "#EF4444", label: "areaColor.red" },
  { value: "#F97316", label: "areaColor.orange" },
  { value: "#F59E0B", label: "areaColor.amber" },
  { value: "#84CC16", label: "areaColor.lime" },
  { value: "#22C55E", label: "areaColor.green" },
  { value: "#14B8A6", label: "areaColor.teal" },
  { value: "#06B6D4", label: "areaColor.cyan" },
  { value: "#3B82F6", label: "areaColor.blue" },
  { value: "#8B5CF6", label: "areaColor.violet" },
  { value: "#EC4899", label: "areaColor.pink" },
] as const;
const DEFAULT_SUGGESTED_TYPES = ["Business", "Personal", "Studies"];
type AreaFormValues = z.input<typeof createAreaSchema>;
const areaResolver: Resolver<AreaFormValues> = async (values) => {
  const result = createAreaSchema.safeParse(values);

  if (result.success) {
    return {
      values: result.data,
      errors: {},
    };
  }

  const errors: Record<string, { type: string; message: string }> = {};

  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && !errors[field]) {
      errors[field] = {
        type: issue.code,
        message: issue.message,
      };
    }
  }

  return {
    values: {},
    errors,
  };
};

export function AreaDialog({
  open,
  onOpenChange,
  area,
  defaultType,
  suggestedTypes = DEFAULT_SUGGESTED_TYPES,
  onSubmit,
  isLoading,
}: AreaDialogProps) {
  const { t } = useI18n();
  const normalizedDefaultType = normalizeAreaType(area?.type ?? defaultType);

  const form = useForm<AreaFormValues>({
    resolver: areaResolver,
    defaultValues: {
      name: area?.name || "",
      description: area?.description || "",
      icon: area?.icon || undefined,
      color: area?.color || undefined,
      type: normalizedDefaultType,
    },
  });

  const { register, handleSubmit, setValue, reset, control, formState: { errors } } = form;

  /**
   * Tracks the last reset key (area.id or "create") so the reset effect
   * only fires when the dialog opens or the entity being edited changes.
   * Without this guard, an unstable parent prop (e.g. `defaultAreaIds`
   * passed as an inline `[area.id]` array literal) would re-trigger the
   * effect on every render and wipe the user's in-progress selections.
   */
  const lastResetKeyRef = useRef<string>("");

  useEffect(() => {
    if (!open) {
      lastResetKeyRef.current = "";
      return;
    }

    const resetKey = area?.id ?? "create";
    if (lastResetKeyRef.current === resetKey) {
      return;
    }
    lastResetKeyRef.current = resetKey;

    reset({
      name: area?.name || "",
      description: area?.description || "",
      icon: area?.icon || undefined,
      color: area?.color || undefined,
      type: normalizedDefaultType,
    });
  }, [area?.id, area?.name, area?.description, area?.icon, area?.color, normalizedDefaultType, open, reset]);

  const selectedIcon = useWatch({ control, name: "icon" });
  const selectedColor = useWatch({ control, name: "color" });

  const onFormSubmit = async (data: AreaFormValues) => {
    try {
      await onSubmit({
        color: data.color,
        description: data.description,
        icon: data.icon,
        name: data.name,
        slug: data.slug,
        type: normalizeAreaType(data.type),
      });
    } catch {
      form.setError("root", { message: t("areaDialog.saveFailed") });
      return;
    }
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{area ? t("page.editArea") : t("areaDialog.createNewArea")}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit(onFormSubmit as SubmitHandler<AreaFormValues>)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">{t("areaDialog.name")} <span aria-hidden className="text-destructive">*</span></Label>
            <Input id="name" aria-required="true" aria-invalid={!!errors.name} aria-describedby={errors.name ? "area-name-error" : undefined} placeholder={t("areaDialog.egCareerGrowth")} maxLength={100} {...register("name")} />
            {errors.name && <p id="area-name-error" role="alert" className="text-sm text-destructive">{String(errors.name.message)}</p>}
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">{t("areaDialog.description")}</Label>
            <Textarea id="description" aria-invalid={!!errors.description} aria-describedby={errors.description ? "area-description-error" : undefined} placeholder={t("areaDialog.describeThisArea")} rows={3} maxLength={500} {...register("description")} />
            {errors.description && <p id="area-description-error" role="alert" className="text-sm text-destructive">{String(errors.description.message)}</p>}
          </div>

          <div className="space-y-2">
            <Label>{t("areaDialog.icon")}</Label>
            <EmojiPickerPopover
              value={selectedIcon ?? null}
              onChange={(emoji) =>
                setValue("icon", emoji, { shouldDirty: true })
              }
              disabled={isLoading}
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("areaDialog.color")}</legend>
            <div className="flex flex-wrap gap-2">
              {AREA_COLORS.map(({ value, label }) => {
                const selected = selectedColor?.toUpperCase() === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-label={t(label)}
                    title={t(label)}
                    aria-pressed={selected}
                    onClick={() => setValue("color", value, { shouldDirty: true })}
                    className={cn("grid size-8 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4",
                      selected && "ring-2 ring-offset-2 ring-primary ring-offset-background")}
                    style={{ backgroundColor: value }}
                  >
                    {selected && <Check aria-hidden className="size-5 rounded-full bg-background p-0.5" />}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="space-y-2">
            <Label htmlFor="type">{t("areaDialog.type")}</Label>
            <Controller
              control={control}
              name="type"
              render={({ field }) => (
                <AreaTypeSelector
                  invalid={!!errors.type}
                  value={field.value || ""}
                  options={suggestedTypes}
                  onChange={(next) => field.onChange(next)}
                  disabled={isLoading}
                />
              )}
            />
            {errors.type && <p id="area-type-error" role="alert" className="text-sm text-destructive">{String(errors.type.message)}</p>}
          </div>

          {errors.root && <p role="alert" className="text-sm text-destructive">{errors.root.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("action.cancel")}</Button>
            <Button type="submit" disabled={isLoading}>{isLoading ? t("preferences.saving") : area ? t("areaDialog.saveChanges") : t("areas.empty.actionCreate")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AreaTypeSelector({
  invalid,
  value,
  options,
  onChange,
  disabled,
}: {
  value: string;
  invalid: boolean;
  options: string[];
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const normalizedValue = normalizeAreaType(value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((option) => option.toLowerCase().includes(q));
  }, [options, query]);

  const trimmed = query.trim();
  const canCreate =
    trimmed.length > 0 &&
    !options.some((option) => option.toLowerCase() === trimmed.toLowerCase());

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id="type"
        role="combobox"
        aria-invalid={invalid}
        aria-describedby={invalid ? "area-type-error" : undefined}
        disabled={disabled}
        className={cn(buttonVariants({ variant: "outline" }), "w-full justify-between text-sm font-normal")}
      >
        <span className="truncate">
          {normalizedValue || t("areaDialog.selectOrCreateType")}
        </span>
        <ChevronDownIcon className="ml-2 size-3.5 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={t("areaDialog.searchOrCreate")}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList className="max-h-56 overflow-y-auto">
            {canCreate && (
              <CommandGroup>
                <CommandItem
                  value={`__create__${trimmed}`}
                  onSelect={() => {
                    onChange(normalizeAreaType(trimmed));
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  <Plus className="mr-2 size-3.5" />
                  {t("areaDialog.createLdquo")}{trimmed}{t("areaDialog.rdquo")}
                </CommandItem>
              </CommandGroup>
            )}
            <CommandEmpty>{t("areaDialog.noTypesFound")}</CommandEmpty>
            <CommandGroup>
              {filtered.map((option) => (
                <CommandItem
                  key={option}
                  value={option}
                  onSelect={() => {
                    onChange(normalizeAreaType(option));
                    setQuery("");
                    setOpen(false);
                  }}
                  className="flex items-center gap-2"
                >
                  <span className="flex-1 truncate text-sm">{option}</span>
                  {option === normalizedValue && (
                    <Check className="ml-auto size-3.5" />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
