import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import { ApiError } from "../api/client";
import { Field } from "../app/Field";
import { errorMessage } from "../app/format";
import type { Release } from "./api";
import { useReleaseNotice } from "./notice";

const REASON_MESSAGE = "Give a reason (up to 500 characters).";
const REASON_MAX = 500;

type Transition = UseMutationResult<
  Release,
  Error,
  { row_version: number; reason: string }
>;

interface Props {
  /** Names the form and its submit button, e.g. "Cancel release". */
  action: string;
  /** Shown on the submit button while the request runs, e.g. "Cancelling release". */
  pendingLabel: string;
  /** The quiet way out, e.g. "Keep release". */
  dismissLabel: string;
  /** Cancel is destructive and gets the danger button; reopen is the panel's one primary. */
  tone: "danger" | "primary";
  hint: string;
  release: Release;
  mutation: Transition;
  onDone: () => void;
  onDismiss: () => void;
  onReload: () => void;
  /** Id of the caption saying why submitting is held, while it is. */
  heldCaptionId?: string;
}

/** Cancel and reopen both need a reason, which the history keeps alongside the change. */
export function ReasonForm({
  action,
  pendingLabel,
  dismissLabel,
  tone,
  hint,
  release,
  mutation,
  onDone,
  onDismiss,
  onReload,
  heldCaptionId,
}: Props) {
  const notice = useReleaseNotice();
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState(false);
  const reasonRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  // The panel opens on demand, so the reason is where attention should land.
  useEffect(() => reasonRef.current?.focus(), []);

  const failure = mutation.error instanceof ApiError ? mutation.error : null;
  const fieldError = failure?.fields?.find((f) => f.field === "reason")?.message;
  const reasonError = invalid ? REASON_MESSAGE : fieldError;
  const formMessage =
    mutation.error && !reasonError ? errorMessage(mutation.error) : null;

  // A server refusal lands focus on what needs fixing: the reason, or the alert explaining why.
  useEffect(() => {
    if (!mutation.error) return;
    (fieldError ? reasonRef.current : alertRef.current)?.focus();
    // Only a new failure should move focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mutation.error]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending || heldCaptionId) return;
    const trimmed = reason.trim();
    if (!trimmed || trimmed.length > REASON_MAX) {
      mutation.reset();
      setInvalid(true);
      reasonRef.current?.focus();
      return;
    }
    setInvalid(false);
    notice.clear();
    mutation.mutate(
      { row_version: release.row_version, reason: trimmed },
      { onSuccess: onDone },
    );
  }

  const dismissOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    onDismiss();
  };

  return (
    <form
      aria-label={action}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form reason-form"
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
      <Field
        label="Reason"
        name="reason"
        ref={reasonRef}
        autoComplete="off"
        required
        maxLength={REASON_MAX}
        hint={hint}
        value={reason}
        // Escape answers the panel the safe way, as on the confirm strips.
        onKeyDown={dismissOnEscape}
        onChange={(e) => {
          setReason(e.target.value);
          if (invalid && e.target.value.trim()) setInvalid(false);
        }}
        error={reasonError}
      />
      <div className="form-actions">
        <button
          type="submit"
          className={tone === "danger" ? "btn btn-danger" : "btn btn-primary"}
          aria-disabled={mutation.isPending || !!heldCaptionId}
          aria-describedby={heldCaptionId}
          data-held={heldCaptionId ? "edit" : undefined}
        >
          {mutation.isPending ? pendingLabel : action}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDismiss}>
          {dismissLabel}
        </button>
      </div>
    </form>
  );
}
