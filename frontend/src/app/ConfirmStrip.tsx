import { useEffect, useRef, type KeyboardEvent } from "react";

interface Props {
  /** Names the group, e.g. "Remove Search". */
  label: string;
  /** The question, e.g. 'Remove "Search" from this release?' */
  question: string;
  busy: boolean;
  onConfirm: () => void;
  onKeep: () => void;
}

/** Asks once, in a strip under the row, before a removal that can't be undone. */
export function ConfirmStrip({ label, question, busy, onConfirm, onKeep }: Props) {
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
    <div className="confirm-strip" role="group" aria-label={label}>
      <p className="confirm-text">{question}</p>
      <div className="confirm-strip-buttons">
        <button
          type="button"
          className="btn btn-danger btn-small"
          aria-disabled={busy}
          onKeyDown={keepOnEscape}
          onClick={() => {
            if (!busy) onConfirm();
          }}
        >
          {busy ? "Removing" : "Remove"}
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
