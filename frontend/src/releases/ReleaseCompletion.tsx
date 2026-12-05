import { useEffect, useId, useRef } from "react";
import { ApiError } from "../api/client";
import { errorMessage, formatStepTime } from "../app/format";
import { HELD_REASON } from "./notice";
import { useCompleteRelease, type Release } from "./api";

export type CompleteRelease = ReturnType<typeof useCompleteRelease>;

interface Props {
  release: Release;
  /**
   * The Mark complete write, owned by the page: the panel moves (head on Overview and History,
   * after the runbook on Runbook), and a refusal must survive the move.
   */
  complete: CompleteRelease;
  /** The viewer may mark it complete (manage_releases). */
  canComplete: boolean;
  /** The Edit release draft has unsaved changes; completing bumps row_version, so it waits. */
  held: boolean;
  onCompleted: () => void;
  onReload: () => void;
}

/**
 * The end of a release. Once every destination is done it says so, with Mark complete for those
 * who manage releases; nothing completes on its own. After completion it says when and by whom.
 * It stays mounted so a refusal's message outlives the refetch that hides the button.
 */
export function ReleaseCompletion({
  release,
  complete,
  canComplete,
  held,
  onCompleted,
  onReload,
}: Props) {
  const heldId = useId();
  const alertRef = useRef<HTMLParagraphElement>(null);
  const failure = complete.error instanceof ApiError ? complete.error : null;

  // Focus goes to a refusal as it arrives, not when the panel remounts elsewhere with one shown
  // (a tab switch), which would pull focus off the tab just chosen.
  const shownError = useRef(complete.error);
  useEffect(() => {
    if (complete.error && complete.error !== shownError.current)
      alertRef.current?.focus();
    shownError.current = complete.error;
  }, [complete.error]);

  // A refusal (say, not ready) describes the release as it was; once every destination is done
  // again it no longer holds, and Mark complete is back. Only on that change: the panel remounts
  // when it moves between tabs, and a refusal still true must survive the move.
  const { reset } = complete;
  const wasReady = useRef(release.can_complete);
  useEffect(() => {
    if (release.can_complete && !wasReady.current) reset();
    wasReady.current = release.can_complete;
  }, [release.can_complete, reset]);

  const ready = release.status === "in_progress" && release.can_complete;
  const completedAt = release.status === "completed" ? release.completed_at : null;

  const alert = complete.error && (
    <div role="alert" className="form-alert session-error completion-alert">
      <p tabIndex={-1} ref={alertRef}>
        {errorMessage(complete.error)}
      </p>
      {failure?.code === "stale_row_version" && (
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={() => {
            complete.reset();
            onReload();
          }}
        >
          Reload
        </button>
      )}
    </div>
  );

  if (completedAt) {
    const by = release.completed_by?.display_name;
    return (
      <p className="release-completed">
        Completed <time dateTime={completedAt}>{formatStepTime(completedAt)}</time>
        {by ? ` by ${by}.` : "."}
      </p>
    );
  }

  if (!ready) return alert || null;

  return (
    <>
      {alert}
      <section className="panel completion" aria-label="Completion">
        <p className="completion-text">Every destination is done.</p>
        {canComplete && (
          <div className="completion-action">
            <button
              type="button"
              className="btn btn-primary"
              aria-disabled={complete.isPending || held}
              aria-describedby={held ? heldId : undefined}
              data-held={held ? "edit" : undefined}
              onClick={() => {
                if (complete.isPending || held) return;
                complete.mutate(
                  { row_version: release.row_version },
                  { onSuccess: onCompleted },
                );
              }}
            >
              {complete.isPending ? "Marking complete" : "Mark complete"}
            </button>
            {held && (
              <p id={heldId} className="field-hint">
                {HELD_REASON}
              </p>
            )}
          </div>
        )}
      </section>
    </>
  );
}
