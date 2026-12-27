import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { ApiError } from "../api/client";
import { errorMessage } from "../app/format";
import { HELD_REASON } from "./notice";
import { isReadOnly, useMarkReady, useReturnToPlanning, type Release } from "./api";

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
  const unmerged =
    release.merge_check === "off"
      ? 0
      : release.pull_requests.filter(
          (pr) => pr.status === "open" || pr.status === "closed",
        ).length;
  return missingItems({
    components: release.components.length,
    destinations: release.destinations.length,
    unmerged,
  });
}

/** What a release in planning still lacks, in words. Home says the same of the ones you own. */
export function missingItems({
  components,
  destinations,
  unmerged,
}: {
  components: number;
  destinations: number;
  unmerged: number;
}): string[] {
  const flags: string[] = [];
  if (components === 0) flags.push("No components have been added.");
  if (destinations === 0) flags.push("No destinations have been added.");
  if (unmerged === 1) flags.push("1 PR isn't merged.");
  else if (unmerged > 1) flags.push(`${unmerged} PRs aren't merged.`);
  return flags;
}

interface ActionProps {
  release: Release;
  readiness: Readiness;
  /** Something on the page is unsaved. Both moves close every form, so they wait. */
  held: boolean;
  /** The move has something to say first, so it opens a panel; null when it acts at once. */
  panelOpen: boolean | null;
  buttonRef: Ref<HTMLButtonElement>;
  onMarkReady: () => void;
  onReturnToPlanning: () => void;
}

/** The page head's move: Mark ready in Planning, Back to planning from then until it completes. */
export function ReadinessAction({
  release,
  readiness,
  held,
  panelOpen,
  buttonRef,
  onMarkReady,
  onReturnToPlanning,
}: ActionProps) {
  const heldId = useId();
  if (isReadOnly(release)) return null;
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
          ref={buttonRef}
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
          ref={buttonRef}
          className="btn btn-quiet"
          aria-expanded={panelOpen ?? undefined}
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

const LOCKED_WORDS: Partial<Record<Release["status"], string>> = {
  ready: "ready",
  in_progress: "in progress",
};

/** Why the edit buttons have gone, for people who would otherwise have them. */
export function LockedLine({
  release,
  canReturn,
}: {
  release: Release;
  /** They can move it back themselves. */
  canReturn: boolean;
}) {
  const words = LOCKED_WORDS[release.status];
  if (!words) return null;
  return (
    <p className="release-locked">
      This release is {words}.{" "}
      {canReturn
        ? "Move it back to planning to change it."
        : "A Release Admin can move it back to planning to change it."}
    </p>
  );
}

interface MoveProps {
  /** Something on the page is unsaved, so the move waits. */
  held: boolean;
  busy: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
  /** The panel went away with focus inside it, so focus needs a new home. */
  onFocusLost: () => void;
}

/** Opens under the head only when there is something to flag. */
export function ReadinessPanel({ flags, ...move }: MoveProps & { flags: string[] }) {
  return (
    <MovePanel {...move} label="Mark ready" busyLabel="Marking ready">
      {(id) => (
        <ul id={id} className="readiness-flags">
          {flags.map((flag) => (
            <li key={flag}>{flag}</li>
          ))}
        </ul>
      )}
    </MovePanel>
  );
}

/** Asked only once steps have been recorded: pausing stops other people's work. */
export function PausePanel(move: MoveProps) {
  return (
    <MovePanel {...move} label="Back to planning" busyLabel="Moving back to planning">
      {(id) => (
        <p id={id} className="readiness-flags">
          Steps can't be recorded until this release is marked ready again. Steps already
          recorded are kept.
        </p>
      )}
    </MovePanel>
  );
}

/** What to know before a move, then the move itself and a way out. */
function MovePanel({
  label,
  busyLabel,
  held,
  busy,
  onConfirm,
  onDismiss,
  onFocusLost,
  children,
}: MoveProps & {
  label: string;
  busyLabel: string;
  /** Given the id both buttons are described by. */
  children: (id: string) => ReactNode;
}) {
  const listId = useId();
  const heldId = useId();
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
    <section ref={panelRef} className="panel inline-panel readiness" aria-label={label}>
      {children(listId)}
      <div className="form-actions">
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={busy || held}
          aria-describedby={held ? `${listId} ${heldId}` : listId}
          data-held={held ? "edit" : undefined}
          onKeyDown={dismissOnEscape}
          onClick={() => {
            if (!busy && !held) onConfirm();
          }}
        >
          {busy ? busyLabel : label}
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
      {held && (
        <p id={heldId} className="field-hint">
          {HELD_REASON}
        </p>
      )}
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
