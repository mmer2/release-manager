import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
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

interface FoldedMarkdownProps {
  source: string;
  /** What the fold button names: "instructions", "notes". */
  noun: string;
  /** Show it all: the reader already asked to see it. */
  whole?: boolean;
}

/**
 * Markdown that folds to about six lines when it runs long, behind a "Show …" text button; the
 * hidden tail is inert until opened.
 */
function FoldedMarkdown({ source, noun, whole = false }: FoldedMarkdownProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const long = useRunsLong(ref, source) && !whole;
  const collapsed = long && !open;
  return (
    <>
      <div
        id={id}
        ref={ref}
        className={collapsed ? "step-instructions is-collapsed" : "step-instructions"}
        // The clipped tail must not take focus or be read while it is hidden.
        inert={collapsed}
      >
        <Markdown source={source} />
      </div>
      {long && (
        <button
          type="button"
          className="btn-text"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? `Hide ${noun}` : `Show ${noun}`}
        </button>
      )}
    </>
  );
}

/**
 * Whether a step's instructions show, and the toggle a finished step (`fold`) offers instead.
 * Finishing a step folds them again, even if they were opened by hand before.
 */
function useInstructionsFold(fold: boolean) {
  const groupId = useId();
  const [shown, setShown] = useState(false);
  const [wasFolded, setWasFolded] = useState(fold);
  if (fold !== wasFolded) {
    setWasFolded(fold);
    if (fold) setShown(false);
  }
  const toggle = fold ? (
    <button
      type="button"
      className="btn-text"
      aria-expanded={shown}
      aria-controls={shown ? groupId : undefined}
      onClick={() => setShown((v) => !v)}
    >
      {shown ? "Hide instructions" : "Show instructions"}
    </button>
  ) : null;
  return { open: !fold || shown, groupId, toggle };
}

/**
 * A step's instructions under a small caption on a stone block, so they never read as part of
 * the status record above them.
 */
function StepInstructions({
  id,
  source,
  whole,
}: {
  id: string;
  source: string;
  whole: boolean;
}) {
  const captionId = useId();
  return (
    <div
      id={id}
      className="step-instructions-group"
      role="group"
      aria-labelledby={captionId}
    >
      <p id={captionId} className="step-instructions-caption">
        Instructions
      </p>
      <div className="step-instructions-block">
        {/* Opened by hand on a finished step: one button, not a second fold inside. */}
        <FoldedMarkdown source={source} noun="instructions" whole={whole} />
      </div>
    </div>
  );
}

/** A release step's notes, read in full on the night under a small caption. */
function StepNotes({ source }: { source: string }) {
  const captionId = useId();
  return (
    <div className="step-notes-body" role="group" aria-labelledby={captionId}>
      <p id={captionId} className="step-notes-caption">
        Notes
      </p>
      <FoldedMarkdown source={source} noun="notes" />
    </div>
  );
}

export const handleId = (id: string) => `reorder-${id}`;
export const editId = (id: string) => `edit-${id}`;
export const removeId = (id: string) => `remove-${id}`;

/**
 * dnd-kit's keyboard move lines the carried step's top (or bottom) edge up with the step it moves
 * past, and the lists then pick the closest centre. Past a much taller step that centre belongs
 * to the step beyond it, so one arrow press skipped a step. Centring the carried step on the
 * step it moves to makes that step the closest centre, so each press moves exactly one place.
 */
export const stepKeyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const next = sortableKeyboardCoordinates(event, args);
  const { collisionRect, droppableRects } = args.context;
  if (!next || !collisionRect) return next;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  // The step dnd-kit aimed at: its top meets the carried top, or its bottom the carried bottom.
  for (const rect of droppableRects.values()) {
    const aimed =
      near(rect.left, next.x) &&
      (near(rect.top, next.y) || near(rect.bottom, next.y + collisionRect.height));
    if (aimed) {
      return { x: next.x, y: rect.top + rect.height / 2 - collisionRect.height / 2 };
    }
  }
  return next;
};

/** A small pointer travel before a drag starts, so a click on the handle stays a click. */
export function useStepSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: stepKeyboardCoordinates }),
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
  /** The step's status pill, at the right just before the actions (release runbooks). */
  pill?: ReactNode;
  /** Further actions at the row's right edge, such as a release step's status buttons. */
  actions?: ReactNode;
  /**
   * Hold the actions' widest width on every row, even one with fewer or no buttons, so the pills
   * line up in one column and a status change never moves the buttons.
   */
  reserveActions?: boolean;
  /**
   * Whether notes show: `full` renders them under the instructions (a release runbook, read on
   * the night). The template has none: notes are written on the night.
   */
  notes?: "none" | "full";
  /** The row's way to write notes, such as an "Add notes" link (release runbooks). */
  notesAction?: ReactNode;
  /** When and who, in its own column before the pill (release runbooks). */
  stamp?: ReactNode;
  /** A finished step: its instructions wait behind "Show instructions" (release runbooks). */
  foldInstructions?: boolean;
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
  pill,
  actions,
  reserveActions = false,
  notes = "none",
  notesAction,
  stamp,
  foldInstructions = false,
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
  const hasInstructions = step.instructions_md.trim() !== "";
  const instructions = useInstructionsFold(foldInstructions);
  const instructionsToggle = hasInstructions ? instructions.toggle : null;
  const describedBy = [attributes["aria-describedby"], heldCaptionId]
    .filter(Boolean)
    .join(" ");

  // The actions stay put while the question is open, so the row never reflows.
  const actionCell = (changeable || actions || reserveActions) && (
    <div
      className={reserveActions ? "step-actions step-actions-reserved" : "step-actions"}
    >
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
  );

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
          {hasInstructions && instructions.open && (
            <StepInstructions
              id={instructions.groupId}
              source={step.instructions_md}
              whole={foldInstructions}
            />
          )}
          {notes === "full" && step.notes_md.trim() && (
            <StepNotes source={step.notes_md} />
          )}
          {(instructionsToggle || notesAction) && (
            <div className="step-links">
              {instructionsToggle}
              {notesAction}
            </div>
          )}
        </div>
        {pill ? (
          <div className="step-end">
            {stamp}
            {pill}
            {actionCell}
          </div>
        ) : (
          actionCell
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
