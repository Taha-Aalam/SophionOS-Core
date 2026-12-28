import { Folder, Map, SquareCheck, Target } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  ONBOARDING_STEPS,
  type OnboardingStep,
} from "@/lib/services/user-settings.service";

export interface OnboardingStepMeta {
  step: OnboardingStep;
  title: string;
  subtitle: string;
  /** Lucide glyph matching the feature's nav icon. */
  icon: LucideIcon;
}

export const ONBOARDING_STEP_META: Record<OnboardingStep, OnboardingStepMeta> = {
  areas: {
    step: "areas",
    title: "Your life areas",
    subtitle: "We seeded a starter set. Keep the ones that fit — you can edit later.",
    icon: Map,
  },
  goal: {
    step: "goal",
    title: "Set your first goal",
    subtitle: "Something you want to make progress on. It anchors your projects and tasks.",
    icon: Target,
  },
  project: {
    step: "project",
    title: "Add a project",
    subtitle: "A concrete effort that moves your goal forward.",
    icon: Folder,
  },
  tasks: {
    step: "tasks",
    title: "Capture a few tasks",
    subtitle: "The next small actions. Add one to three to get rolling.",
    icon: SquareCheck,
  },
};

export const ONBOARDING_STEP_LIST: OnboardingStepMeta[] = ONBOARDING_STEPS.map(
  (step) => ONBOARDING_STEP_META[step],
);
