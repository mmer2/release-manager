import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { errorMessage } from "../app/format";
import { MarkdownField } from "../app/MarkdownField";
import { useUpdateStepNotes, type RunbookStep } from "./api";

interface Props {
  version: string;
  step: RunbookStep;
  /** Close the form (Cancel, or Save with nothing changed). */
  onDone: () => void;
  onSaved: () => void;
  /** Refetch and start again from the latest notes, after a conflict. */
  onReload: () => void;
}

/**
 * Notes on one step, open to anyone running the release. The draft and the row version are taken
 * once, when the form opens: a refresh must neither wipe what is typed nor quietly make a save
 * overwrite someone else's newer notes (the server refuses that as a conflict instead).
 */
export function StepNotesForm({ version, step, onDone, onSaved, onReload }: Props) {
  const mutation = useUpdateStepNotes(version);
  const [notes, setNotes] = useState(step.notes_md);
  const [base] = useState(() => ({ notes: step.notes_md, rowVersion: step.row_version }));
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => notesRef.current?.focus(), []);

  const failure = mutation.error instanceof ApiError ? mutation.error : null;
  const fieldError = failure?.fields?.find((f) => f.field === "notes_md")?.message;
  const formMessage = mutation.error && !fieldError ? errorMessage(mutation.error) : null;

  useEffect(() => {
    if (!mutation.error) return;
    (fieldError ? notesRef.current : alertRef.current)?.focus();
    // Only a new failure should move focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mutation.error]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    if (notes === base.notes) {
      onDone();
      return;
    }
    mutation.mutate(
      { stepId: step.id, notes_md: notes, row_version: base.rowVersion },
      { onSuccess: onSaved },
    );
  }

  return (
    <form
      aria-label={`Notes for ${step.title}`}
      onSubmit={submit}
      noValidate
      className="form step-form"
    >
      {formMessage && (
        <div role="alert" className="form-alert session-error">
          <p tabIndex={-1} ref={alertRef}>
            {formMessage}
          </p>
          {failure?.code === "stale_row_version" && (
            <button type="button" className="btn btn-quiet" onClick={onReload}>
              Reload
            </button>
          )}
        </div>
      )}
      <MarkdownField
        label="Notes"
        value={notes}
        onChange={setNotes}
        hint="What happened on the night, for the next person to read."
        error={fieldError}
        rows={4}
        textareaRef={notesRef}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-small"
          aria-disabled={mutation.isPending}
        >
          {mutation.isPending ? "Saving" : "Save notes"}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
