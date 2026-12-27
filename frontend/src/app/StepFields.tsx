import { useEffect, useRef, useState, type RefObject } from "react";
import { ApiError } from "../api/client";
import { Field } from "./Field";
import { errorMessage } from "./format";
import { MarkdownField } from "./MarkdownField";

const TITLE_MESSAGE = "Use 1–200 characters.";

export interface StepText {
  title: string;
  instructions_md: string;
}

/** A further field a form adds after the step text, in the order focus should visit it. */
export interface ExtraField {
  error?: string;
  ref: RefObject<HTMLElement | null>;
}

interface Options {
  /** The step being edited; omit when adding. */
  step?: StepText;
  /** The form's last failed write, if any. */
  error: Error | null;
  /** Unsaved input outside the step text, such as unticked destinations. */
  extraDirty?: boolean;
  extraFields?: ExtraField[];
  onDirtyChange?: (dirty: boolean) => void;
}

/**
 * The draft behind a step form: title and instructions, whether they hold unsaved input,
 * the field errors the server (or the blank-title check) gave, and focus on the first of them.
 */
export function useStepDraft({
  step,
  error,
  extraDirty = false,
  extraFields = [],
  onDirtyChange,
}: Options) {
  const [title, setTitle] = useState(step?.title ?? "");
  const [instructions, setInstructions] = useState(step?.instructions_md ?? "");
  const [titleBlank, setTitleBlank] = useState(false);

  const titleRef = useRef<HTMLInputElement>(null);
  const instructionsRef = useRef<HTMLTextAreaElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  // The panel opens on demand, so the first field is where attention should land.
  useEffect(() => titleRef.current?.focus(), []);

  const dirty =
    extraDirty ||
    (step
      ? title !== step.title || instructions !== step.instructions_md
      : title.trim() !== "" || instructions !== "");
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const failure = error instanceof ApiError ? error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const errors = {
    title: titleBlank ? TITLE_MESSAGE : fieldMessage("title"),
    instructions: fieldMessage("instructions_md"),
  };
  const hasFieldError =
    Object.values(errors).some(Boolean) || extraFields.some((f) => f.error);
  const formMessage = error && !hasFieldError ? errorMessage(error) : null;

  // Land on the first thing that needs fixing once the server (or the blank check) says so.
  useEffect(() => {
    if (!error && !titleBlank) return;
    const order: [string | undefined, RefObject<HTMLElement | null>][] = [
      [errors.title, titleRef],
      [errors.instructions, instructionsRef],
      ...extraFields.map((f): [string | undefined, RefObject<HTMLElement | null>] => [
        f.error,
        f.ref,
      ]),
    ];
    const target = order.find(([message]) => message)?.[1] ?? alertRef;
    target.current?.focus();
    // Only a new failure should move focus, not every keystroke while one is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, titleBlank]);

  /** False, and the title flagged, when it is blank; the caller then skips the write. */
  function checkTitle(): boolean {
    const ok = title.trim() !== "";
    setTitleBlank(!ok);
    return ok;
  }

  /** The fields that differ from the step, or null when nothing does. */
  function changes(): Partial<StepText> | null {
    if (!step) return null;
    const changed = {
      title: title.trim() !== step.title ? title.trim() : undefined,
      instructions_md: instructions !== step.instructions_md ? instructions : undefined,
    };
    return Object.values(changed).every((v) => v === undefined) ? null : changed;
  }

  return {
    title,
    setTitle,
    instructions,
    setInstructions,
    titleBlank,
    setTitleBlank,
    errors,
    failure,
    formMessage,
    titleRef,
    instructionsRef,
    alertRef,
    checkTitle,
    changes,
    text: (): StepText => ({
      title: title.trim(),
      instructions_md: instructions,
    }),
  };
}

export type StepDraft = ReturnType<typeof useStepDraft>;

interface FieldsProps {
  draft: StepDraft;
  /** Shown under Instructions, e.g. which placeholders the text may use. */
  instructionsHint?: string;
  /** Leave Title and Instructions out: the caller offers something else to change. */
  hideText?: boolean;
  /** Close the form and refetch, offered when the step changed underneath the editor. */
  onReload?: () => void;
}

/**
 * The form-level alert, then Title and Instructions, as every step form lays them out. Notes are
 * not here: they are what the person running the step writes down on the night.
 */
export function StepFields({
  draft,
  instructionsHint,
  hideText = false,
  onReload,
}: FieldsProps) {
  const { errors, titleRef, instructionsRef, alertRef } = draft;
  return (
    <>
      {draft.formMessage && (
        <div role="alert" className="form-alert session-error">
          <p tabIndex={-1} ref={alertRef}>
            {draft.formMessage}
          </p>
          {draft.failure?.code === "stale_row_version" && onReload && (
            <button type="button" className="btn btn-quiet" onClick={onReload}>
              Reload
            </button>
          )}
        </div>
      )}
      {!hideText && (
        <>
          <Field
            label="Title"
            name="title"
            autoComplete="off"
            required
            ref={titleRef}
            value={draft.title}
            onChange={(e) => {
              draft.setTitle(e.target.value);
              if (draft.titleBlank && e.target.value.trim()) draft.setTitleBlank(false);
            }}
            error={errors.title}
          />
          <MarkdownField
            label="Instructions"
            rows={7}
            value={draft.instructions}
            onChange={draft.setInstructions}
            hint={instructionsHint}
            error={errors.instructions}
            textareaRef={instructionsRef}
          />
        </>
      )}
    </>
  );
}

interface ActionsProps {
  pending: boolean;
  onCancel: () => void;
}

/** Save and Cancel; Save stays focusable while saving so focus is not lost. */
export function StepFormActions({ pending, onCancel }: ActionsProps) {
  return (
    <div className="form-actions">
      <button type="submit" className="btn btn-primary" aria-disabled={pending}>
        {pending ? "Saving" : "Save"}
      </button>
      <button type="button" className="btn btn-quiet" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
