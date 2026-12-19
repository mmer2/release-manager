import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../../api/client";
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

const TOKEN_HINT =
  "A fine-grained token with read-only access to Pull requests on the repos your releases use.";

function fieldError(error: unknown, field: string): string | undefined {
  return error instanceof ApiError
    ? error.fields?.find((f) => f.field === field)?.message
    : undefined;
}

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
  const showForm = !healthy || replacing;

  const fieldRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  const minutesRef = useRef<HTMLInputElement>(null);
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

  const minutesError =
    fieldError(updateSettings.error, "recheck_minutes") ??
    (updateSettings.error ? errorMessage(updateSettings.error) : undefined);
  useEffect(() => {
    if (updateSettings.error) minutesRef.current?.focus();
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

  function saveMinutes(event: FormEvent) {
    event.preventDefault();
    if (updateSettings.isPending) return;
    updateSettings.mutate(
      { recheck_minutes: Number(minutes), row_version: github.row_version },
      { onSuccess: () => onNotice("Re-check interval saved.") },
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
        <form className="settings-row" onSubmit={saveMinutes} noValidate>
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
            <button
              type="submit"
              className="btn btn-quiet btn-small"
              aria-label="Save interval"
              aria-disabled={updateSettings.isPending}
            >
              Save
            </button>
            {minutesError && (
              <p
                id={`${headingId}-minutes-error`}
                className="field-error settings-inline-error"
              >
                {minutesError}
              </p>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
