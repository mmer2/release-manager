import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ConfirmStrip } from "../../app/ConfirmStrip";
import { Field } from "../../app/Field";
import { errorMessage, formatDay } from "../../app/format";
import {
  useRemoveGitHubToken,
  useSetGitHubToken,
  useTestGitHubToken,
  useUpdateGitHubSettings,
  type GitHubSettings,
} from "./api";
import { fieldError } from "./fieldError";

const TOKEN_HINT =
  "A fine-grained token with read-only access to Pull requests on the repos your releases use.";

/** One line saying where the token stands, worded for what to do next. */
function tokenLine(github: GitHubSettings): string {
  if (!github.token_set)
    return "Not set up. PRs show no merge status until a token is added.";
  if (github.token_unreadable) return "The GitHub token can't be read. Enter it again.";
  if (github.token_failed_at) {
    return `The GitHub token stopped working on ${formatDay(github.token_failed_at)}. Enter a new one.`;
  }
  const by = github.token_set_by?.display_name;
  const on = github.token_set_at ? formatDay(github.token_set_at) : null;
  const set = by && on ? `Set by ${by} on ${on}` : "Set";
  return github.token_login ? `${set} · reads as ${github.token_login}` : set;
}

type Focus = "field" | "replace" | "remove" | null;

const DETECTION_HELP = "Find each release's PRs in the GitHub repositories of its components.";
const ALWAYS_HINT = "Repositories every release looks in, as well as its components'.";

