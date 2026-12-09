import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Markdown } from "../app/Markdown";
import { formatStepTime } from "../app/format";
import type { RunbookStep } from "./api";

// Long enough to cross the gap from the icon into the card without it closing under the pointer.
const CLOSE_DELAY_MS = 150;
const GAP_PX = 6;
// The top layer lifts the card clear of the clipping panel; without it (older browsers, jsdom)
// it stays a fixed-position card, which a popover attribute would hide.
const SUPPORTS_POPOVER =
  typeof HTMLElement !== "undefined" && "showPopover" in HTMLElement.prototype;

/**
 * A step's notes behind a small icon after its title. Hovering or focusing the icon shows them;
 * a click keeps them open until a second click, Escape, or a click elsewhere. The card opens in
 * the top layer, placed under the icon, because the phase panel clips its rows.
 */
export function StepNote({ step }: { step: RunbookStep }) {
  const cardId = useId();
  const labelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;

  function show() {
    window.clearTimeout(closeTimer.current);
    setHovered(true);
  }

  function hideSoon() {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setHovered(false), CLOSE_DELAY_MS);
  }

  function close() {
    window.clearTimeout(closeTimer.current);
    setHovered(false);
    setPinned(false);
  }

  function closeOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    close();
  }

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  // Placed against the icon while open, and again on any scroll or resize so it stays with it
  // (the page, or a long note inside the card). A press anywhere outside closes it.
  useLayoutEffect(() => {
    const card = cardRef.current;
    const button = buttonRef.current;
    if (!open || !card || !button) return;
    card.showPopover?.();
    const place = () => {
      const anchor = button.getBoundingClientRect();
      const left = Math.max(
        8,
        Math.min(anchor.left, window.innerWidth - card.offsetWidth - 8),
      );
      card.style.left = `${left}px`;
      card.style.top = `${anchor.bottom + GAP_PX}px`;
    };
    place();
    const pressOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!card.contains(target) && !button.contains(target)) close();
    };
    // Escape from anywhere, including a link inside the notes.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("scroll", place, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", place);
    document.addEventListener("pointerdown", pressOutside);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      document.removeEventListener("pointerdown", pressOutside);
      document.removeEventListener("keydown", escape);
      if (card.isConnected && card.matches?.(":popover-open")) card.hidePopover?.();
    };
  }, [open]);

  const stamp = step.notes_updated;
  return (
    <span className="step-note" onMouseEnter={show} onMouseLeave={hideSoon}>
      <button
        type="button"
        ref={buttonRef}
        className="step-note-icon"
        aria-label={`Notes for ${step.title}`}
        aria-expanded={open}
        aria-controls={open ? cardId : undefined}
        onFocus={show}
        onBlur={() => {
          if (!pinned) hideSoon();
        }}
        onClick={() => {
          window.clearTimeout(closeTimer.current);
          // A click on a card shown by hover keeps it; a second click puts it away.
          if (pinned) close();
          else setPinned(true);
        }}
        onKeyDown={closeOnEscape}
      >
        <NoteMark />
      </button>
      {open && (
        <div
          id={cardId}
          ref={cardRef}
          // Manual: the effect above decides when it closes, not the browser's light dismiss.
          popover={SUPPORTS_POPOVER ? "manual" : undefined}
          className="step-note-card"
          role="group"
          aria-labelledby={labelId}
        >
          <p id={labelId} className="step-note-meta">
            Notes
            {stamp && (
              <>
                {" · "}
                {stamp.by.display_name}
                {" · "}
                <time dateTime={stamp.at}>{formatStepTime(stamp.at)}</time>
              </>
            )}
          </p>
          <Markdown source={step.notes_md} className="step-note-body" />
        </div>
      )}
    </span>
  );
}

/** A page with a folded corner and two lines of writing: "there is a note here". */
function NoteMark() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 4h10l4 4v12H5z" />
      <path d="M15 4v4h4" />
      <path d="M8.5 12.5h7M8.5 16h5" />
    </svg>
  );
}
