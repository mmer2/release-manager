import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { ConfirmStrip } from "../app/ConfirmStrip";
import { Field } from "../app/Field";
import { errorMessage } from "../app/format";
import {
  useAddLink,
  useRemoveLink,
  useUpdateLink,
  type Release,
  type ReleaseLink,
} from "./api";

/** Only http(s) URLs become anchors; anything else stays text, whatever the server stored. */
function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

/** The host is what people recognise ("jira.example.com"); the full URL is in the href. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

type Open =
  { kind: "add" } | { kind: "edit"; id: string } | { kind: "remove"; id: string };

interface Props {
  release: Release;
  editable: boolean;
  onNotice: (message: string) => void;
}

export function ReleaseLinks({ release, editable, onNotice }: Props) {
  const headingId = useId();
  const [open, setOpen] = useState<Open | null>(null);
  const remove = useRemoveLink(release.version);
  const addButton = useRef<HTMLButtonElement>(null);
  const links = release.links;

  // A read-only release (cancelled under us) drops any open form or question.
  const active = editable ? open : null;

  function close(focusId?: string) {
    setOpen(null);
    queueMicrotask(() =>
      (focusId ? document.getElementById(focusId) : addButton.current)?.focus(),
    );
  }

  return (
    <section className="release-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="section-title">
        Links
      </h2>
      <div className="panel entry-panel">
        {links.length === 0 ? (
          <p className="entry-empty">No links yet.</p>
        ) : (
          <ul className="entry-list">
            {links.map((link) => {
              const editing = active?.kind === "edit" && active.id === link.id;
              const confirming = active?.kind === "remove" && active.id === link.id;
              const href = safeHref(link.url);
              return (
                <li key={link.id} className="entry">
                  <div className="entry-row">
                    <div className="entry-body">
                      {href ? (
                        <a
                          className="entry-name link-label"
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <span className="entry-name">{link.label}</span>
                      )}
                      <p className="entry-meta entry-url" title={link.url}>
                        {hostOf(link.url)}
                      </p>
                    </div>
                    {editable && (
                      <div className="entry-actions">
                        <button
                          type="button"
                          id={`link-edit-${link.id}`}
                          className="btn btn-quiet btn-small"
                          aria-label={`Edit ${link.label}`}
                          aria-expanded={editing}
                          aria-disabled={confirming}
                          onClick={() => {
                            if (confirming) return;
                            setOpen(editing ? null : { kind: "edit", id: link.id });
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          id={`link-remove-${link.id}`}
                          className="btn btn-danger-quiet btn-small"
                          aria-label={`Remove ${link.label}`}
                          aria-disabled={confirming}
                          onClick={() => {
                            if (confirming) return;
                            remove.reset();
                            setOpen({ kind: "remove", id: link.id });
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
                        label={`Remove ${link.label}`}
                        question={`Remove "${link.label}" from this release?`}
                        busy={remove.isPending}
                        onKeep={() => close(`link-remove-${link.id}`)}
                        onConfirm={() =>
                          remove.mutate(link.id, {
                            onSuccess: () => {
                              onNotice("Link removed.");
                              close();
                            },
                          })
                        }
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
                      <LinkForm
                        release={release}
                        link={link}
                        onDone={(message) => {
                          if (message) onNotice(message);
                          close(`link-edit-${link.id}`);
                        }}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {editable &&
          (active?.kind === "add" ? (
            <div className="entry-panel-form entry-foot-form">
              <LinkForm
                release={release}
                onDone={(message) => {
                  if (message) onNotice(message);
                  close();
                }}
              />
            </div>
          ) : (
            <div className="entry-foot">
              <button
                type="button"
                ref={addButton}
                className="btn btn-quiet btn-small"
                onClick={() => setOpen({ kind: "add" })}
              >
                Add link
              </button>
            </div>
          ))}
      </div>
    </section>
  );
}

interface FormProps {
  release: Release;
  /** Omit to add a link. */
  link?: ReleaseLink;
  /** Closes the form; carries the notice when something was saved. */
  onDone: (message?: string) => void;
}

function LinkForm({ release, link, onDone }: FormProps) {
  const add = useAddLink(release.version);
  const update = useUpdateLink(release.version);
  const mutation = link ? update : add;
  const [label, setLabel] = useState(link?.label ?? "");
  const [url, setUrl] = useState(link?.url ?? "");
  const labelRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => labelRef.current?.focus(), []);

  const failure = mutation.error instanceof ApiError ? mutation.error : null;
  const fieldMessage = (field: string) =>
    failure?.fields?.find((f) => f.field === field)?.message;
  const labelError = fieldMessage("label");
  const urlError = fieldMessage("url");
  const formMessage =
    mutation.error && !labelError && !urlError ? errorMessage(mutation.error) : null;

  useEffect(() => {
    if (!mutation.error) return;
    (labelError
      ? labelRef.current
      : urlError
        ? urlRef.current
        : alertRef.current
    )?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mutation.error]);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mutation.isPending) return;
    const next = { label: label.trim(), url: url.trim() };
    if (!link) {
      add.mutate(next, { onSuccess: () => onDone("Link added.") });
      return;
    }
    const changed = {
      label: next.label !== link.label ? next.label : undefined,
      url: next.url !== link.url ? next.url : undefined,
    };
    if (changed.label === undefined && changed.url === undefined) {
      onDone();
      return;
    }
    update.mutate(
      { id: link.id, ...changed },
      { onSuccess: () => onDone("Link saved.") },
    );
  }

  return (
    <form
      aria-label={link ? `Edit ${link.label}` : "Add link"}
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
        label="Label"
        name="label"
        ref={labelRef}
        autoComplete="off"
        required
        maxLength={100}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        error={labelError}
      />
      <Field
        label="URL"
        name="url"
        type="url"
        ref={urlRef}
        autoComplete="off"
        spellCheck={false}
        required
        maxLength={2000}
        placeholder="https://"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        error={urlError}
      />
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary btn-small"
          aria-disabled={mutation.isPending}
        >
          {mutation.isPending ? "Saving" : link ? "Save" : "Add link"}
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-small"
          onClick={() => onDone()}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
