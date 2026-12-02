import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { Field } from "../app/Field";
import { errorMessage } from "../app/format";
import { MarkdownField } from "../app/MarkdownField";
import { useUpdateRelease, type Release } from "./api";

interface Props {
  release: Release;
  onSaved: () => void;
  onCancel: () => void;
  /** Close the form and refetch, for when the release changed underneath the editor. */
  onReload: () => void;
}

export function EditReleaseForm({ release, onSaved, onCancel, onReload }: Props) {
  const update = useUpdateRelease(release.version);
  const [branch, setBranch] = useState(release.git_branch);
  const [summary, setSummary] = useState(release.summary_md);
  const branchRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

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
    // Send only what changed, so a save never overwrites a field someone else just edited.
    const changed = {
      git_branch: nextBranch !== release.git_branch ? nextBranch : undefined,
      summary_md: summary !== release.summary_md ? summary : undefined,
    };
    if (changed.git_branch === undefined && changed.summary_md === undefined) {
      onCancel();
      return;
    }
    update.mutate(
      { row_version: release.row_version, ...changed },
      { onSuccess: onSaved },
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
