import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type Ref,
} from "react";
import { ApiError } from "../../api/client";
import { Field, SelectField } from "../../app/Field";
import { errorMessage } from "../../app/format";
import { Markdown } from "../../app/Markdown";
import {
  useCreateStep,
  useDeleteStep,
  useUpdateStep,
  type TemplatePhase,
  type TemplateStep,
} from "./api";

export const PHASE_LABEL: Record<TemplatePhase, string> = {
  pre_deployment: "Pre-deployment",
  post_deployment: "Post-deployment",
};
const PHASES: TemplatePhase[] = ["pre_deployment", "post_deployment"];

const TITLE_MESSAGE = "Use 1–200 characters.";
// A plain string rendered as text, so the braces stay literal.
const INSTRUCTIONS_HINT = "Use {{release.version}} for the release's version.";

type Tab = "write" | "preview";
const TABS: { id: Tab; label: string }[] = [
  { id: "write", label: "Write" },
  { id: "preview", label: "Preview" },
];

interface MarkdownFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  rows: number;
  textareaRef?: Ref<HTMLTextAreaElement>;
}

/** Markdown source with a Write/Preview tablist; the preview is the same renderer the runbook uses. */
function MarkdownField({
  label,
  value,
  onChange,
  hint,
  error,
  rows,
  textareaRef,
}: MarkdownFieldProps) {
  const id = useId();
  const [tab, setTab] = useState<Tab>("write");
  const [seenError, setSeenError] = useState(error);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({
    write: null,
    preview: null,
  });

  // A new error must be fixable where it is shown, so it brings the source back in view. Adjusted
  // during render (not in an effect) so the textarea is visible in the same commit that focuses it.
  if (error !== seenError) {
    setSeenError(error);
    if (error) setTab("write");
  }

  const tabId = (t: Tab) => `${id}-tab-${t}`;
  const panelId = (t: Tab) => `${id}-panel-${t}`;
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
      .filter(Boolean)
      .join(" ") || undefined;

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const index = TABS.findIndex((t) => t.id === tab);
    const next =
      event.key === "ArrowRight"
        ? TABS[(index + 1) % TABS.length]
        : event.key === "ArrowLeft"
          ? TABS[(index - 1 + TABS.length) % TABS.length]
          : event.key === "Home"
            ? TABS[0]
            : event.key === "End"
              ? TABS[TABS.length - 1]
              : null;
    if (!next) return;
    event.preventDefault();
    setTab(next.id);
    tabRefs.current[next.id]?.focus();
  }

  return (
    <div className="field md-field">
      <div className="md-field-head">
        <label htmlFor={`${id}-source`}>{label}</label>
        <div role="tablist" aria-label={`${label} view`} className="md-tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={tabId(t.id)}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              aria-selected={tab === t.id}
              aria-controls={panelId(t.id)}
              tabIndex={tab === t.id ? 0 : -1}
              className="md-tab"
              onClick={() => setTab(t.id)}
              onKeyDown={onTabKeyDown}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div
        role="tabpanel"
        id={panelId("write")}
        aria-labelledby={tabId("write")}
        hidden={tab !== "write"}
      >
        <textarea
          id={`${id}-source`}
          ref={textareaRef}
          rows={rows}
          value={value}
          spellCheck
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      <div
        role="tabpanel"
        id={panelId("preview")}
        aria-labelledby={tabId("preview")}
        hidden={tab !== "preview"}
        className="md-preview"
      >
        {value.trim() ? (
          <Markdown source={value} />
        ) : (
          <p className="md-preview-empty">Nothing to preview.</p>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

interface PhaseChoiceProps {
  value: TemplatePhase;
  onChange: (phase: TemplatePhase) => void;
  hint?: string;
}

function PhaseChoice({ value, onChange, hint }: PhaseChoiceProps) {
  const id = useId();
  return (
    <div className="field">
      <span id={`${id}-label`} className="field-label">
        Phase
      </span>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="radio-row"
      >
        {PHASES.map((phase) => (
          <label key={phase} className="radio">
            <input
              type="radio"
              name={`${id}-phase`}
              value={phase}
              checked={value === phase}
              onChange={() => onChange(phase)}
            />
            {PHASE_LABEL[phase]}
          </label>
        ))}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
    </div>
  );
}

interface Props {
  /** Omit to add a new step; pass one to edit it. */
  step?: TemplateStep;
  /** The phase a new step starts in: the section whose add button opened the form. */
  phase: TemplatePhase;
  /** The whole template, for the Place after choice. */
  steps: TemplateStep[];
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
  phase: initialPhase,
  steps,
  onAdded,
  onSaved,
  onDone,
  onReload,
  onDirtyChange,
}: Props) {
  const create = useCreateStep();
  const update = useUpdateStep();
  const mutation = step ? update : create;
  const [title, setTitle] = useState(step?.title ?? "");
  const [instructions, setInstructions] = useState(step?.instructions_md ?? "");
  const [notes, setNotes] = useState(step?.notes_md ?? "");
  const [phase, setPhase] = useState<TemplatePhase>(step?.phase ?? initialPhase);
  const [afterId, setAfterId] = useState("");
  const [titleBlank, setTitleBlank] = useState(false);

  const titleRef = useRef<HTMLInputElement>(null);
  const instructionsRef = useRef<HTMLTextAreaElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const afterRef = useRef<HTMLSelectElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  // The panel opens on demand, so the first field is where attention should land.
  useEffect(() => titleRef.current?.focus(), []);

  const dirty = step
    ? title !== step.title ||
      instructions !== step.instructions_md ||
      notes !== step.notes_md ||
      phase !== step.phase
    : title.trim() !== "" || instructions !== "" || notes !== "";
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const failure = mutation.error instanceof ApiError ? mutation.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const errors = {
    title: titleBlank ? TITLE_MESSAGE : fieldMessage("title"),
    instructions: fieldMessage("instructions_md"),
    notes: fieldMessage("notes_md"),
    after: fieldMessage("after_step_id"),
  };
  const hasFieldError = Object.values(errors).some(Boolean);
  const formMessage =
    mutation.error && !hasFieldError ? errorMessage(mutation.error) : null;

  // Land on the first thing that needs fixing once the server (or the blank check) says so.
  useEffect(() => {
    if (!mutation.error && !titleBlank) return;
    const target = errors.title
      ? titleRef.current
      : errors.instructions
        ? instructionsRef.current
        : errors.notes
          ? notesRef.current
          : errors.after
            ? afterRef.current
            : alertRef.current;
    target?.focus();
    // Only a new failure should move focus, not every keystroke while one is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mutation.error, titleBlank]);

  const placeOptions = steps.filter((s) => s.phase === phase);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    if (!title.trim()) {
      mutation.reset();
      setTitleBlank(true);
      return;
    }
    setTitleBlank(false);

    if (!step) {
      create.mutate(
        {
          phase,
          title: title.trim(),
          instructions_md: instructions,
          notes_md: notes,
          ...(afterId ? { after_step_id: afterId } : {}),
        },
        { onSuccess: onAdded },
      );
      return;
    }
    const changed = {
      title: title.trim() !== step.title ? title.trim() : undefined,
      instructions_md: instructions !== step.instructions_md ? instructions : undefined,
      notes_md: notes !== step.notes_md ? notes : undefined,
      phase: phase !== step.phase ? phase : undefined,
    };
    if (Object.values(changed).every((v) => v === undefined)) {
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
      {formMessage && (
        <div role="alert" className="form-alert session-error">
          <p tabIndex={-1} ref={alertRef}>
            {formMessage}
          </p>
          {failure?.code === "stale_row_version" && onReload && (
            <button type="button" className="btn btn-quiet" onClick={onReload}>
              Reload
            </button>
          )}
        </div>
      )}
      <Field
        label="Title"
        name="title"
        autoComplete="off"
        required
        ref={titleRef}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          if (titleBlank && e.target.value.trim()) setTitleBlank(false);
        }}
        error={errors.title}
      />
      <MarkdownField
        label="Instructions"
        rows={7}
        value={instructions}
        onChange={setInstructions}
        hint={INSTRUCTIONS_HINT}
        error={errors.instructions}
        textareaRef={instructionsRef}
      />
      <MarkdownField
        label="Notes"
        rows={3}
        value={notes}
        onChange={setNotes}
        error={errors.notes}
        textareaRef={notesRef}
      />
      <div className="step-form-placement">
        <PhaseChoice
          value={phase}
          onChange={(next) => {
            setPhase(next);
            // A step can only follow one in its own phase.
            setAfterId("");
          }}
          hint={step ? "Moves the step to the end of that phase." : undefined}
        />
        {!step && (
          <SelectField
            label="Place after"
            name="after_step_id"
            ref={afterRef}
            value={afterId}
            onChange={(e) => setAfterId(e.target.value)}
            error={errors.after}
          >
            <option value="">At the end</option>
            {placeOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </SelectField>
        )}
      </div>
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={mutation.isPending}
        >
          {mutation.isPending ? "Saving" : "Save"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

interface RemoveProps {
  step: TemplateStep;
  /** The edit form holds changes that removing would silently discard. */
  dirty: boolean;
  busy: boolean;
  onRemoved: () => void;
  onReload: () => void;
}

/**
 * Remove sits apart from Save/Cancel and asks once, in place. Removal is permanent for the template
 * (releases keep their own copies), so it is a danger action, held while the form has edits.
 */
export function RemoveStepGroup({ step, dirty, busy, onRemoved, onReload }: RemoveProps) {
  const remove = useDeleteStep();
  const [confirming, setConfirming] = useState(false);
  const captionId = useId();
  const removeRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const held = dirty || busy;

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  function keep() {
    setConfirming(false);
    remove.reset();
    queueMicrotask(() => removeRef.current?.focus());
  }

  const failure = remove.error instanceof ApiError ? remove.error : null;

  return (
    <div className="danger-group" role="group" aria-label={`Actions for ${step.title}`}>
      {remove.error && (
        <div role="alert" className="form-alert session-error danger-alert">
          <p>{errorMessage(remove.error)}</p>
          {failure?.code === "stale_row_version" && (
            <button type="button" className="btn btn-quiet" onClick={onReload}>
              Reload
            </button>
          )}
        </div>
      )}
      {confirming ? (
        <>
          <p className="confirm-text">{`Remove "${step.title}" from the template?`}</p>
          <button
            type="button"
            ref={confirmRef}
            className="btn btn-danger btn-small"
            aria-disabled={remove.isPending}
            onClick={() => {
              if (remove.isPending) return;
              remove.mutate(
                { id: step.id, row_version: step.row_version },
                { onSuccess: onRemoved },
              );
            }}
          >
            {remove.isPending ? "Removing" : "Remove"}
          </button>
          <button type="button" className="btn btn-quiet btn-small" onClick={keep}>
            Keep
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            ref={removeRef}
            className="btn btn-danger-quiet btn-small"
            aria-disabled={held}
            aria-describedby={dirty ? captionId : undefined}
            onClick={() => {
              if (held) return;
              setConfirming(true);
            }}
          >
            Remove step
          </button>
          {dirty && (
            <p id={captionId} className="field-hint">
              Save or cancel your changes first.
            </p>
          )}
        </>
      )}
    </div>
  );
}
