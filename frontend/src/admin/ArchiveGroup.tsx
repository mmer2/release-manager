import { useId } from "react";

interface Props {
  name: string;
  isActive: boolean;
  busy: boolean;
  /** The edit form holds changes that Archive/Restore would silently discard. */
  dirty: boolean;
  onToggle: () => void;
}

/**
 * Archive/Restore for a catalogue row, kept apart from Save/Cancel. It is reversible, so it is an
 * ordinary quiet button rather than a danger one. It acts on the saved row, so it is held back
 * while the form has unsaved edits instead of dropping them.
 */
export function ArchiveGroup({ name, isActive, busy, dirty, onToggle }: Props) {
  const captionId = useId();
  return (
    <div className="danger-group" role="group" aria-label={`Actions for ${name}`}>
      <button
        type="button"
        className="btn btn-quiet btn-small"
        aria-disabled={busy || dirty}
        aria-describedby={dirty ? captionId : undefined}
        onClick={() => {
          if (busy || dirty) return;
          onToggle();
        }}
      >
        {isActive ? "Archive" : "Restore"}
      </button>
      {dirty && (
        <p id={captionId} className="field-hint">
          Save or cancel your changes first.
        </p>
      )}
    </div>
  );
}
