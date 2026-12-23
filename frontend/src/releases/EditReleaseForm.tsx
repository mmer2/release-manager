import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { useSession } from "../auth/useSession";
import { Field, SelectField } from "../app/Field";
import { errorMessage } from "../app/format";
import { MarkdownField } from "../app/MarkdownField";
import { OWNER_MESSAGE, useOwnerCandidates, useUpdateRelease, type Release } from "./api";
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
  summary_md: string;
  owner_id: string;
  branch: string;
  row_version: number;
}

const baseOf = (release: Release): Base => ({
  summary_md: release.summary_md,
  owner_id: release.owner.id,
  branch: release.branch,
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
  const { me } = useSession();
  const candidates = useOwnerCandidates();
  // The release the draft starts from. While the draft is untouched it follows the stored
  // release (a link write bumps row_version); once edited it is frozen, so a change by someone
  // else surfaces as stale_row_version instead of being silently overwritten. The page holds
  // the user's own row_version-bumping writes while the draft is dirty.
  const [base, setBase] = useState(() => baseOf(release));
  const [summary, setSummary] = useState(release.summary_md);
  const [owner, setOwner] = useState(release.owner.id);
  const [branch, setBranch] = useState(release.branch);
  const branchRef = useRef<HTMLInputElement>(null);
  // Set by a Save refused for an ineligible owner; the message goes once an eligible one is chosen.
  const [ownerRefused, setOwnerRefused] = useState(false);
  const ownerRef = useRef<HTMLSelectElement>(null);
  const ownerRetryRef = useRef<HTMLButtonElement>(null);
  const ownerId = useId();
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  const dropsDetected =
    branch.trim() !== base.branch &&
    release.pull_requests.some((pr) => pr.source === "detected");
  const dirty =
    summary !== base.summary_md ||
    owner !== base.owner_id ||
    branch.trim() !== base.branch;
  // Adjusted during render (not in an effect) so the form never shows a stale baseline.
  if (!dirty && release.row_version !== base.row_version) {
    setBase(baseOf(release));
    setSummary(release.summary_md);
    setOwner(release.owner.id);
    setBranch(release.branch);
  }

  const people = candidates.data;
  const eligible = (id: string) => people?.some((p) => p.id === id) ?? false;
  // Someone demoted or deactivated since they were made owner stays readable, but can't be kept.
  const currentIneligible = people !== undefined && !eligible(base.owner_id);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // The panel opens on demand, so attention lands on the summary: the field edited most, and
  // always focusable (the owner select is disabled while the list of people loads).
  useEffect(() => summaryRef.current?.focus(), []);

  const failure = update.error instanceof ApiError ? update.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const ownerError =
    ownerRefused && people !== undefined && !eligible(owner)
      ? OWNER_MESSAGE
      : fieldMessage("owner_id");
  const summaryError = fieldMessage("summary_md");
  const branchError = fieldMessage("branch");
  const formMessage =
    update.error && !ownerError && !summaryError && !branchError
      ? errorMessage(update.error)
      : null;

  useEffect(() => {
    if (!update.error) return;
    (ownerError
      ? (ownerRef.current ?? ownerRetryRef.current)
      : branchError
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
    // Any save, even a summary-only one, waits for an eligible owner. Until the list loads the
    // owner can't be judged, so only an unchanged owner (which isn't sent) can be saved.
    if (people !== undefined && !eligible(owner)) {
      update.reset();
      setOwnerRefused(true);
      ownerRef.current?.focus();
      return;
    }
    // Send only what changed, so a save never overwrites a field it didn't touch.
    const changed = {
      summary_md: summary !== base.summary_md ? summary : undefined,
      owner_id: owner !== base.owner_id ? owner : undefined,
      branch: branch.trim() !== base.branch ? branch.trim() : undefined,
    };
    if (Object.values(changed).every((v) => v === undefined)) {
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
      <div className="form-grid">
        {candidates.isError ? (
          <div className="field" role="group" aria-labelledby={`${ownerId}-label`}>
            <span id={`${ownerId}-label`} className="field-label">
              Release owner
            </span>
            <div role="alert" className="form-alert session-error">
              <p>{errorMessage(candidates.error)}</p>
              <button
                type="button"
                ref={ownerRetryRef}
                aria-describedby={ownerError ? `${ownerId}-error` : undefined}
                className="btn btn-quiet"
                onClick={() => void candidates.refetch()}
              >
                Retry
              </button>
            </div>
            {ownerError && (
              <p id={`${ownerId}-error`} className="field-error">
                {ownerError}
              </p>
            )}
          </div>
        ) : (
          <SelectField
            label="Release owner"
            name="owner_id"
            ref={ownerRef}
            value={owner}
            disabled={!people}
            aria-busy={!people || undefined}
            // The refusal already says what to do; the hint would only repeat it beneath.
            hint={
              !ownerError && currentIneligible && owner === base.owner_id
                ? `${release.owner.display_name} is no longer an active Admin or Release Admin.`
                : undefined
            }
            onChange={(e) => setOwner(e.target.value)}
            error={ownerError}
          >
            {(!people || currentIneligible) && (
              <option value={base.owner_id} disabled={!!people}>
                {!people
                  ? release.owner.display_name
                  : `${release.owner.display_name} (no longer eligible)`}
              </option>
            )}
            {people?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === me?.id ? `${p.display_name} (you)` : p.display_name}
              </option>
            ))}
          </SelectField>
        )}
        <Field
          label="Branch"
          name="branch"
          autoComplete="off"
          spellCheck={false}
          ref={branchRef}
          hint={
            <>
              Releases look for PRs from this branch. Usually the version.
              {dropsDetected && (
                <span className="field-hint-note">
                  Changing the branch removes the PRs found on GitHub for this release.
                </span>
              )}
            </>
          }
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          error={branchError}
        />
      </div>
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
