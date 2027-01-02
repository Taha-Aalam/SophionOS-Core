"use client";
import { useI18n } from "@/components/providers/i18n-provider";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ONBOARDING_STEP_LIST, type OnboardingStepMeta } from "@/lib/onboarding/steps";

export interface StepShellProps {
  meta: OnboardingStepMeta;
  stepIndex: number;
  isFirstStep: boolean;
  isLastStep: boolean;
  /** Disable forward progress until the step's minimum is satisfied. */
  canAdvance?: boolean;
  isBusy?: boolean;
  onBack: () => void;
  onNext: () => void;
  children: ReactNode;
}

/**
 * Shared wizard chrome: progress dots, title/subtitle, body slot, and the
 * back/next controls. Every step renders through this so spacing and the
 * footer behave identically across the flow.
 */
export function StepShell({
  meta: { icon: Icon, title, subtitle },
  stepIndex,
  isFirstStep,
  isLastStep,
  canAdvance = true,
  isBusy = false,
  onBack,
  onNext,
  children,
}: StepShellProps) {
  const { t } = useI18n();
  const total = ONBOARDING_STEP_LIST.length;

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-2xl flex-col overflow-y-auto px-4 py-5 sm:py-10">
      <p role="status" className="mb-2 text-center text-xs font-medium text-muted-foreground">
        {t("stepShell.stepV0OfV1", { v0: stepIndex + 1, v1: total })}
      </p>
      <div className="mb-5 flex items-center justify-center gap-1.5" role="progressbar" aria-valuenow={stepIndex + 1} aria-valuemin={1} aria-valuemax={total} aria-label={t("stepShell.stepV0OfV1", { v0: stepIndex + 1, v1: total })}>
        {ONBOARDING_STEP_LIST.map((s, i) => (
          <span
            key={s.step}
            className={cn(
              "h-1.5 w-4 rounded-full transition-colors duration-200",
              i === stepIndex
                ? "bg-primary"
                : i < stepIndex
                  ? "bg-primary/50"
                  : "bg-muted",
            )}
          />
        ))}
      </div>

      <div className="mb-6 text-center">
        <div className="mb-3 flex justify-center">
          <Icon size={32} className="text-muted-foreground" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          {subtitle}
        </p>
      </div>

      <div className="flex-1" key={stepIndex}>
        <div className="animate-in fade-in duration-200">
          {children}
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-3">
        <Button
          variant="ghost"
          onClick={onBack}
          disabled={isFirstStep || isBusy}
        >
          {t("action.back")}
        </Button>
        <Button
          onClick={onNext}
          disabled={!canAdvance || isBusy}
          aria-disabled={!canAdvance || isBusy}
          className={cn(
            !canAdvance && !isBusy && "opacity-70",
          )}
        >
          {isBusy
            ? t("preferences.saving")
            : isLastStep ? t("stepShell.finish") : t("stepShell.continue")}
        </Button>
      </div>
    </div>
  );
}
