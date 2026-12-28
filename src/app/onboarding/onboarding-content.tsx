"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "zustand";

import { useAuth } from "@/components/providers/auth-provider";
import { useCreateGoal } from "@/lib/hooks/use-goals";
import { useCreateProject } from "@/lib/hooks/use-projects";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { invalidateTaskGraph } from "@/lib/hooks/use-tasks";
import { entityLimitToastMessage } from "@/lib/entity-limit";
import { taskService } from "@/lib/services/task.service";
import { userSettingsService, type OnboardingState } from "@/lib/services/user-settings.service";
import { createOnboardingStore } from "@/lib/stores/onboarding.store";
import { ONBOARDING_STEP_META } from "@/lib/onboarding/steps";
import { GOAL_TERM } from "@/lib/utils/constants";

import { StepShell } from "@/components/onboarding/step-shell";
import { AreasStep } from "@/components/onboarding/areas-step";
import { GoalStep, type GoalStepValue } from "@/components/onboarding/goal-step";
import { ProjectStep, type ProjectStepValue } from "@/components/onboarding/project-step";
import { TasksStep, type TaskItemValue } from "@/components/onboarding/tasks-step";
import { ExplainerStep } from "@/components/onboarding/explainer-step";

function defaultTask(): TaskItemValue {
  return { id: crypto.randomUUID(), name: "", priority: "", status: "", due_date: null };
}

