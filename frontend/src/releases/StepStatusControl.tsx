import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../api/client";
import { Field } from "../app/Field";
import { errorMessage, formatStepStamp } from "../app/format";
import {
  runbookKey,
  STEP_STATUS_LABEL,
  useChangeStepStatus,
  type RunbookStep,
  type StepStatus,
} from "./api";
import { useReleaseDraft, useReleaseNotice } from "./notice";
import { StepNotesForm } from "./StepNotesForm";

const REASON_MESSAGE = "Give a reason (up to 500 characters).";
const REASON_MAX = 500;

export const doneId = (stepId: string) => `done-${stepId}`;
export const moreId = (stepId: string) => `more-${stepId}`;

/**
 * The next step's Done after `from`'s row in its destination, in reading order. Only unfinished
 * steps have a Done, so this is the next step still to do.
 */
function nextDone(from: HTMLElement | null): HTMLElement | null {
  const row = from?.closest("li");
  const scope = row?.closest('[role="tabpanel"]');
  if (!row || !scope) return null;
  for (const el of scope.querySelectorAll<HTMLElement>('[id^="done-"]')) {
    if (row.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) return el;
  }
  return null;
}

/**
 * Where the single Undo sends a step, or null when there is nothing to undo. A finished step goes
 * back to in progress if it was started before it finished, else to the start. A failed step has
 * no Undo: failed → not started is not an allowed move, and Retry is its way back.
 */
export function undoTarget(step: RunbookStep): StepStatus | null {
  switch (step.status) {
    case "done":
    case "skipped": {
      const started = step.started?.at;
      const completed = step.completed?.at;
      return started && completed && Date.parse(started) < Date.parse(completed)
        ? "in_progress"
        : "not_started";
    }
    case "in_progress":
      return "not_started";
    default:
      return null;
  }
}

/**
 * The moves a row offers for its status. `quick` sit in the row (Start or Retry, then Done, the
 * row's primary); `more` wait behind the row's More button with Undo and Add or Edit notes.
 */
export function stepActions(step: RunbookStep): {
  quick: StepStatus[];
  more: StepStatus[];
} {
  switch (step.status) {
    case "not_started":
      return { quick: ["in_progress", "done"], more: ["skipped", "failed"] };
    case "in_progress":
      return { quick: ["done"], more: ["skipped", "failed"] };
    case "failed":
      return { quick: ["in_progress", "done"], more: ["skipped"] };
    case "done":
    case "skipped":
      return { quick: [], more: ["failed"] };
  }
}

/** The stamp that goes with the step's status: when it started, finished or failed. */
function stampOf(step: RunbookStep) {
  switch (step.status) {
    case "in_progress":
      return step.started;
    case "done":
    case "skipped":
      return step.completed;
    case "failed":
      return step.last_failed;
    default:
      return null;
  }
}

/**
 * Under the step's sentence: the status word, spoken only (the pill draws it), then when and who,
 * so assistive tech hears the row once, in place: "Done 21:42 · Sam Ops". On a wide screen when
 * and who are drawn in the stamp column instead, so here they are visually hidden; on a narrow
 * one this line shows them. "Failed earlier, resolved" and the reason always read here.
 */
export function StepStatusLine({ step }: { step: RunbookStep }) {
  const stamp = stampOf(step);
  const resolved = step.last_failed !== null && step.status !== "failed";
  const reason =
    step.status === "skipped" || step.status === "failed" ? step.status_reason : null;
  return (
    <div className="step-status" data-status={step.status}>
      <p className="step-status-line">
        <span className="sr-only">{STEP_STATUS_LABEL[step.status]} </span>
        <span className="step-status-stamp">
          {stamp ? (
            <>
              <time className="step-status-time" dateTime={stamp.at}>
                {formatStepStamp(stamp.at)}
              </time>
              <span aria-hidden="true"> · </span>
              <span className="step-status-who">{stamp.by.display_name}</span>
              {resolved && <span aria-hidden="true"> · </span>}
            </>
          ) : (
            // The system's "not yet" mark, as in a destination's "US —"; the word before it is
            // what is spoken.
            !resolved && (
              <span aria-hidden="true" className="step-status-none">
                —
              </span>
            )
          )}
        </span>
        {resolved && (
          <span className="step-status-resolved">failed earlier, resolved</span>
        )}
      </p>
      {reason && (
        <p className="step-status-reason">
          <span className="sr-only">Reason: </span>
          {reason}
        </p>
      )}
    </div>
  );
}

/**
 * When and who in their own column before the pill, so the night reads down the runbook like a
 * log. Drawn only: the line under the sentence is what assistive tech hears.
 */
