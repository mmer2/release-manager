import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { Field } from "../app/Field";
import { StepFields, StepFormActions, useStepDraft } from "../app/StepFields";
import {
  useAddRunbookStep,
  useUpdateRunbookStep,
  type RunbookDestination,
  type RunbookStep,
} from "./api";
import {
  DestinationChecklist,
  scopeFieldError,
  useFittedTicks,
} from "./ComponentDestinations";
import { takesPipelineUrl } from "./PipelineLink";

const COPY_HINT = "Adds a separate copy to each destination.";
const NONE_TICKED = "Choose at least one destination.";
const PIPELINE_HINT = "Link to this destination's run for this release.";

interface Props {
  version: string;
  /** Omit to add an ad hoc step; pass one to edit it. */
  step?: RunbookStep;
  /** The plan is settled: only the step's pipeline link can still change. */
  pipelineOnly?: boolean;
  /** The release's destinations, offered when adding. */
  destinations: RunbookDestination[];
  /** The step's title once it is saved or added. */
  onSaved: (title: string) => void;
  /** Close the panel (Cancel, or Save with nothing changed). */
  onDone: () => void;
  /** Close the form and refetch, for when the step changed underneath the editor. */
  onReload?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * Adds an ad hoc Deployment step to the chosen destinations, or edits one step in one
 * destination. A destination's copy is its own from then on, so editing never asks where.
 */
export function RunbookStepForm({
  version,
  step,
  pipelineOnly = false,
  destinations,
  onSaved,
  onDone,
  onReload,
  onDirtyChange,
}: Props) {
  // The step as it was when the form opened. The runbook refreshes every few seconds; the draft
  // and the row version it was based on must not follow it, or a refresh would wipe what is typed
  // and a save would quietly overwrite someone else's change (the server refuses that instead).
  const [base] = useState(step);
  const add = useAddRunbookStep(version);
  const update = useUpdateRunbookStep(version);
  const mutation = step ? update : add;
  const everyId = destinations.map((d) => d.id);
  // Every tab stays mounted, so destinations can be added or removed while this form is open;
  // a stale id would be refused ("Choose destinations in this release.") with no box to untick.
  const [ticked, setTicked] = useFittedTicks(everyId);
  const [noneTicked, setNoneTicked] = useState(false);
  const firstBoxRef = useRef<HTMLInputElement>(null);
  const destinationsError = noneTicked ? NONE_TICKED : scopeFieldError(mutation.error);
  // Only an Azure DevOps Deploy step has a run to link; the server refuses it anywhere else.
  const takesUrl = !!base && takesPipelineUrl(base);
  const [pipelineUrl, setPipelineUrl] = useState(base?.pipeline_url ?? "");
  const pipelineChanged = takesUrl && pipelineUrl.trim() !== base.pipeline_url;
  const pipelineRef = useRef<HTMLInputElement>(null);
  const pipelineError =
    mutation.error instanceof ApiError
      ? mutation.error.fields?.find((f) => f.field === "pipeline_url")?.message
      : undefined;

  const draft = useStepDraft({
    step: base,
    error: mutation.error,
    extraDirty: pipelineChanged || (!step && ticked.length !== everyId.length),
    extraFields: [
      { error: pipelineError, ref: pipelineRef },
      { error: destinationsError, ref: firstBoxRef },
    ],
    onDirtyChange,
  });

  // The draft focuses the title; without one the link is the first field.
  useEffect(() => {
    if (pipelineOnly) pipelineRef.current?.focus();
  }, [pipelineOnly]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    const titled = draft.checkTitle();
    // An empty list means "every destination" to the server, so nothing ticked is refused here.
    const none = !step && ticked.length === 0;
    setNoneTicked(none);
    if (!titled || none) {
      mutation.reset();
      if (titled) firstBoxRef.current?.focus();
      return;
    }

    if (!base) {
      const text = draft.text();
      add.mutate(
        { ...text, destination_ids: ticked },
        { onSuccess: () => onSaved(text.title) },
      );
      return;
    }
    const text = pipelineOnly ? null : draft.changes();
    const changed =
      text || pipelineChanged
        ? { ...text, ...(pipelineChanged ? { pipeline_url: pipelineUrl.trim() } : {}) }
        : null;
    if (!changed) {
      onDone();
      return;
    }
    // A failure shows through mutation.error, so the rejection needs no handling here.
    update.mutateAsync({ id: base.id, row_version: base.row_version, ...changed }).then(
      (saved) => onSaved(saved.title),
      () => undefined,
    );
  }

  return (
    <form
      aria-label={base ? `Edit ${base.title}` : "Add step"}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form step-form"
    >
      <StepFields draft={draft} hideText={pipelineOnly} onReload={onReload} />
      {takesUrl && (
        <Field
          ref={pipelineRef}
          label="Azure DevOps Pipeline URL"
          hint={PIPELINE_HINT}
          error={pipelineError}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={pipelineUrl}
          onChange={(event) => setPipelineUrl(event.target.value)}
        />
      )}
      {!step && (
        <DestinationChecklist
          destinations={destinations}
          ticked={ticked}
          onChange={(next) => {
            setTicked(next);
            if (next.length > 0) setNoneTicked(false);
          }}
          error={destinationsError}
          firstRef={firstBoxRef}
          hint={COPY_HINT}
        />
      )}
      <StepFormActions pending={mutation.isPending} onCancel={onDone} />
    </form>
  );
}
