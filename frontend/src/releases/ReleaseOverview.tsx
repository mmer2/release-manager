import { useId, useRef, useState } from "react";
import { Markdown } from "../app/Markdown";
import { useCancelRelease, type Release, type ReleaseEntry } from "./api";
import { ReasonForm } from "./ReasonForm";
import { ReleaseComponents } from "./ReleaseComponents";
import { ReleaseLinks } from "./ReleaseLinks";

export interface ReleaseAbilities {
  /** Edit the release, its links, and cancel it. */
  manage: boolean;
  addComponents: boolean;
  removeEntry: (entry: ReleaseEntry) => boolean;
}

interface Props {
  release: Release;
  can: ReleaseAbilities;
  onNotice: (message: string) => void;
  onCancelled: () => void;
  onReload: () => void;
}

export function ReleaseOverview({
  release,
  can,
  onNotice,
  onCancelled,
  onReload,
}: Props) {
  const summaryId = useId();
  return (
    <div className="release-overview">
      <div className="release-main">
        <section className="release-section" aria-labelledby={summaryId}>
          <h2 id={summaryId} className="section-title">
            Summary
          </h2>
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
          onNotice={onNotice}
        />
      </div>
      <div className="release-aside">
        <ReleaseLinks release={release} editable={can.manage} onNotice={onNotice} />
      </div>
      {can.manage && (
        <CancelGroup release={release} onCancelled={onCancelled} onReload={onReload} />
      )}
    </div>
  );
}

function CancelGroup({
  release,
  onCancelled,
  onReload,
}: {
  release: Release;
  onCancelled: () => void;
  onReload: () => void;
}) {
  const cancel = useCancelRelease(release.version);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);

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
          className="btn btn-danger-quiet"
          onClick={() => setOpen(true)}
        >
          Cancel release
        </button>
      )}
    </div>
  );
}