export function StepStamp({ step }: { step: RunbookStep }) {
  const stamp = stampOf(step);
  const text = stamp ? `${formatStepStamp(stamp.at)} · ${stamp.by.display_name}` : null;
  return (
    <p className="step-stamp" aria-hidden="true" title={text ?? undefined}>
      {text ?? <span className="step-status-none">—</span>}
    </p>
  );
}

/**
 * The status word in a pill at the row's right, so a destination's progress reads down one column.
 * Hidden from assistive tech: the status line under the sentence already speaks the word.
 */
export function StepStatusPill({ status }: { status: StepStatus }) {
  return (
    <span className="step-pill" data-status={status} aria-hidden="true">
      {STEP_STATUS_LABEL[status]}
    </span>
  );
}

/** Three dots in a row, drawn: the row's More button. */
function MoreMark() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="currentColor"
    >
      <circle cx="4.5" cy="10" r="1.6" />
      <circle cx="10" cy="10" r="1.6" />
      <circle cx="15.5" cy="10" r="1.6" />
    </svg>
  );
}

type ReasonTarget = "skipped" | "failed";
type OpenForm =
  /** `from` is the status the form was opened on; null after a conflict showed the latest. */
  | { kind: "reason"; to: ReasonTarget; from: StepStatus | null }
  | { kind: "notes" }
  | null;

const REASON_COPY: Record<
  ReasonTarget,
  { verb: string; submit: string; pending: string; hint: string }
> = {
  skipped: {
    verb: "Skip",
    submit: "Skip step",
    pending: "Skipping",
    hint: "Why this step isn't needed this time.",
  },
  failed: {
    verb: "Fail",
    submit: "Mark failed",
    pending: "Saving",
    hint: "What went wrong, for whoever picks it up.",
  },
};

interface Options {
  version: string;
  step: RunbookStep;
  /** The viewer may change statuses: not before the release is marked ready. */
  canRecord: boolean;
  /** The viewer may write notes, which they can from Planning on. */
  canWriteNotes: boolean;
  /** The runbook is in edit mode, where the row's tools are for its structure instead. */
  editing: boolean;
}

/**
 * Release-night controls for one step row. The state (which form is open, its draft) lives here,
 * keyed by the row, so a refresh that changes other steps never touches it.
 *
 * Returns the row's status line, its stamp, status pill and actions for the right edge, and the
 * panel that opens under the row (More's choices, a reason form, the notes form, or a conflict
 * message).
 */