export function GitHubSettingsSection({
  github,
  onNotice,
}: {
  github: GitHubSettings;
  onNotice: (message: string) => void;
}) {
  const headingId = useId();
  const setToken = useSetGitHubToken();
  const removeToken = useRemoveGitHubToken();
  const testToken = useTestGitHubToken();
  const updateSettings = useUpdateGitHubSettings();

  const healthy = github.token_set && !github.token_unreadable && !github.token_failed_at;
  const [replacing, setReplacing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [token, setTokenValue] = useState("");
  const [minutes, setMinutes] = useState(String(github.recheck_minutes));
  const [detection, setDetection] = useState(github.pr_detection_enabled);
  const [repos, setRepos] = useState<string[]>(github.always_check_repos);
  const [draftRepo, setDraftRepo] = useState("");
  const showForm = !healthy || replacing;

  const fieldRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const minutesRef = useRef<HTMLInputElement>(null);
  const addRepoRef = useRef<HTMLInputElement>(null);
  const repoRemoveRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // Index of the Remove button to focus after a repo is removed; -1 means the Add field.
  const repoFocus = useRef<number | null>(null);
  useEffect(() => {
    const target = repoFocus.current;
    if (target === null) return;
    repoFocus.current = null;
    (target >= 0 ? repoRemoveRefs.current[target] : addRepoRef.current)?.focus();
  });
  // Applied after React commits: the control to focus may only exist once the change renders.
  const pendingFocus = useRef<Focus>(null);
  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    pendingFocus.current = null;
    ({ field: fieldRef, replace: replaceRef, remove: removeRef })[
      target
    ].current?.focus();
  });
  const setFocus = (target: Focus) => {
    pendingFocus.current = target;
  };

  const tokenError =
    fieldError(setToken.error, "token") ??
    (setToken.error ? errorMessage(setToken.error) : undefined);
  useEffect(() => {
    if (setToken.error) fieldRef.current?.focus();
  }, [setToken.error]);

  const reposError = fieldError(updateSettings.error, "always_check_repos");
  const minutesError =
    fieldError(updateSettings.error, "recheck_minutes") ??
    (updateSettings.error && !reposError ? errorMessage(updateSettings.error) : undefined);
  useEffect(() => {
    if (!updateSettings.error) return;
    (fieldError(updateSettings.error, "always_check_repos")
      ? addRepoRef.current
      : minutesRef.current
    )?.focus();
  }, [updateSettings.error]);

  function saveToken(event: FormEvent) {
    event.preventDefault();
    if (setToken.isPending) return;
    setToken.mutate(
      { token, row_version: github.row_version },
      {
        onSuccess: () => {
          setTokenValue("");
          setReplacing(false);
          // The form unmounts; Replace takes its place.
          setFocus("replace");
          onNotice("GitHub token saved.");
        },
      },
    );
  }

  function addRepo() {
    const entry = draftRepo.trim();
    if (!entry) {
      addRepoRef.current?.focus();
      return;
    }
    // The server normalises the entry; the same repo in another case is only listed once.
    const known = repos.some((r) => r.toLowerCase() === entry.toLowerCase());
    if (!known) setRepos([...repos, entry]);
    setDraftRepo("");
    addRepoRef.current?.focus();
  }

  function removeRepo(index: number) {
    const next = repos.filter((_, i) => i !== index);
    setRepos(next);
    repoFocus.current = next.length === 0 ? -1 : Math.min(index, next.length - 1);
  }

  function saveSettings(event: FormEvent) {
    event.preventDefault();
    if (updateSettings.isPending) return;
    // A repo typed but not added yet is part of what the person means to save.
    const pending = draftRepo.trim();
    const sending =
      pending && !repos.some((r) => r.toLowerCase() === pending.toLowerCase())
        ? [...repos, pending]
        : repos;
    updateSettings.mutate(
      {
        recheck_minutes: Number(minutes),
        pr_detection_enabled: detection,
        always_check_repos: sending,
        row_version: github.row_version,
      },
      {
        onSuccess: () => {
          setDraftRepo("");
          onNotice("GitHub settings saved.");
        },
      },
    );
  }

  return (
    <section className="settings-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="section-title">
        GitHub
      </h2>
      <div className="panel settings-list">
        <div className="settings-row settings-row-form">
          <span className="settings-label">Token</span>
          <div className="settings-value">
            <p
              className={
                github.token_set ? "settings-line" : "settings-line settings-unset"
              }
            >
              {tokenLine(github)}
            </p>
            {github.token_set && !replacing && (
              <div className="settings-buttons">
                {!github.token_unreadable && (
                  <button
                    type="button"
                    className="btn btn-quiet btn-small"
                    aria-disabled={testToken.isPending}
                    onClick={() => {
                      if (testToken.isPending) return;
                      testToken.mutate(undefined, {
                        onSuccess: (result) => {
                          if (result) {
                            onNotice(`GitHub reads this token as ${result.token_login}.`);
                          }
                        },
                      });
                    }}
                  >
                    {testToken.isPending ? "Testing" : "Test"}
                  </button>
                )}
                {healthy && (
                  <button
                    type="button"
                    ref={replaceRef}
                    className="btn btn-quiet btn-small"
                    onClick={() => {
                      setReplacing(true);
                      setConfirming(false);
                      setFocus("field");
                    }}
                  >
                    Replace
                  </button>
                )}
                <button
                  type="button"
                  ref={removeRef}
                  className="btn btn-danger-quiet btn-small"
                  aria-expanded={confirming}
                  onClick={() => setConfirming(true)}
                >
                  Remove
                </button>
              </div>
            )}
            {testToken.isError && (
              <p role="alert" className="form-alert settings-alert">
                {errorMessage(testToken.error)}
              </p>
            )}
            {confirming && (
              <ConfirmStrip
                label="Remove the GitHub token"
                question="Remove the GitHub token? PRs stop showing merge status."
                busy={removeToken.isPending}
                onKeep={() => {
                  setConfirming(false);
                  setFocus("remove");
                }}
                onConfirm={() =>
                  removeToken.mutate(github.row_version, {
                    onSuccess: () => {
                      setConfirming(false);
                      setFocus("field");
                      onNotice("GitHub token removed.");
                    },
                  })
                }
              />
            )}
            {removeToken.isError && (
              <p role="alert" className="form-alert settings-alert">
                {errorMessage(removeToken.error)}
              </p>
            )}
            {showForm && (
              <form className="settings-form" onSubmit={saveToken} noValidate>
                <Field
                  ref={fieldRef}
                  label="Token"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={255}
                  hint={TOKEN_HINT}
                  value={token}
                  onChange={(e) => setTokenValue(e.target.value)}
                  error={tokenError}
                />
                <div className="settings-buttons">
                  <button
                    type="submit"
                    className="btn btn-primary btn-small"
                    aria-label="Save token"
                    aria-disabled={setToken.isPending}
                  >
                    {setToken.isPending ? "Checking" : "Save"}
                  </button>
                  {replacing && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-small"
                      onClick={() => {
                        setReplacing(false);
                        setTokenValue("");
                        setToken.reset();
                        setFocus("replace");
                      }}
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
        <form className="settings-rows" onSubmit={saveSettings} noValidate>
          <div className="settings-row">
            <label className="settings-label" htmlFor={`${headingId}-minutes`}>
              Re-check PRs every
            </label>
            <div className="settings-value settings-inline">
              <input
                ref={minutesRef}
                id={`${headingId}-minutes`}
                className="settings-minutes"
                type="number"
                min={1}
                max={60}
                step={1}
                value={minutes}
                aria-invalid={minutesError ? true : undefined}
                aria-describedby={minutesError ? `${headingId}-minutes-error` : undefined}
                onChange={(e) => setMinutes(e.target.value)}
              />
              <span className="settings-unit">minutes</span>
              {minutesError && (
                <p
                  id={`${headingId}-minutes-error`}
                  className="field-error settings-inline-error"
                >
                  {minutesError}
                </p>
              )}
            </div>
          </div>
          <div className="settings-row settings-row-form">
            <span className="settings-label">Detection</span>
            <div className="settings-value">
              <label className="check">
                <input
                  type="checkbox"
                  checked={detection}
                  disabled={!github.token_set}
                  aria-describedby={`${headingId}-detection-help`}
                  onChange={(e) => setDetection(e.target.checked)}
                />
                <span>Automated PR detection</span>
              </label>
              <p id={`${headingId}-detection-help`} className="field-hint">
                {DETECTION_HELP}
              </p>
            </div>
          </div>
          <div className="settings-row settings-row-form">
            <span className="settings-label" id={`${headingId}-repos-label`}>
              Always check
            </span>
            <div className="settings-value settings-repos">
              {repos.length > 0 && (
                <ul className="settings-repo-list" aria-labelledby={`${headingId}-repos-label`}>
                  {repos.map((repo, index) => (
                    <li key={repo} className="settings-repo">
                      <span className="settings-repo-name">{repo}</span>
                      <button
                        type="button"
                        ref={(el) => {
                          repoRemoveRefs.current[index] = el;
                        }}
                        className="btn btn-danger-quiet btn-small"
                        disabled={!github.token_set}
                        aria-label={`Remove ${repo}`}
                        onClick={() => removeRepo(index)}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="settings-inline">
                <input
                  ref={addRepoRef}
                  className="settings-repo-input"
                  type="text"
                  aria-label="Add repository"
                  placeholder="example-org/example-repo"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={255}
                  disabled={!github.token_set}
                  value={draftRepo}
                  aria-invalid={reposError ? true : undefined}
                  aria-describedby={
                    [`${headingId}-repos-hint`, reposError && `${headingId}-repos-error`]
                      .filter(Boolean)
                      .join(" ")
                  }
                  onChange={(e) => setDraftRepo(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter adds the repo; saving is the Save button's job.
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addRepo();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-quiet btn-small"
                  disabled={!github.token_set}
                  onClick={addRepo}
                >
                  Add
                </button>
              </div>
              <p id={`${headingId}-repos-hint`} className="field-hint">
                {ALWAYS_HINT}
              </p>
              {reposError && (
                <p id={`${headingId}-repos-error`} className="field-error">
                  {reposError}
                </p>
              )}
              <div className="settings-buttons">
                <button
                  type="submit"
                  // One filled button per panel: the token form's Save leads while it is open.
                  className={`btn ${showForm ? "btn-quiet" : "btn-primary"} btn-small`}
                  aria-label="Save GitHub settings"
                  aria-disabled={updateSettings.isPending}
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
