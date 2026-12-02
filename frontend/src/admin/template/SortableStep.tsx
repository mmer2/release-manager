import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Markdown } from "../../app/Markdown";
import type { TemplateStep } from "./api";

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
  step: TemplateStep;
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
  } = useSortable({ id: step.id, disabled: held });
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
      <div className="step-row">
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
        <div className="step-body">
          <h3 className="step-title">{step.title}</h3>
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
        <div className="step-actions">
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
          <button
            type="button"
            id={removeId(step.id)}
            className="btn btn-danger-quiet btn-small"
            aria-label={`Remove ${step.title}`}
            aria-disabled={held || confirming}
            aria-describedby={heldCaptionId}
            data-held={heldCaptionId ? "edit" : undefined}
            onClick={() => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (globalThis as any).process?.stderr?.write(
                `APPDBG remove-click held=${held} confirming=${confirming}\n`,
              );
              if (!held && !confirming) onRemove();
            }}
          >
            Remove
          </button>
        </div>
      </div>
      {confirming && (
        <RemoveQuestion
          title={step.title}
          removing={removing}
          onConfirm={onConfirmRemove}
          onKeep={onKeep}
        />
      )}
      {children}
    </li>
  );
}

interface RemoveQuestionProps {
  title: string;
  removing: boolean;
  onConfirm: () => void;
  onKeep: () => void;
}

/** Asks once, in a strip under the row. Removal is permanent for the template. */
function RemoveQuestion({ title, removing, onConfirm, onKeep }: RemoveQuestionProps) {
  const keepRef = useRef<HTMLButtonElement>(null);
  // Keep is the safe answer, so it is where focus lands.
  useEffect(() => keepRef.current?.focus(), []);
  // Escape answers the question the safe way, from either button.
  const keepOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    onKeep();
  };
  return (
    <div className="step-confirm" role="group" aria-label={`Remove ${title}`}>
      <p className="confirm-text">{`Remove "${title}" from the template?`}</p>
      <div className="step-confirm-buttons">
        <button
          type="button"
          className="btn btn-danger btn-small"
          aria-disabled={removing}
          onKeyDown={keepOnEscape}
          onClick={() => {
            if (!removing) onConfirm();
          }}
        >
          {removing ? "Removing" : "Remove"}
        </button>
        <button
          type="button"
          ref={keepRef}
          className="btn btn-quiet btn-small"
          onClick={onKeep}
          onKeyDown={keepOnEscape}
        >
          Keep
        </button>
      </div>
    </div>
  );
}
