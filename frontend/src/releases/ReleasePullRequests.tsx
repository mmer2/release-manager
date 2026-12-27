import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { ConfirmStrip } from "../app/ConfirmStrip";
import { Field } from "../app/Field";
import { errorMessage } from "../app/format";
import { StatusPill, type PillTone } from "../app/StatusPill";
import {
  useAddPullRequest,
  useRemovePullRequest,
  useUpdatePullRequest,
  type Release,
  type ReleasePullRequest,
} from "./api";
import { CompletedMark } from "./DestinationProgress";
import { HELD_REASON, useReleaseDraft, useReleaseNotice } from "./notice";
import { EditToggle, heldProps, useEditMode, useReportDirty } from "./SectionEdit";

/** How a PR is named everywhere on the page: the repo people know it by, then its number. */
function prName(pr: ReleasePullRequest): string {
  return `${pr.repo} #${pr.number}`;
}

const MERGE_PILLS: Record<
  NonNullable<ReleasePullRequest["status"]>,
  { tone: PillTone; word: string; title?: string }
> = {
  merged: { tone: "success", word: "Merged" },
  open: { tone: "neutral", word: "Open" },
  closed: { tone: "warning", word: "Closed" },
  unknown: {
    tone: "quiet",
    word: "Can't check",
    title: "GitHub couldn't find this PR, or the token can't see it.",
  },
};

/** What GitHub last said about the PR; nothing until it has been checked once. */
function MergePill({ status }: { status: ReleasePullRequest["status"] }) {
  if (!status) return null;
  const pill = MERGE_PILLS[status];
  return (
    <StatusPill tone={pill.tone} className="pr-status" title={pill.title}>
      {status === "merged" && <CompletedMark className="pill-mark" />}
      {pill.word}
    </StatusPill>
  );
}

/** The GitHub mark (Octicons mark-github, MIT): every row here is a GitHub PR. */
function GitHubMark() {
  return (
    <svg
      className="pr-mark"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"
      />
    </svg>
  );
}

type Open =
  { kind: "add" } | { kind: "edit"; id: string } | { kind: "remove"; id: string };

interface Props {
  release: Release;
  editable: boolean;
  /** The Edit release form is dirty; PR writes would bump row_version under it. */
  held: boolean;
}

