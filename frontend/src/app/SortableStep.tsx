import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ConfirmStrip } from "./ConfirmStrip";
import { Markdown } from "./Markdown";

/** What a step row shows; template and release runbook steps both have it. */
export interface StepRowData {
  id: string;
  title: string;
  instructions_md: string;
  notes_md: string;
}

// Past roughly six rendered lines the list stops being scannable, so longer instructions fold to
// six (the 6lh max-height in base.css). Only fold when that hides a real amount: cutting one
// line off would just add a click.
const FOLD_AFTER_LINES = 6;

/** Whether the rendered instructions run past the fold, re-measured as the column width changes. */
function useRunsLong(ref: RefObject<HTMLDivElement | null>, source: string) {
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const line = parseFloat(getComputedStyle(el).lineHeight);
      // Without layout (jsdom) there is no line height and nothing to fold.
      setLong(
        Number.isFinite(line) && line > 0 && el.scrollHeight > line * FOLD_AFTER_LINES,
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, source]);
  return long;
}

export const handleId = (id: string) => `reorder-${id}`;
export const editId = (id: string) => `edit-${id}`;
export const removeId = (id: string) => `remove-${id}`;

/** A small pointer travel before a drag starts, so a click on the handle stays a click. */
export function useStepSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

/** Vertical move mark: a stem with a chevron at each end, drawn in the ink stroke. */
function ReorderMark() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10 3.5v13" />
      <path d="M6.5 7 10 3.5 13.5 7" />
      <path d="M6.5 13 10 16.5 13.5 13" />
    </svg>
  );
}

interface Props {
  step: StepRowData;
  /** Shows the drag handle; without it the row is fixed in place. */
  reorderable?: boolean;
  /** Shows Edit and Remove. */
  changeable?: boolean;
  /** Shows Remove beside Edit; a step that has run can't be removed. */
  removable?: boolean;
  /** The step's status line, read under its sentence (release runbooks). */
  status?: ReactNode;
  /** Further actions at the row's right edge, such as a release step's status buttons. */
  actions?: ReactNode;
  /** A muted line under the title, such as where the step came from. */
  meta?: ReactNode;
  /** The remove question, e.g. 'Remove "Smoke test" from the template?' */
  removeQuestion: string;
  /** Dragging is blocked (unsaved edits or a write in flight). */
  held: boolean;
  /** Id of the caption saying why, while it is shown. */
  heldCaptionId?: string;
  expanded: boolean;
  onEdit: () => void;
  /** The row's actions show the remove question instead of Edit and Remove. */
  confirming: boolean;
  removing: boolean;
  onRemove: () => void;
  onConfirmRemove: () => void;
  onKeep: () => void;
  /** The inline edit panel, when this step's form is open. */
  children?: ReactNode;
}

export function SortableStep({
  step,
  reorderable = true,
  changeable = true,
  removable = true,
  status,
  actions,
  meta,
  removeQuestion,
  held,
  heldCaptionId,
  expanded,
  onEdit,
  confirming,
  removing,
  onRemove,
  onConfirmRemove,
  onKeep,
  children,
}: Props) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: step.id, disabled: held || !reorderable });
  const [open, setOpen] = useState(false);
  const instructionsId = useId();
  const instructionsRef = useRef<HTMLDivElement>(null);
  const long = useRunsLong(instructionsRef, step.instructions_md);
  const collapsed = long && !open;

  const describedBy = [attributes["aria-describedby"], heldCaptionId]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      ref={setNodeRef}
      className={isDragging ? "step step-dragging" : "step"}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <div className={reorderable ? "step-row" : "step-row step-row-fixed"}>
        {reorderable && (
          <button
            type="button"
            id={handleId(step.id)}
            ref={setActivatorNodeRef}
            className="step-handle"
            {...attributes}
            {...listeners}
            aria-label={`Reorder ${step.title}`}
            aria-describedby={describedBy || undefined}
            // Held by unsaved edits, as opposed to a write in flight.
            data-held={heldCaptionId ? "edit" : undefined}
          >
            <ReorderMark />
          </button>
        )}
        <div className="step-body">
          <h3 className="step-title">{step.title}</h3>
          {status}
          {meta && <p className="step-meta">{meta}</p>}
          {step.instructions_md.trim() && (
            <div
              id={instructionsId}
              ref={instructionsRef}
              className={
                collapsed ? "step-instructions is-collapsed" : "step-instructions"
              }
              // The clipped tail must not take focus or be read while it is hidden.
              inert={collapsed}
            >
              <Markdown source={step.instructions_md} />
            </div>
          )}
          {long && (
            <button
              type="button"
              className="btn-text"
              aria-expanded={open}
              aria-controls={instructionsId}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? "Hide instructions" : "Show instructions"}
            </button>
          )}
          {step.notes_md.trim() && <p className="step-notes">Has notes</p>}
        </div>
        {/* The actions stay put while the question is open, so the row never reflows. */}
        {(changeable || actions) && (
          <div className="step-actions">
            {actions}
            {changeable && (
              <button
                type="button"
                id={editId(step.id)}
                className="btn btn-quiet btn-small"
                aria-expanded={expanded}
                // Held like Remove: switching forms would drop unsaved edits, and a pending write
                // must finish before another starts.
                aria-disabled={held || confirming}
                aria-describedby={heldCaptionId}
                data-held={heldCaptionId ? "edit" : undefined}
                onClick={() => {
                  if (!held && !confirming) onEdit();
                }}
              >
                Edit
              </button>
            )}
            {changeable && removable && (
              <button
                type="button"
                id={removeId(step.id)}
                className="btn btn-danger-quiet btn-small"
                aria-label={`Remove ${step.title}`}
                aria-disabled={held || confirming}
                aria-describedby={heldCaptionId}
                data-held={heldCaptionId ? "edit" : undefined}
                onClick={() => {
                  if (!held && !confirming) onRemove();
                }}
              >
                Remove
              </button>
            )}
          </div>
        )}
      </div>
      {confirming && (
        <ConfirmStrip
          label={`Remove ${step.title}`}
          question={removeQuestion}
          busy={removing}
          onConfirm={onConfirmRemove}
          onKeep={onKeep}
        />
      )}
      {children}
    </li>
  );
}
