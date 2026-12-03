import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { Field } from "../app/Field";
import { errorMessage } from "../app/format";
import { MarkdownField } from "../app/MarkdownField";
import { useCreateRelease, type Release } from "./api";

const VERSION_HINT =
  "Letters, numbers, dots, dashes or underscores. It can't be changed later.";
const VERSION_MESSAGE = "Use 1–32 letters, numbers, dots, dashes or underscores.";

interface Props {
  onCreated: (release: Release) => void;
  onCancel: () => void;
}

export function CreateReleaseForm({ onCreated, onCancel }: Props) {
  const create = useCreateRelease();
  const [version, setVersion] = useState("");
  const [branch, setBranch] = useState("");
  const [summary, setSummary] = useState("");
  const [versionBlank, setVersionBlank] = useState(false);
  // Bumped on every blank submit so a repeat still moves focus back to Version.
  const [blankSubmits, setBlankSubmits] = useState(0);

  const versionRef = useRef<HTMLInputElement>(null);
  const branchRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  // The panel opens on demand, so the first field is where attention should land.
  useEffect(() => versionRef.current?.focus(), []);

  const failure = create.error instanceof ApiError ? create.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const errors = {
    version: versionBlank
      ? VERSION_MESSAGE
      : failure?.code === "version_taken"
        ? failure.message
        : fieldMessage("version"),
    branch: fieldMessage("git_branch"),
    summary: fieldMessage("summary_md"),
  };
  const hasFieldError = Object.values(errors).some(Boolean);
  const formMessage = create.error && !hasFieldError ? errorMessage(create.error) : null;

  // Land on the first thing that needs fixing once the server (or the blank check) says so.
  useEffect(() => {
    if (!create.error && !versionBlank) return;
    const target = errors.version
      ? versionRef.current
      : errors.branch
        ? branchRef.current
        : errors.summary
          ? summaryRef.current
          : alertRef.current;
    target?.focus();
    // Only a new failure should move focus, not every keystroke while one is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [create.error, versionBlank, blankSubmits]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (create.isPending) return;
    if (!version.trim()) {
      create.reset();
      setVersionBlank(true);
      setBlankSubmits((n) => n + 1);
      return;
    }
    setVersionBlank(false);
    create.mutate(
      { version: version.trim(), git_branch: branch.trim(), summary_md: summary },
      { onSuccess: onCreated },
    );
  }

  return (
    <form
      aria-label="Create release"
      onSubmit={onSubmit}
      noValidate
      className="form inline-form release-form"
    >
      {formMessage && (
        <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
          {formMessage}
        </p>
      )}
      <div className="form-grid">
        <Field
          label="Version"
          name="version"
          ref={versionRef}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={32}
          hint={VERSION_HINT}
          value={version}
          onChange={(e) => {
            setVersion(e.target.value);
            if (versionBlank && e.target.value.trim()) setVersionBlank(false);
          }}
          error={errors.version}
        />
        <Field
          label="Git branch"
          name="git_branch"
          ref={branchRef}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          hint="Optional."
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          error={errors.branch}
        />
      </div>
      <MarkdownField
        label="Summary"
        rows={5}
        value={summary}
        onChange={setSummary}
        hint="Optional. What this release is for, in a sentence or two."
        error={errors.summary}
        textareaRef={summaryRef}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          aria-disabled={create.isPending}
        >
          {create.isPending ? "Creating release" : "Create release"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