export function ReleasePullRequests({ release, editable, held }: Props) {
  const headingId = useId();
  const toolsId = useId();
  const captionId = useId();
  const mode = useEditMode();
  const tools = editable && mode.editing;
  const [dirty, setDirty] = useState(false);
  useReleaseDraft(dirty);
  // Row actions and Add PR wait for the Edit release draft and for a dirty PR form alike.
  const rowsHeld = held || dirty;
  const heldCaptionId = held ? captionId : undefined;
  const notice = useReleaseNotice();
  const [open, setOpen] = useState<Open | null>(null);
  const remove = useRemovePullRequest(release.version);
  const addButton = useRef<HTMLButtonElement>(null);
  const prs = release.pull_requests;
  const checks = release.merge_check !== "off";
  const detection = release.pr_detection;
  // Repos GitHub couldn't read on the last scan: said once each, so a silent gap isn't mistaken
  // for "nothing there".
  const unreadable = detection.repos.filter((r) => r.result === "unknown");
  const lookingForBranch = detection.enabled && detection.repos.length > 0;

  // A read-only release (cancelled under us) drops any open form or question.
  const active = tools ? open : null;
  // Losing the right to edit (the release went read-only) ends edit mode, so a reopen starts at rest.
  if (!editable && (mode.editing || open)) {
    mode.setEditing(false);
    setOpen(null);
  }

  // Where focus goes once the closed form is gone. Applied after React commits, because after an
  // add the Add PR button only exists again once the form it replaces has unmounted.
  const pendingFocus = useRef<(() => HTMLElement | null) | null>(null);
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    target()?.focus();
  });

  function close(focusId?: string) {
    pendingFocus.current = () =>
      focusId ? document.getElementById(focusId) : addButton.current;
    setOpen(null);
  }

  return (
    <section className="release-section" aria-labelledby={headingId}>
      <div className="section-head">
        <h2 id={headingId} className="section-title">
          PRs
        </h2>
        {editable && (
          <EditToggle
            noun="PRs"
            editing={mode.editing}
            held={dirty}
            heldCaptionId={captionId}
            controlsId={toolsId}
            toggleRef={mode.toggleRef}
            onEdit={() => mode.setEditing(true)}
            onDone={() => {
              setOpen(null);
              mode.finish();
            }}
          />
        )}
      </div>
      <div
        id={toolsId}
        className={tools ? "panel entry-panel is-editing" : "panel entry-panel"}
      >
        {/* One caption for both reasons to wait: the Edit release draft, or a PR form here. */}
        {tools && (held || dirty) && (
          <p id={captionId} className="field-hint entry-held">
            {HELD_REASON}
          </p>
        )}
        {/* Stalled turns detection off too, so a release with nothing found yet still needs to say why. */}
        {release.merge_check === "stalled" &&
          (prs.length > 0 || detection.repos.length > 0) && (
            <p className="field-hint entry-held">
              Merge status isn&apos;t updating: the GitHub token needs replacing.
            </p>
          )}
        {prs.length === 0 ? (
          <p className="entry-empty">
            {lookingForBranch
              ? `No PRs from branch ${release.branch} yet.`
              : "No PRs yet."}
          </p>
        ) : (
          <ul className="entry-list">
            {prs.map((pr) => {
              const name = prName(pr);
              const editing = active?.kind === "edit" && active.id === pr.id;
              const confirming = active?.kind === "remove" && active.id === pr.id;
              const detected = pr.source === "detected";
              return (
                <li key={pr.id} className="entry">
                  <div className="entry-row pr-row">
                    {/* Status leads, as on Destinations, so every pill and name shares one
                        edge; a PR not yet checked keeps the slot empty. */}
                    <div
                      className={
                        checks
                          ? "entry-body pr-body pr-body-checked"
                          : "entry-body pr-body"
                      }
                    >
                      {checks && (
                        <span className="pr-status-slot">
                          <MergePill status={pr.status} />
                        </span>
                      )}
                      <div className="pr-name">
                        <GitHubMark />
                        <div className="pr-text">
                          <a
                            className="entry-name link-label"
                            href={pr.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {name}
                          </a>
                          <p className="entry-meta">
                            {detected ? `${pr.owner} · found on GitHub` : pr.owner}
                          </p>
                        </div>
                      </div>
                    </div>
                    {tools && (
                      <div className="entry-actions">
                        {/* A found PR can't be edited, only dismissed: the server refuses it. */}
                        {!detected && (
                          <button
                            type="button"
                            id={`pr-edit-${pr.id}`}
                            className="btn btn-quiet btn-small"
                            aria-label={`Edit ${name}`}
                            aria-expanded={editing}
                            {...heldProps(rowsHeld, captionId, confirming)}
                            onClick={() => {
                              if (confirming || rowsHeld) return;
                              setOpen(editing ? null : { kind: "edit", id: pr.id });
                            }}
                          >
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          id={`pr-remove-${pr.id}`}
                          className="btn btn-danger-quiet btn-small"
                          aria-label={`Remove ${name}`}
                          {...heldProps(rowsHeld, captionId, confirming)}
                          onClick={() => {
                            if (confirming || rowsHeld) return;
                            remove.reset();
                            setOpen({ kind: "remove", id: pr.id });
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                  {confirming && (
                    <>
                      <ConfirmStrip
                        label={`Remove ${name}`}
                        question={
                          detected
                            ? `Remove "${name}" from this release? It won't be added again.`
                            : `Remove "${name}" from this release?`
                        }
                        busy={remove.isPending}
                        heldCaptionId={heldCaptionId}
                        onKeep={() => close(`pr-remove-${pr.id}`)}
                        onConfirm={() => {
                          notice.clear();
                          remove.mutate(pr.id, {
                            onSuccess: () => {
                              notice.announce("PR removed.");
                              // A found PR leaves a row behind it more often than not: keep
                              // focus in the list, on the next Remove, before falling back.
                              const next = detected
                                ? prs[prs.findIndex((p) => p.id === pr.id) + 1]
                                : undefined;
                              close(next ? `pr-remove-${next.id}` : undefined);
                            },
                          });
                        }}
                      />
                      {remove.error && (
                        <p role="alert" className="form-alert entry-alert">
                          {errorMessage(remove.error)}
                        </p>
                      )}
                    </>
                  )}
                  {editing && (
                    <div className="entry-panel-form">
                      <PullRequestForm
                        release={release}
                        pr={pr}
                        heldCaptionId={heldCaptionId}
                        onDone={() => close(`pr-edit-${pr.id}`)}
                        onDirtyChange={setDirty}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {/* Stored scan rows go stale once detection stops, so these only speak while it runs. */}
        {detection.enabled &&
          unreadable.map((r) => (
            <p key={`${r.owner}/${r.repo}`} className="field-hint entry-held">
              Can&apos;t check {r.owner}/{r.repo}: GitHub couldn&apos;t find it, or the
              token can&apos;t see it.
            </p>
          ))}
        {detection.enabled && detection.limit_reached && (
          <p className="field-hint entry-held">
            Some PRs weren&apos;t added: a release can have at most 20 PRs.
          </p>
        )}
        {tools &&
          (active?.kind === "add" ? (
            <div className="entry-panel-form entry-foot-form">
              <PullRequestForm
                release={release}
                heldCaptionId={heldCaptionId}
                onDone={() => close()}
                onDirtyChange={setDirty}
              />
            </div>
          ) : (
            <div className="entry-foot">
              <button
                type="button"
                ref={addButton}
                className="btn btn-quiet btn-small"
                {...heldProps(rowsHeld, captionId)}
                onClick={() => {
                  if (!rowsHeld) setOpen({ kind: "add" });
                }}
              >
                Add PR
              </button>
            </div>
          ))}
      </div>
    </section>
  );
}

interface FormProps {
  release: Release;
  /** Omit to add a PR. */
  pr?: ReleasePullRequest;
  /** Closes the form, after a save or without one. */
  onDone: () => void;
  /** Id of the caption saying why saving is held, while it is. */
  heldCaptionId?: string;
  onDirtyChange?: (dirty: boolean) => void;
}

function PullRequestForm({
  release,
  pr,
  onDone,
  heldCaptionId,
  onDirtyChange,
}: FormProps) {
  const notice = useReleaseNotice();
  const add = useAddPullRequest(release.version);
  const update = useUpdatePullRequest(release.version);
  const mutation = pr ? update : add;
  const [url, setUrl] = useState(pr?.url ?? "");
  const urlRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => urlRef.current?.focus(), []);
  useReportDirty(url !== (pr?.url ?? ""), onDirtyChange);

  const failure = mutation.error instanceof ApiError ? mutation.error : null;
  const urlError = failure?.fields?.find((f) => f.field === "url")?.message;
  const formMessage = mutation.error && !urlError ? errorMessage(mutation.error) : null;

  useEffect(() => {
    if (!mutation.error) return;
    (urlError ? urlRef.current : alertRef.current)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mutation.error]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending || heldCaptionId) return;
    const next = url.trim();
    const saved = (message: string) => () => {
      notice.announce(message);
      onDone();
    };
    if (!pr) {
      notice.clear();
      add.mutate({ url: next }, { onSuccess: saved("PR added.") });
      return;
    }
    if (next === pr.url) {
      onDone();
      return;
    }
    notice.clear();
    update.mutate({ id: pr.id, url: next }, { onSuccess: saved("PR saved.") });
  }

  return (
    <form
      aria-label={pr ? `Edit ${prName(pr)}` : "Add PR"}
      onSubmit={onSubmit}
      noValidate
      className="form inline-form"
    >
      {formMessage && (
        <p role="alert" tabIndex={-1} ref={alertRef} className="form-alert">
          {formMessage}
        </p>
      )}
      <Field
        label="Pull request link"
        name="url"
        type="url"
        ref={urlRef}
        autoComplete="off"
        spellCheck={false}
        required
        maxLength={2000}
        placeholder="https://github.com/"
        hint="Paste the PR from GitHub, like github.com/litmoscorp/Litmos_Core/pull/11057."
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        error={urlError}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-small"
          aria-disabled={mutation.isPending || !!heldCaptionId}
          aria-describedby={heldCaptionId}
          data-held={heldCaptionId ? "edit" : undefined}
        >
          {mutation.isPending ? "Saving" : pr ? "Save" : "Add PR"}
        </button>
        <button type="button" className="btn btn-quiet btn-small" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