export function useStepStatusControl({
  version,
  step,
  canRecord,
  canWriteNotes,
  editing,
}: Options) {
  const client = useQueryClient();
  const notice = useReleaseNotice();
  const mutation = useChangeStepStatus(version);
  const [moreOpen, setMoreOpen] = useState(false);
  const [form, setForm] = useState<OpenForm>(null);
  const [notesKey, setNotesKey] = useState(0);
  const moreRef = useRef<HTMLButtonElement>(null);
  const moreRegionId = useId();
  // Armed as this row's own change is sent and disarmed if it fails, so focus follows the
  // person's action and never a refresh. Polling waits while the change is in flight, so the
  // status it sees change is this one.
  const focusAfterChange = useRef(false);
  const title = step.title;

  // The release went back to Planning (or locked) under an open reason form: there is nothing
  // left for it to send. A notes draft stays, since notes can still be saved in Planning.
  if (!canRecord && form?.kind === "reason") setForm(null);
  const recordable = useRef(canRecord);
  useLayoutEffect(() => {
    recordable.current = canRecord;
  }, [canRecord]);

  useEffect(() => {
    if (!focusAfterChange.current) return;
    focusAfterChange.current = false;
    // A finished step hands on to the next one still to do, so ticking down a destination is
    // one key per step, as in a spreadsheet.
    const finished = step.status === "done" || step.status === "skipped";
    const next = finished ? nextDone(moreRef.current) : null;
    const target = next ?? document.getElementById(doneId(step.id)) ?? moreRef.current;
    if (!target) return;
    // A bare focus() centres an off-screen target, leaping the page under the pointer; the
    // nearest edge keeps a keyboard user's place in view and moves a mouse user's page least.
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: "nearest" });
  }, [step.status, step.id]);

  // "Once this release is marked ready" stops being true the moment it is.
  const { reset } = mutation;
  const gated =
    mutation.error instanceof ApiError && mutation.error.code === "release_in_planning";
  const couldRecord = useRef(canRecord);
  useEffect(() => {
    if (canRecord && !couldRecord.current && gated) reset();
    couldRecord.current = canRecord;
  }, [canRecord, gated, reset]);

  const failure = mutation.error instanceof ApiError ? mutation.error : null;
  const reasonError = failure?.fields?.find((f) => f.field === "reason")?.message;
  const rowMessage = mutation.error && !reasonError ? errorMessage(mutation.error) : null;
  const busy = mutation.isPending;
  const formOpen = form !== null;

  /** `fromForm`: sent by the reason form, which keeps focus if the change is refused. */
  function change(to: StepStatus, from: StepStatus, reason?: string, fromForm = false) {
    if (mutation.isPending) return;
    notice.speak("");
    focusAfterChange.current = true;
    mutation.mutate(
      { stepId: step.id, from, to, ...(reason !== undefined ? { reason } : {}) },
      {
        onSuccess: ({ step: saved }) => {
          setForm(null);
          setMoreOpen(false);
          // Spoken only: the row's status line is what the eye reads.
          notice.speak(`${saved.title}: ${STEP_STATUS_LABEL[saved.status]}.`);
        },
        onError: (error) => {
          focusAfterChange.current = false;
          if (!(error instanceof ApiError && error.status === 409)) return;
          // The latest is on its way; a resubmit is a deliberate choice made after seeing it.
          setForm((open) => (open?.kind === "reason" ? { ...open, from: null } : open));
          // The latest may take away the button that was pressed; More stays in every state.
          if (!fromForm) moreRef.current?.focus();
        },
      },
    );
  }

  function openForm(next: OpenForm) {
    // Cleared as a form opens, so saving the same notes twice is announced twice.
    notice.speak("");
    if (!mutation.isPending) mutation.reset();
    setMoreOpen(false);
    setForm(next);
  }

  function closeForm() {
    setForm(null);
    if (!mutation.isPending) mutation.reset();
    queueMicrotask(() => moreRef.current?.focus());
  }

  const status = <StepStatusLine step={step} />;
  const pill = <StepStatusPill status={step.status} />;
  const stamp = <StepStamp step={step} />;
  // A conflict is news (someone else moved the step), not a failure, so it reads quietly; real
  // refusals (not allowed, read-only, forbidden, offline) keep the danger strip.
  const changed = failure?.code === "stale_row_version";
  const alert = rowMessage && (
    <div
      role="alert"
      className={changed ? "step-alert step-alert-changed" : "step-alert"}
    >
      <p>{rowMessage}</p>
    </div>
  );
  // A refusal that took the actions away (the release locked) still says why they went.
  if (!canRecord && !canWriteNotes)
    return {
      status,
      stamp,
      pill,
      actions: null,
      panel: alert || null,
    };

  const { quick, more } = canRecord ? stepActions(step) : { quick: [], more: [] };
  const undo = canRecord ? undoTarget(step) : null;
  // A form open in the row is the row's current action; the others wait for it.
  const held = busy || formOpen;

  const actions = editing ? null : (
    <>
      {quick.map((to) => {
        const primary = to === "done";
        const label = primary ? "Done" : step.status === "failed" ? "Retry" : "Start";
        return (
          <button
            key={to}
            type="button"
            id={primary ? doneId(step.id) : undefined}
            // The row's sentence names the step; out of context ("Done" in a list of buttons)
            // the name has to.
            aria-label={`${label}: ${title}`}
            className={
              primary
                ? "btn btn-step-done btn-small"
                : "btn btn-quiet btn-small btn-step-quick"
            }
            aria-disabled={held}
            data-held={formOpen ? "edit" : undefined}
            // Focus moves on to the next step's Done, so a held Enter must not tick down the list.
            onKeyDown={(event) => {
              if (event.repeat) event.preventDefault();
            }}
            onClick={() => {
              if (!held) change(to, step.status);
            }}
          >
            {label}
          </button>
        );
      })}
      <button
        type="button"
        ref={moreRef}
        id={moreId(step.id)}
        className="btn btn-quiet btn-small btn-icon"
        aria-label={`More actions for ${title}`}
        aria-expanded={moreOpen}
        aria-controls={moreOpen ? moreRegionId : undefined}
        aria-disabled={held}
        data-held={formOpen ? "edit" : undefined}
        onClick={() => {
          if (held) return;
          if (!mutation.isPending) mutation.reset();
          setMoreOpen((open) => !open);
        }}
      >
        <MoreMark />
      </button>
    </>
  );

  // Escape closes More from any of its choices, as on the confirm strips.
  const closeMoreOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setMoreOpen(false);
    moreRef.current?.focus();
  };

  let body: ReactNode = null;
  if (form?.kind === "reason") {
    body = (
      <StepReasonForm
        title={title}
        to={form.to}
        pending={busy}
        serverError={reasonError}
        onSubmit={(reason) => change(form.to, form.from ?? step.status, reason, true)}
        onCancel={closeForm}
        onFocusLost={() =>
          queueMicrotask(() => {
            // Only when the release took the form away; a saved change moves focus itself.
            if (!recordable.current && document.activeElement === document.body)
              moreRef.current?.focus();
          })
        }
      />
    );
  } else if (form?.kind === "notes") {
    body = (
      <StepNotesForm
        key={notesKey}
        version={version}
        step={step}
        onDone={closeForm}
        onSaved={() => {
          // Spoken only, like a tick: the notes in the row are what the eye reads.
          notice.speak(`Notes saved for ${title}.`);
          closeForm();
        }}
        onReload={() => {
          void client
            .refetchQueries({ queryKey: runbookKey(version), exact: true })
            .then(() => setNotesKey((k) => k + 1));
        }}
      />
    );
  } else if (moreOpen && !editing) {
    body = (
      <div
        id={moreRegionId}
        role="group"
        aria-label={`More actions for ${title}`}
        className="step-more"
      >
        {more.map((to) => (
          <button
            key={to}
            type="button"
            className="btn btn-quiet btn-small"
            onKeyDown={closeMoreOnEscape}
            onClick={() =>
              openForm({ kind: "reason", to: to as ReasonTarget, from: step.status })
            }
          >
            {REASON_COPY[to as ReasonTarget].verb}
          </button>
        ))}
        {undo && (
          <button
            type="button"
            className="btn btn-quiet btn-small"
            onKeyDown={closeMoreOnEscape}
            aria-disabled={busy}
            onClick={() => {
              if (!busy) change(undo, step.status);
            }}
          >
            Undo{" "}
            <span className="step-more-hint">
              {`back to ${STEP_STATUS_LABEL[undo].toLowerCase()}`}
            </span>
          </button>
        )}
        {/* Notes are written on the night, by whoever is running the step. */}
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onKeyDown={closeMoreOnEscape}
          onClick={() => openForm({ kind: "notes" })}
        >
          {step.notes_md.trim() ? "Edit notes" : "Add notes"}
        </button>
      </div>
    );
  }

  const panel =
    body || rowMessage ? (
      <>
        {alert}
        {body && (
          <div className={form ? "step-panel" : "step-panel step-panel-more"}>{body}</div>
        )}
      </>
    ) : null;

  return { status, stamp, pill, actions, panel };
}

