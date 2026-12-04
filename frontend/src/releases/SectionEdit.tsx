import { useEffect, useRef, useState, type RefObject } from "react";

/** Tells the section whether a form has unsaved changes, and that it has none once it closes. */
export function useReportDirty(
  dirty: boolean,
  onDirtyChange: ((dirty: boolean) => void) | undefined,
) {
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
}

/**
 * A section's edit mode: its tools stay hidden until the person asks for them. Done returns focus
 * to the toggle, since the controls it was among are gone.
 */
export function useEditMode() {
  const [editing, setEditing] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  function finish() {
    setEditing(false);
    queueMicrotask(() => toggleRef.current?.focus());
  }
  return { editing, setEditing, finish, toggleRef };
}

interface ToggleProps {
  /** What is edited, for the accessible name: "components" reads "Edit components". */
  noun: string;
  /** The visible text at rest; the accessible name always carries the noun. */
  text?: string;
  editing: boolean;
  /** A form in the section has unsaved changes, so Done waits for Save or Cancel. */
  held: boolean;
  heldCaptionId?: string;
  /** The region the tools appear in. */
  controlsId: string;
  toggleRef?: RefObject<HTMLButtonElement | null>;
  id?: string;
  onEdit: () => void;
  onDone: () => void;
}

/**
 * What a held control carries: it stays focusable and says why it waits, so a click can't swap
 * out a form that has unsaved changes. Its onClick must check `held` too.
 */
export function heldProps(held: boolean, captionId: string, busy = false) {
  return {
    "aria-disabled": held || busy || undefined,
    "aria-describedby": held ? captionId : undefined,
    "data-held": held ? "edit" : undefined,
  } as const;
}

/** The one quiet Edit / Done button a section shows in its heading row. */
export function EditToggle({
  noun,
  text = "Edit",
  editing,
  held,
  heldCaptionId,
  controlsId,
  toggleRef,
  id,
  onEdit,
  onDone,
}: ToggleProps) {
  const holding = editing && held;
  return (
    <button
      type="button"
      ref={toggleRef}
      id={id}
      className="btn btn-quiet btn-small section-edit"
      aria-label={editing ? `Done editing ${noun}` : `Edit ${noun}`}
      aria-expanded={editing}
      aria-controls={controlsId}
      aria-disabled={holding || undefined}
      aria-describedby={holding ? heldCaptionId : undefined}
      data-held={holding ? "edit" : undefined}
      onClick={() => {
        if (!editing) onEdit();
        else if (!held) onDone();
      }}
    >
      {editing ? "Done" : text}
    </button>
  );
}
