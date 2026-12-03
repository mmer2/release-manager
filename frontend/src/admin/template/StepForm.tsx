import { type FormEvent } from "react";
import { StepFields, StepFormActions, useStepDraft } from "../../app/StepFields";
import {
  useCreateStep,
  useUpdateStep,
  type TemplatePhase,
  type TemplateStep,
} from "./api";

export const PHASE_LABEL: Record<TemplatePhase, string> = {
  pre_deployment: "Pre-deployment",
  post_deployment: "Post-deployment",
};

// A plain string rendered as text, so the braces stay literal.
const INSTRUCTIONS_HINT = "Use {{release.version}} for the release's version.";

interface Props {
  /** Omit to add a new step; pass one to edit it. */
  step?: TemplateStep;
  /** The section whose add button opened the form; a new step goes at the end of it. */
  phase: TemplatePhase;
  onAdded?: (step: TemplateStep) => void;
  onSaved?: (step: TemplateStep) => void;
  /** Close the panel (Cancel, or Save with nothing changed). */
  onDone: () => void;
  /** Close the form and refetch, for when the step changed underneath the editor. */
  onReload?: () => void;
  /** Reports whether the form holds unsaved input. */
  onDirtyChange?: (dirty: boolean) => void;
}

export function StepForm({
  step,
  phase,
  onAdded,
  onSaved,
  onDone,
  onReload,
  onDirtyChange,
}: Props) {
  const create = useCreateStep();
  const update = useUpdateStep();
  const mutation = step ? update : create;
  const draft = useStepDraft({ step, error: mutation.error, onDirtyChange });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    if (!draft.checkTitle()) {
      mutation.reset();
      return;
    }

    if (!step) {
      create.mutate({ phase, ...draft.text() }, { onSuccess: onAdded });
      return;
    }
    const changed = draft.changes();
    if (!changed) {
      onDone();
      return;
    }
    update.mutate(
      { id: step.id, row_version: step.row_version, ...changed },
      { onSuccess: onSaved },
    );
  }

  return (
    <form
      aria-label={step ? `Edit ${step.title}` : "Add step"}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form step-form"
    >
      <StepFields
        draft={draft}
        instructionsHint={INSTRUCTIONS_HINT}
        onReload={onReload}
      />
      <StepFormActions pending={mutation.isPending} onCancel={onDone} />
    </form>
  );
}
