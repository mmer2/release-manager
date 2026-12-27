import { useId, useRef, useState } from "react";
import { Markdown } from "../app/Markdown";
import { useCancelRelease, type Release, type ReleaseEntry } from "./api";
import { HELD_REASON } from "./notice";
import { ReasonForm } from "./ReasonForm";
import { ReleaseComponents } from "./ReleaseComponents";
import { ReleaseDestinations } from "./ReleaseDestinations";
import { ReleasePullRequests } from "./ReleasePullRequests";

export interface ReleaseAbilities {
  /** Move the release on or back, complete it, and cancel it. */
  manage: boolean;
  /** Change the plan: the release's details, PRs and destinations. Only in Planning. */
  plan: boolean;
  addComponents: boolean;
  removeEntry: (entry: ReleaseEntry) => boolean;
}

interface Props {
  release: Release;
  can: ReleaseAbilities;
  /**
   * The Edit release form has unsaved changes. Link writes and cancel bump row_version, which
   * would turn the draft's save stale, so they wait. Component and destination writes don't,
   * so they don't.
   */
  held: boolean;
  onCancelled: () => void;
  onReload: () => void;
}

export function ReleaseOverview({ release, can, held, onCancelled, onReload }: Props) {
  const summaryId = useId();
  return (
    <div className="release-overview">
      <div className="release-main">
        <section className="release-section" aria-labelledby={summaryId}>
          <div className="section-head">
            <h2 id={summaryId} className="section-title">
              Summary
            </h2>
          </div>
          <div className="panel summary-panel">
            {release.summary_md.trim() ? (
              <Markdown source={release.summary_md} className="release-summary" />
            ) : (
              <p className="entry-empty summary-empty">No summary yet.</p>
            )}
          </div>
        </section>
        <ReleaseComponents
          release={release}
          canAdd={can.addComponents}
          canRemove={can.removeEntry}
        />
      </div>
      <div className="release-aside">
        <ReleaseDestinations release={release} editable={can.plan} />
        <ReleasePullRequests release={release} editable={can.plan} held={held} />
      </div>
      {can.manage && (
        <CancelGroup
          release={release}
          held={held}
          onCancelled={onCancelled}
          onReload={onReload}
        />
      )}
    </div>
  );
}

function CancelGroup({
  release,
  held,
  onCancelled,
  onReload,
}: {
  release: Release;
  held: boolean;
  onCancelled: () => void;
  onReload: () => void;
}) {
  const cancel = useCancelRelease(release.version);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const captionId = useId();
  const heldCaptionId = held ? captionId : undefined;

  function dismiss() {
    setOpen(false);
    cancel.reset();
    queueMicrotask(() => opener.current?.focus());
  }

  return (
    <div
      className="danger-group release-danger"
      role="group"
      aria-label="Release actions"
    >
      {open ? (
        <div className="panel inline-panel reason-panel">
          <ReasonForm
            action="Cancel release"
            pendingLabel="Cancelling release"
            dismissLabel="Keep release"
            tone="danger"
            hint="Shown on the release and kept in its history. A cancelled release can't be changed."
            release={release}
            mutation={cancel}
            heldCaptionId={heldCaptionId}
            onDone={onCancelled}
            onDismiss={dismiss}
            onReload={() => {
              dismiss();
              onReload();
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          ref={opener}
          className="btn btn-danger-quiet btn-small"
          aria-disabled={held}
          aria-describedby={heldCaptionId}
          data-held={held ? "edit" : undefined}
          onClick={() => {
            if (!held) setOpen(true);
          }}
        >
          Cancel release
        </button>
      )}
      {held && (
        <p id={captionId} className="field-hint">
          {HELD_REASON}
        </p>
      )}
    </div>
  );
}
