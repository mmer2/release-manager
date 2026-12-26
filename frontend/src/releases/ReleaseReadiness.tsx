import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type Ref,
} from "react";
import { ApiError } from "../api/client";
import { errorMessage } from "../app/format";
import { HELD_REASON } from "./notice";
import { useMarkReady, useReturnToPlanning, type Release } from "./api";

/** The Mark ready and Back to planning writes, owned by the page so a refusal outlives its button. */
export type Readiness = ReturnType<typeof useReadiness>;

export function useReadiness(version: string) {
  const markReady = useMarkReady(version);
  const returnToPlanning = useReturnToPlanning(version);
  return {
    markReady,
    returnToPlanning,
    busy: markReady.isPending || returnToPlanning.isPending,
  };
}

/**
 * What to look at before marking a release ready. It never blocks. A PR GitHub hasn't checked, or
 * can't see, isn't called unmerged; nor is any PR once there is no token, since the statuses kept
 * from before are neither checked nor shown.
 */
export function readinessFlags(release: Release): string[] {
  const flags: string[] = [];
  if (release.components.length === 0) flags.push("No components have been added.");
  if (release.destinations.length === 0) flags.push("No destinations have been added.");
  const unmerged =
    release.merge_check === "off"
      ? 0
      : release.pull_requests.filter(
          (pr) => pr.status === "open" || pr.status === "closed",
        ).length;
  if (unmerged === 1) flags.push("1 PR isn't merged.");
  else if (unmerged > 1) flags.push(`${unmerged} PRs aren't merged.`);
  return flags;
}

interface ActionProps {
  release: Release;
  readiness: Readiness;
  /** The Edit release draft has unsaved changes; both moves bump row_version, so they wait. */
  held: boolean;
  /** Mark ready has flags to show first, so it opens the panel; null when it acts at once. */
  panelOpen: boolean | null;
  markReadyRef: Ref<HTMLButtonElement>;
  onMarkReady: () => void;
  onReturnToPlanning: () => void;
}

/** The page head's move: Mark ready in Planning, Back to planning until the first step. */
export function ReadinessAction({
  release,
  readiness,
  held,
  panelOpen,
  markReadyRef,
  onMarkReady,
  onReturnToPlanning,
}: ActionProps) {
  const heldId = useId();
  if (release.status !== "planning" && release.status !== "ready") return null;
  const waiting = {
    "aria-disabled": readiness.busy || held,
    "aria-describedby": held ? heldId : undefined,
    "data-held": held ? "edit" : undefined,
  };
  return (
    <>
      {release.status === "planning" ? (
        <button
          key="ready"
          type="button"
          ref={markReadyRef}
          className="btn btn-primary"
          aria-expanded={panelOpen ?? undefined}
          {...waiting}
          onClick={() => {
            if (!readiness.busy && !held) onMarkReady();
          }}
        >
          {readiness.markReady.isPending ? "Marking ready" : "Mark ready"}
        </button>
      ) : (
        <button
          key="planning"
          type="button"
          className="btn btn-quiet"
          {...waiting}
          onClick={() => {
            if (!readiness.busy && !held) onReturnToPlanning();
          }}
        >
          {readiness.returnToPlanning.isPending
            ? "Moving back to planning"
            : "Back to planning"}
        </button>
      )}
      {held && (
        <p id={heldId} className="field-hint release-head-held">
          {HELD_REASON}
        </p>
      )}
    </>
  );
}

interface PanelProps {
  flags: string[];
  busy: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
  /** The panel went away with focus inside it, so focus needs a new home. */
  onFocusLost: () => void;
}

/** Opens under the head only when there is something to flag. */
export function ReadinessPanel({
  flags,
  busy,
  onConfirm,
  onDismiss,
  onFocusLost,
}: PanelProps) {
  const listId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const notYetRef = useRef<HTMLButtonElement>(null);
  // Not yet is the safe answer, so it is where focus lands, as on the confirm strips.
  useEffect(() => notYetRef.current?.focus(), []);

  const focusLost = useRef(onFocusLost);
  useEffect(() => {
    focusLost.current = onFocusLost;
  });
  // A refresh can take the panel away. Layout cleanup runs while it is still in the document, so
  // it can tell whether focus is about to go with it.
  useLayoutEffect(() => {
    const el = panelRef.current;
    return () => {
      if (el?.contains(document.activeElement)) focusLost.current();
    };
  }, []);

  const dismissOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    onDismiss();
  };

  return (
    <section
      ref={panelRef}
      className="panel inline-panel readiness"
      aria-label="Mark ready"
    >
      <ul id={listId} className="readiness-flags">
        {flags.map((flag) => (
          <li key={flag}>{flag}</li>
        ))}
      </ul>
      <div className="form-actions">
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={busy}
          aria-describedby={listId}
          onKeyDown={dismissOnEscape}
          onClick={() => {
            if (!busy) onConfirm();
          }}
        >
          {busy ? "Marking ready" : "Mark ready"}
        </button>
        <button
          type="button"
          ref={notYetRef}
          className="btn btn-quiet"
          aria-describedby={listId}
          onKeyDown={dismissOnEscape}
          onClick={onDismiss}
        >
          Not yet
        </button>
      </div>
    </section>
  );
}

/**
 * A refused move. It stays after the refetch that takes the button away, so the person learns why,
 * and goes once the release is back where that move is possible.
 */
export function ReadinessRefusal({
  release,
  readiness,
  onReload,
  onDismiss,
}: {
  release: Release;
  readiness: Readiness;
  onReload: () => void;
  /** The alert is gone, with the focus it held. */
  onDismiss: () => void;
}) {
  const alertRef = useRef<HTMLParagraphElement>(null);
  const { markReady, returnToPlanning } = readiness;
  const error = markReady.error ?? returnToPlanning.error;

  useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error]);

  const resetReady = markReady.reset;
  const resetPlanning = returnToPlanning.reset;
  const status = useRef(release.status);
  useEffect(() => {
    if (status.current === release.status) return;
    status.current = release.status;
    if (release.status === "planning") resetReady();
    if (release.status === "ready") resetPlanning();
  }, [release.status, resetReady, resetPlanning]);

  if (!error) return null;
  const stale = error instanceof ApiError && error.code === "stale_row_version";
  return (
    <div role="alert" className="form-alert session-error completion-alert">
      <p tabIndex={-1} ref={alertRef}>
        {errorMessage(error)}
      </p>
      <button
        type="button"
        className="btn btn-quiet btn-small"
        onClick={() => {
          resetReady();
          resetPlanning();
          if (stale) onReload();
          else onDismiss();
        }}
      >
        {stale ? "Reload" : "Dismiss"}
      </button>
    </div>
  );
}