interface ReasonFormProps {
  title: string;
  to: ReasonTarget;
  pending: boolean;
  /** The server's message for the reason, when it refused it. */
  serverError?: string;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
  /** The form went away with focus inside it. */
  onFocusLost: () => void;
}

/** A skip or a failure says why, typed in the row rather than a dialog. */
function StepReasonForm({
  title,
  to,
  pending,
  serverError,
  onSubmit,
  onCancel,
  onFocusLost,
}: ReasonFormProps) {
  const copy = REASON_COPY[to];
  const [reason, setReason] = useState("");
  // Going back to planning takes this form away, so it waits for a typed reason.
  useReleaseDraft(reason.trim() !== "");
  const [invalid, setInvalid] = useState(false);
  const reasonRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const focusLost = useRef(onFocusLost);
  useEffect(() => {
    focusLost.current = onFocusLost;
  });
  // Layout cleanup runs while the form is still in the document, so it can see focus going.
  useLayoutEffect(() => {
    const el = formRef.current;
    return () => {
      if (el?.contains(document.activeElement)) focusLost.current();
    };
  }, []);

  // Opened on demand, so the reason is where attention lands.
  useEffect(() => reasonRef.current?.focus(), []);
  useEffect(() => {
    if (serverError) reasonRef.current?.focus();
  }, [serverError]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const trimmed = reason.trim();
    if (!trimmed || trimmed.length > REASON_MAX) {
      setInvalid(true);
      reasonRef.current?.focus();
      return;
    }
    setInvalid(false);
    onSubmit(trimmed);
  }

  return (
    <form
      ref={formRef}
      aria-label={`${copy.verb} ${title}`}
      onSubmit={submit}
      noValidate
      className="form step-reason-form"
    >
      <Field
        label="Reason"
        name="reason"
        ref={reasonRef}
        autoComplete="off"
        required
        maxLength={REASON_MAX}
        hint={copy.hint}
        value={reason}
        onKeyDown={(event) => {
          // Escape answers the form the safe way, as on the confirm strips.
          if (event.key !== "Escape") return;
          event.stopPropagation();
          onCancel();
        }}
        onChange={(event) => {
          setReason(event.target.value);
          if (invalid && event.target.value.trim()) setInvalid(false);
        }}
        error={invalid ? REASON_MESSAGE : serverError}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-small"
          aria-disabled={pending}
        >
          {pending ? copy.pending : copy.submit}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