export function OnboardingContent({
  initialState,
}: {
  initialState: OnboardingState;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const createGoal = useCreateGoal();
  const createProject = useCreateProject();
  const queryClient = useQueryClient();

  // One store per mount, hydrated from the server-persisted step so refresh /
  // back-nav resumes where the user left off.
  const store = useMemo(
    () =>
      createOnboardingStore({
        current_step: initialState.current_step,
        draft: initialState.draft ?? {},
      }),
    [initialState],
  );
  const state = useStore(store);
  const meta = ONBOARDING_STEP_META[state.currentStep];

  const [goal, setGoal] = useState<GoalStepValue>({
    name: "",
    description: "",
    area_ids: [],
    term: "",
    priority: "",
    target_date: null,
  });
  const [project, setProject] = useState<ProjectStepValue>({
    name: "",
    description: "",
    status: "",
    priority: "",
    start_date: null,
    due_date: null,
    area_ids: [],
    goal_ids: [],
  });
  const [tasks, setTasks] = useState<TaskItemValue[]>(() => {
    const saved = initialState.draft?.pending_tasks;
    return Array.isArray(saved) && saved.length ? saved.slice(0, 3) : [defaultTask()];
  });
  const [isBusy, setIsBusy] = useState(false);

  // Ids of entities created during the wizard, kept in the store draft so a
  // back/forward round-trip never creates a second goal/project.
  const draft = state.draft as {
    goal_id?: string;
    goal_area_ids?: string[];
    project_id?: string;
    tasks_created?: boolean;
    task_ids?: string[];
  };

  async function persist(next: Partial<OnboardingState>) {
    if (!user) return;
    return userSettingsService.setOnboardingState(user.id, {
      completed: false,
      current_step: state.currentStep,
      draft: store.getState().draft,
      ...next,
    }).then(() => true, () => {
      toast.error("Could not save onboarding progress. Please try again.");
      return false;
    });
  }

  async function handleNext() {
    if (!user || isBusy) return;
    setIsBusy(true);
    try {
      // Create the step's entity once, then record its id in the draft.
      if (state.currentStep === "goal" && goal.name.trim() && !draft.goal_id) {
        const created = await createGoal.mutateAsync({
          name: goal.name.trim(),
          description: goal.description.trim() || null,
          term: (goal.term as typeof GOAL_TERM[keyof typeof GOAL_TERM]) || GOAL_TERM.SHORT,
          priority: goal.priority || undefined,
          target_date: goal.target_date,
          area_ids: goal.area_ids.length > 0 ? goal.area_ids : undefined,
        });
        store.getState().setDraft({
          goal_id: created.id,
          goal_area_ids: goal.area_ids,
        });
      }

      if (state.currentStep === "project" && project.name.trim() && !draft.project_id) {
        const projectAreaIds = project.area_ids.length > 0 ? project.area_ids : undefined;
        const projectGoalIds = project.goal_ids.length > 0
          ? project.goal_ids
          : draft.goal_id
            ? [draft.goal_id]
            : undefined;
        const created = await createProject.mutateAsync({
          name: project.name.trim(),
          description: project.description.trim() || null,
          status: project.status || undefined,
          priority: project.priority || undefined,
          start_date: project.start_date,
          due_date: project.due_date,
          area_ids: projectAreaIds,
          goal_ids: projectGoalIds,
        });
        store.getState().setDraft({ project_id: created.id });
      }

      if (state.currentStep === "tasks" && !draft.tasks_created) {
        const validTasks = tasks.filter((t) => t.name.trim());
        // The step has at most three rows. Settle every write before allowing
        // retries so an earlier success cannot be submitted a second time.
        const results = await Promise.allSettled(
          validTasks.map((task) => taskService.create(user.id, {
            name: task.name.trim(),
            status: task.status || undefined,
            priority: task.priority || undefined,
            due_date: task.due_date,
            project_ids: draft.project_id ? [draft.project_id] : undefined,
            goal_ids: draft.goal_id ? [draft.goal_id] : undefined,
            area_ids: draft.goal_area_ids?.length ? draft.goal_area_ids : undefined,
          }, { starterTaskId: task.id })),
        );
        const created = results.flatMap((r) => r.status === "fulfilled" ? [r.value.id] : []);
        const failed = validTasks.filter((_, i) => results[i].status === "rejected");
        store.getState().setDraft({
          task_ids: [...(draft.task_ids ?? []), ...created],
          tasks_created: !failed.length,
          pending_tasks: failed,
        });
        if (created.length) void invalidateTaskGraph(queryClient);
        const error = results.find((r) => r.status === "rejected");
        if (error) {
          setTasks(failed);
          toast.error(entityLimitToastMessage(error.reason, "Failed to create task"));
          await persist({});
          return;
        }
      }

      if (state.isLastStep) {
        const completed = await persist({ completed: true, completed_at: new Date().toISOString() });
        if (!completed) return;
        router.replace("/dashboard");
        return;
      }

      store.getState().next();
      await persist({ current_step: store.getState().currentStep });
    } catch {
      // Mutation hooks already surface a toast; keep the user on the step.
    } finally {
      setIsBusy(false);
    }
  }

  async function handleBack() {
    store.getState().back();
    await persist({ current_step: store.getState().currentStep });
  }

  async function handleSkip() {
    if (state.isLastStep) return;
    store.getState().next();
    await persist({ current_step: store.getState().currentStep });
  }

  // Action steps that need input gate the Continue button.
  const canAdvance =
    state.currentStep === "goal"
      ? goal.name.trim().length > 0 || Boolean(draft.goal_id)
      : state.currentStep === "project"
        ? project.name.trim().length > 0 || Boolean(draft.project_id)
        : state.currentStep === "tasks"
          ? Boolean(draft.tasks_created) || tasks.some((t) => t.name.trim().length > 0)
          : true;

  // Goal data to pass to project step for auto-linking
  const createdGoal = draft.goal_id
    ? { id: draft.goal_id, area_ids: draft.goal_area_ids ?? goal.area_ids }
    : null;

  return (
    <StepShell
      meta={meta}
      stepIndex={state.stepIndex}
      isFirstStep={state.isFirstStep}
      isLastStep={state.isLastStep}
      canAdvance={canAdvance}
      isBusy={isBusy}
      nextLabel={state.currentStep === "goal" && !canAdvance ? "Add a goal to continue" : undefined}
      onBack={handleBack}
      onNext={handleNext}
      onSkip={meta.kind === "explainer" ? handleSkip : undefined}
    >
      {state.currentStep === "areas" && <AreasStep />}
      {state.currentStep === "goal" && <GoalStep value={goal} onChange={setGoal} />}
      {state.currentStep === "project" && (
        <ProjectStep value={project} onChange={setProject} createdGoal={createdGoal} />
      )}
      {state.currentStep === "tasks" && (
        <div inert={isBusy} aria-busy={isBusy}>
          {!!draft.task_ids?.length && (
            <p role="status" className="mb-3 text-sm text-muted-foreground">
              {draft.task_ids.length} saved. {draft.tasks_created ? "" : "Only unsaved tasks are shown below."}
            </p>
          )}
          {!draft.tasks_created && (
            <TasksStep value={tasks} onChange={setTasks} limit={3 - (draft.task_ids?.length ?? 0)} />
          )}
        </div>
      )}
      {meta.kind === "explainer" && <ExplainerStep meta={meta} />}
    </StepShell>
  );
}
