import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { Field } from "../app/Field";
import { errorMessage } from "../app/format";
import { MarkdownField } from "../app/MarkdownField";
import { useUpdateRelease, type Release } from "./api";
import { useReleaseNotice } from "./notice";

interface Props {
  release: Release;
  onSaved: () => void;
  onCancel: () => void;
  /** Close the form and refetch, for when the release changed underneath the editor. */
  onReload: () => void;
  /** Reports whether the draft differs from the stored release. */
  onDirtyChange: (dirty: boolean) => void;
}

interface Base {
  git_branch: string;
  summary_md: string;
  row_version: number;
}

const baseOf = (release: Release): Base => ({
  git_branch: release.git_branch,
  summary_md: release.summary_md,
  row_version: release.row_version,
});

export function EditReleaseForm({
  release,
  onSaved,
  onCancel,
  onReload,
  onDirtyChange,
}: Props) {
  const update = useUpdateRelease(release.version);
  const notice = useReleaseNotice();
  // The release the draft starts from. While the draft is untouched it follows the stored
  // release (a link write bumps row_version); once edited it is frozen, so a change by someone
  // else surfaces as stale_row_version instead of being silently overwritten. The page holds
  // the user's own row_version-bumping writes while the draft is dirty.
  const [base, setBase] = useState(() => baseOf(release));
  const [branch, setBranch] = useState(release.git_branch);
  const [summary, setSummary] = useState(release.summary_md);
  const branchRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  const dirty = branch !== base.git_branch || summary !== base.summary_md;
  // Adjusted during render (not in an effect) so the form never shows a stale baseline.
  if (!dirty && release.row_version !== base.row_version) {
    setBase(baseOf(release));
    setBranch(release.git_branch);
    setSummary(release.summary_md);
  }

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // The panel opens on demand, so the first field is where attention should land.
  useEffect(() => branchRef.current?.focus(), []);

  const failure = update.error instanceof ApiError ? update.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const branchError = fieldMessage("git_branch");
  const summaryError = fieldMessage("summary_md");
  const formMessage =
    update.error && !branchError && !summaryError ? errorMessage(update.error) : null;

  useEffect(() => {
    if (!update.error) return;
    (branchError
      ? branchRef.current
      : summaryError
        ? summaryRef.current
        : alertRef.current
    )?.focus();
    // Only a new failure should move focus, not every keystroke while one is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [update.error]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (update.isPending) return;
    const nextBranch = branch.trim();
    // Send only what changed, so a save never overwrites a field it didn't touch.
    const changed = {
      git_branch: nextBranch !== base.git_branch ? nextBranch : undefined,
      summary_md: summary !== base.summary_md ? summary : undefined,
    };
    if (changed.git_branch === undefined && changed.summary_md === undefined) {
      onCancel();
      return;
    }
    notice.clear();
    update.mutate(
      { row_version: base.row_version, ...changed },
      {
        onSuccess: () => {
          notice.announce("Release saved.");
          onSaved();
        },
      },
    );
  }

  return (
    <form
      aria-label="Edit release"
      onSubmit={onSubmit}
      noValidate
      className="form inline-form release-form"
    >
      {formMessage && (
        <div role="alert" className="form-alert session-error">
          <p tabIndex={-1} ref={alertRef}>
            {formMessage}
          </p>
          {failure?.code === "stale_row_version" && (
            <button type="button" className="btn btn-quiet" onClick={onReload}>
              Reload
            </button>
          )}
        </div>
      )}
      <Field
        label="Git branch"
        name="git_branch"
        ref={branchRef}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={200}
        hint="Optional. No spaces."
        value={branch}
        onChange={(e) => setBranch(e.target.value)}
        error={branchError}
      />
      <MarkdownField
        label="Summary"
        rows={6}
        value={summary}
        onChange={setSummary}
        hint="What this release is for, in a sentence or two."
        error={summaryError}
        textareaRef={summaryRef}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={update.isPending}
        >
          {update.isPending ? "Saving" : "Save"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
